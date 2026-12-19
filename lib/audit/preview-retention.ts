import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { deleteAuditScreenshotAssets } from '@/lib/storage/screenshots'
import { privatePublicPreview, PUBLIC_PREVIEW_RETRY } from './public-preview-scope'

// Allow in-flight claims and clock skew after the last signed cookie expires.
const CLAIM_GRACE_MS = 60 * 60_000
export const PREVIEW_BATCH_SIZE = 12
export const PREVIEW_MAX_BATCHES = 3
const ASSET_BATCH_SIZE = PREVIEW_BATCH_SIZE * 2
const ASSET_RETRY_MS = 15 * 60_000

/** Only newly admitted, finished private previews can expire. A retry and
 * its original are reachable through either claim and must retire together. */
function eligible(cutoff: Date) {
  return Prisma.sql`
    a."anonymousClaimExpiresAt" <= ${cutoff}
    AND a."userId" IS NULL AND a."projectId" IS NULL AND a."planAtAdmission" IS NULL
    AND a."auditMode" = 'SINGLE' AND NOT a."includeAi" AND NOT a."isPublic" AND a."scanAccessEncrypted" IS NULL
    AND a.status IN ('COMPLETED', 'FAILED') AND a.id ~ '^[a-zA-Z0-9_-]+$'
    AND (a."executionLeaseUntil" IS NULL OR a."executionLeaseUntil" <= ${cutoff})
    AND NOT EXISTS (SELECT 1 FROM share_links s WHERE s."auditId" = a.id)
    AND NOT EXISTS (SELECT 1 FROM provisional_sites p WHERE p."primaryAuditId" = a.id AND p."claimedProjectId" IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM audit_pipeline_events e WHERE e."auditId" = a.id AND starts_with(e.event, 'protected_'))
    AND NOT EXISTS (SELECT 1 FROM audit_execution_tasks t WHERE t."auditId" = a.id
      AND (t."workState" = 'RUNNING' OR t."workLeaseUntil" > ${cutoff}))`
}

async function expireReports(now: Date) {
  const cutoff = new Date(now.getTime() - CLAIM_GRACE_MS)
  const allowed = eligible(cutoff)
  const retryAllowed = Prisma.sql`${allowed}
    AND a."executionSpec"->>'publicPreviewRetry' = ${PUBLIC_PREVIEW_RETRY}
    AND NOT EXISTS (SELECT 1 FROM audits c WHERE c."parentId" = a.id)`
  return prisma.$transaction(async tx => {
    // Lock parents before inspecting children. A new retry needs the parent FK lock.
    const roots = await tx.$queryRaw<{ id: string }[]>`
      SELECT root.id FROM audits root
      WHERE root."parentId" IS NULL AND root."anonymousClaimExpiresAt" <= ${cutoff}
        AND EXISTS (SELECT 1 FROM audits a WHERE a.id = root.id AND ${allowed})
        AND NOT EXISTS (SELECT 1 FROM audits a WHERE a."parentId" = root.id AND (${retryAllowed}) IS NOT TRUE)
      ORDER BY root."anonymousClaimExpiresAt", root.id LIMIT ${PREVIEW_BATCH_SIZE}
      FOR UPDATE OF root SKIP LOCKED`
    if (!roots.length) return 0
    const rootIds = roots.map(root => root.id)
    const retries = await tx.$queryRaw<{ id: string; parentId: string; allowed: boolean | null }[]>`
      SELECT a.id, a."parentId", (${retryAllowed}) AS allowed
      FROM audits a WHERE a."parentId" IN (${Prisma.join(rootIds)}) FOR UPDATE OF a`
    const blocked = new Set(retries.filter(row => !row.allowed).map(row => row.parentId))
    const ids = [...rootIds.filter(id => !blocked.has(id)),
      ...retries.filter(row => !blocked.has(row.parentId)).map(row => row.id)]
    if (!ids.length) return 0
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
    const retired = await expireReports(now)
    expired += retired
    if (signal?.aborted) break
    const cleared = await clearExpiredAssets(now, removeAssets, signal)
    assetsCleared += cleared
    if (retired < PREVIEW_BATCH_SIZE && cleared < ASSET_BATCH_SIZE) break
  }
  return { expired, assetsCleared }
}
