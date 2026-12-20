import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { deleteAuditScreenshotAssets } from '@/lib/storage/screenshots'
import { privatePublicPreview } from './public-preview-scope'
import { expiryPolicy } from './preview-policy'

export const PREVIEW_BATCH_SIZE = 12
export const PREVIEW_MAX_BATCHES = 3
const ASSET_BATCH_SIZE = PREVIEW_BATCH_SIZE * 2
const ASSET_RETRY_MS = 15 * 60_000

async function expireReports(now: Date, signal?: AbortSignal) {
  const { cutoff, rootAllowed } = expiryPolicy(now)
  // Search without holding row locks or spending the write transaction's deadline.
  // Leave room for another worker to have locked a full batch.
  const [, candidates] = await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL jit = off`,
    prisma.$queryRaw<{ id: string }[]>`
      SELECT root.id FROM audits root WHERE ${rootAllowed}
      ORDER BY root."anonymousClaimExpiresAt", root.id LIMIT ${PREVIEW_BATCH_SIZE * 2}`,
  ])
  if (!candidates.length || signal?.aborted) return 0

  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL jit = off`
    // Lock parents before inspecting children. A new retry needs the parent FK lock.
    const roots = await tx.$queryRaw<{ id: string }[]>`
      SELECT root.id FROM audits root
      WHERE root.id IN (${Prisma.join(candidates.map(row => row.id))})
      ORDER BY root."anonymousClaimExpiresAt", root.id LIMIT ${PREVIEW_BATCH_SIZE}
      FOR UPDATE OF root SKIP LOCKED`
    if (!roots.length) return 0
    const rootIds = roots.map(row => row.id)
    const retries = await tx.$queryRaw<{ id: string; parentId: string }[]>`
      SELECT a.id, a."parentId" FROM audits a
      WHERE a."parentId" IN (${Prisma.join(rootIds)}) FOR UPDATE OF a`
    // Candidates may have been claimed, shared or renewed. Only the policy
    // evaluated with the whole family locked can authorize deletion.
    const stillEligible = await tx.$queryRaw<{ id: string }[]>`
      SELECT root.id FROM audits root WHERE root.id IN (${Prisma.join(rootIds)}) AND ${rootAllowed}`
    const eligible = new Set(stillEligible.map(row => row.id))
    const ids = [...eligible, ...retries.filter(row => eligible.has(row.parentId)).map(row => row.id)]
    if (!ids.length || signal?.aborted) return 0
    // Only remove the provisional workspace when this is still its primary report.
    await tx.provisionalSite.deleteMany({ where: { primaryAuditId: { in: ids }, claimedProjectId: null } })
    // Occurrences reference a flag by unique ID without a foreign key.
    await tx.$executeRaw`DELETE FROM graph_issue_occurrence o USING flags f
      WHERE o."flagId" = f.id AND f."auditId" IN (${Prisma.join(ids)})`
    await tx.expiredPreviewAssets.createMany({ data: ids.map(auditId => ({ auditId, nextAttemptAt: now })) })
    const deleted = await tx.audit.deleteMany({ where: { ...privatePublicPreview, id: { in: ids },
      includeAi: false, planAtAdmission: null, status: { in: ['COMPLETED', 'FAILED'] }, anonymousClaimExpiresAt: { lte: cutoff } } })
    if (deleted.count !== ids.length) throw new Error('Preview ownership changed during expiry')
    return deleted.count
  })
}

async function clearExpiredAssets(now: Date, removeAssets: typeof deleteAuditScreenshotAssets, signal?: AbortSignal) {
  // Commit before storage I/O. On interruption the durable deletion retries
  // independently, without holding a connection or blocking newer reports.
  const due = await prisma.$queryRaw<{ auditId: string }[]>`
    UPDATE expired_preview_assets SET "nextAttemptAt" = ${new Date(now.getTime() + ASSET_RETRY_MS)}
    WHERE "auditId" IN (SELECT "auditId" FROM expired_preview_assets WHERE "nextAttemptAt" <= ${now}
      ORDER BY "nextAttemptAt", "auditId" LIMIT ${ASSET_BATCH_SIZE} FOR UPDATE SKIP LOCKED)
    RETURNING "auditId"`
  const ids = due.map(row => row.auditId)
  if (!ids.length) return 0
  await removeAssets(ids, { signal })
  await prisma.expiredPreviewAssets.deleteMany({ where: { auditId: { in: ids } } })
  return ids.length
}

export async function runPreviewRetention({
  now = new Date(), signal, removeAssets = deleteAuditScreenshotAssets,
}: { now?: Date; signal?: AbortSignal; removeAssets?: typeof deleteAuditScreenshotAssets } = {}) {
  let expired = 0
  let assetsCleared = 0
  // Catch up after sleep without increasing the polling rate or transaction size.
  // Only a full batch justifies another pass under the same scheduler lease.
  for (let batch = 0; batch < PREVIEW_MAX_BATCHES && !signal?.aborted; batch++) {
    const retired = await expireReports(now, signal)
    expired += retired
    if (signal?.aborted) break
    const cleared = await clearExpiredAssets(now, removeAssets, signal)
    assetsCleared += cleared
    if (retired < PREVIEW_BATCH_SIZE && cleared < ASSET_BATCH_SIZE) break
  }
  return { expired, assetsCleared }
}
