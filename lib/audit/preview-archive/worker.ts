import { isPreviewSecurityCheck } from '@/lib/sites/results-gate-contract'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'
import { isR2Configured } from '@/lib/storage/r2'
import { readPublicPreviewObservations } from '../checks/public-site-preview'
import { executionTransaction, lockExecutionScope } from '../execution-ownership'
import { ARCHIVE_BATCH_SIZE as BATCH, canArchive } from '../preview-policy'
import { captureEvidence, compactEvidence } from './evidence'
import { digest, pack, privateArchives, readVerified, type ArchiveStore } from './storage'

const LEASE_MS = 5 * 60_000

async function archive(auditId: string, now: Date, lease: Date, store: ArchiveStore, signal?: AbortSignal) {
  const snapshot = await captureEvidence(prisma, auditId)
  const bytes = await pack(snapshot)
  // Register the object before PUT. An interrupted upload, lost response or a
  // claim during transfer leaves only a detached, sweepable object.
  const ref = await prisma.previewArchive.create({ data: { id: randomUUID(), digest: digest(bytes),
    byteLength: bytes.length, observations: [], cleanupAt: new Date(now.getTime() + 3_600_000) } })
  await store.put(ref.id, bytes, signal)
  await readVerified(ref, store, signal)
  signal?.throwIfAborted()

  return executionTransaction(async tx => {
    if (!await lockExecutionScope(tx, auditId, { skipLocked: true })) return false
    const [audit] = await tx.$queryRaw<{ url: string }[]>`
      SELECT a.url FROM audits a WHERE a.id = ${auditId} AND a."previewArchiveAfter" = ${lease} AND ${canArchive(now)}`
    if (!audit || await captureEvidence(tx, auditId) !== snapshot) return false
    const preview = await readPublicPreviewObservations(tx, { auditId, pageUrl: audit.url })
    const observations = preview.filter(item => item.check !== 'link-failure' && !isPreviewSecurityCheck(item.check))
    const securityObservations = preview.filter(item => isPreviewSecurityCheck(item.check))
    const linkFailure = preview.find(item => item.check === 'link-failure')?.linkFailure
    const latest = await tx.auditPipelineEvent.findFirst({ where: { auditId, event: 'projection_changed' },
      orderBy: { sequence: 'desc' }, select: { occurredAt: true } })
    await tx.previewArchive.update({ where: { id: ref.id, AND: [{ auditId: null }] },
      data: { auditId, observations, securityObservations, linkFailure, lastActivityAt: latest?.occurredAt, cleanupAt: now } })
    await compactEvidence(tx, auditId)
    return true
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

async function archiveBatch(now: Date, store: ArchiveStore, signal?: AbortSignal) {
  let archived = 0, failed = 0, removed = 0
  const lease = new Date(now.getTime() + LEASE_MS)
  const ready = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE audits SET "previewArchiveAfter" = ${lease} WHERE id IN (
      SELECT a.id FROM audits a WHERE a."previewArchiveAfter" <= ${now} AND ${canArchive(now)}
      ORDER BY a."previewArchiveAfter", a.id LIMIT ${BATCH} FOR UPDATE OF a SKIP LOCKED
    ) RETURNING id`
  for (const { id } of ready) {
    if (signal?.aborted) break
    try {
      if (await archive(id, now, lease, store, signal)) archived++
    } catch {
      failed++
      logger.warn('Preview archive deferred. Original evidence retained.', { auditId: id })
    }
  }
  // Claim and expiry detach their object in the same transaction. Retry
  // DELETE independently, including when a previous acknowledgement was lost.
  const detached = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE preview_archives SET "cleanupAt" = ${lease} WHERE id IN (
      SELECT id FROM preview_archives WHERE "auditId" IS NULL AND "cleanupAt" <= ${now}
      ORDER BY "cleanupAt" LIMIT ${BATCH * 2} FOR UPDATE SKIP LOCKED
    ) RETURNING id`
  for (const { id } of detached) {
    if (signal?.aborted) break
    try {
      await store.remove(id, signal)
      await prisma.previewArchive.deleteMany({ where: { id, auditId: null } })
      removed++
    } catch {
      failed++
      logger.warn('Preview archive deletion deferred')
    }
  }
  return { archived, failed, removed, full: ready.length === BATCH || detached.length === BATCH * 2 }
}

// Catch up after sleep without leasing a large queue or retrying a failed
// provider in a tight loop. Each upload still has its own verified commit.
export async function runPreviewArchives({ now = new Date(), signal, store = privateArchives }:
  { now?: Date; signal?: AbortSignal; store?: ArchiveStore } = {}) {
  const totals = { archived: 0, failed: 0, removed: 0 }
  if (store === privateArchives && !isR2Configured()) return totals
  for (let i = 0; i < 3 && !signal?.aborted; i++) {
    const batch = await archiveBatch(now, store, signal)
    totals.archived += batch.archived
    totals.failed += batch.failed
    totals.removed += batch.removed
    if (!batch.full || batch.failed) break
  }
  return totals
}
