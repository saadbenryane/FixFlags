import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'
import { isR2Configured } from '@/lib/storage/r2'
import { readPublicPreviewObservations } from '../checks/public-site-preview'
import { executionTransaction, lockExecutionScope } from '../execution-ownership'
import { PUBLIC_PREVIEW_RETRY } from '../public-preview-scope'
import { captureEvidence, compactEvidence } from './evidence'
import { digest, pack, privateArchives, readVerified, type ArchiveStore } from './storage'

const QUIET_MS = 60_000
const LEASE_MS = 5 * 60_000
const BATCH = 6

function eligible(now: Date) {
  return Prisma.sql`a."anonymousClaimExpiresAt" > ${now}
    AND a."userId" IS NULL AND a."projectId" IS NULL AND a."planAtAdmission" IS NULL
    AND a."auditMode" = 'SINGLE' AND NOT a."includeAi" AND NOT a."isPublic" AND a."scanAccessEncrypted" IS NULL
    AND a.status IN ('COMPLETED', 'FAILED') AND a."updatedAt" <= ${new Date(now.getTime() - QUIET_MS)}
    AND a."executionSpec"->>'scope' = 'SITE'
    AND (a."parentId" IS NULL OR a."executionSpec"->>'publicPreviewRetry' = ${PUBLIC_PREVIEW_RETRY})
    AND (a."executionLeaseUntil" IS NULL OR a."executionLeaseUntil" <= ${now})
    AND NOT EXISTS (SELECT 1 FROM share_links s WHERE s."auditId" = a.id)
    AND NOT EXISTS (SELECT 1 FROM provisional_sites p WHERE p."primaryAuditId" = a.id AND p."claimedProjectId" IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM audit_pipeline_events e WHERE e."auditId" = a.id AND starts_with(e.event, 'protected_'))
    AND NOT EXISTS (SELECT 1 FROM improvement_occurrences i WHERE i."auditId" = a.id)
    AND NOT EXISTS (SELECT 1 FROM flags f JOIN flag_feedback b ON b."flagId" = f.id WHERE f."auditId" = a.id)
    AND NOT EXISTS (SELECT 1 FROM audit_execution_tasks t WHERE t."auditId" = a.id AND
      (t."workState" = 'RUNNING' OR t."workLeaseUntil" > ${now} OR
       (a.status = 'COMPLETED' AND t."workState" IN ('WAITING','READY','RETRY_WAIT'))))`
}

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
      SELECT a.url FROM audits a WHERE a.id = ${auditId} AND a."previewArchiveAfter" = ${lease} AND ${eligible(now)}`
    if (!audit || await captureEvidence(tx, auditId) !== snapshot) return false
    const observations = await readPublicPreviewObservations(tx, { auditId, pageUrl: audit.url })
    const latest = await tx.auditPipelineEvent.findFirst({ where: { auditId, event: 'projection_changed' },
      orderBy: { sequence: 'desc' }, select: { occurredAt: true } })
    await tx.previewArchive.update({ where: { id: ref.id, AND: [{ auditId: null }] },
      data: { auditId, observations, lastActivityAt: latest?.occurredAt, cleanupAt: now } })
    await compactEvidence(tx, auditId)
    return true
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

export async function runPreviewArchives({ now = new Date(), signal, store = privateArchives }:
  { now?: Date; signal?: AbortSignal; store?: ArchiveStore } = {}) {
  let archived = 0, failed = 0, removed = 0
  if (signal?.aborted || (store === privateArchives && !isR2Configured())) return { archived, failed, removed }
  const lease = new Date(now.getTime() + LEASE_MS)
  const ready = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE audits SET "previewArchiveAfter" = ${lease} WHERE id IN (
      SELECT a.id FROM audits a WHERE a."previewArchiveAfter" <= ${now} AND ${eligible(now)}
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
  return { archived, failed, removed }
}
