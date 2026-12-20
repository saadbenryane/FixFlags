import type Redis from 'ioredis'
import { prisma } from '@/lib/db'
import { ARCHIVE_BATCH_SIZE, CLAIM_GRACE_MS, canArchive, expiryPolicy } from '@/lib/audit/preview-policy'

// Recovery only wakes the worker. Private bucket credentials stay on the worker.
// A failed upload must never hold a browser process awake indefinitely.
const WAKE_WINDOW = 'fixflags:preview-maintenance:wake:v1'
const GROUP_DELAY_MS = 60 * 60_000

export async function previewBacklog(now = new Date()) {
  const { rootAllowed } = expiryPolicy(now)
  const [, [row]] = await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL jit = off`,
    prisma.$queryRaw<{ archives: number; expiries: number; objects: number; oldest: Date | null }[]>`
      WITH due AS (
        (SELECT 'archive' AS kind, a."updatedAt" AS due FROM audits a
         WHERE a."previewArchiveAfter" <= ${now} AND ${canArchive(now)}
         ORDER BY a."previewArchiveAfter" LIMIT 1001)
        UNION ALL
        (SELECT 'expiry', root."anonymousClaimExpiresAt" + ${CLAIM_GRACE_MS} * interval '1 millisecond' FROM audits root
         WHERE ${rootAllowed} ORDER BY root."anonymousClaimExpiresAt" LIMIT 1001)
        UNION ALL
        (SELECT 'object', "cleanupAt" FROM preview_archives WHERE "auditId" IS NULL AND "cleanupAt" <= ${now}
         ORDER BY "cleanupAt" LIMIT 1001)
        UNION ALL
        (SELECT 'object', "nextAttemptAt" FROM expired_preview_assets WHERE "nextAttemptAt" <= ${now}
         ORDER BY "nextAttemptAt" LIMIT 1001)
      )
      SELECT count(*) FILTER (WHERE kind='archive')::int AS archives,
        count(*) FILTER (WHERE kind='expiry')::int AS expiries,
        count(*) FILTER (WHERE kind='object')::int AS objects, min(due) AS oldest FROM due`,
  ])
  const { archives, expiries, objects, oldest } = row
  const ageMs = oldest ? Math.max(0, +now - +oldest) : 0
  return { archives, expiries, objects, ageMs }
}

export async function claimMaintenanceWake(redis: Redis, backlog: Awaited<ReturnType<typeof previewBacklog>>) {
  const { archives, expiries, objects, ageMs } = backlog
  if (archives + expiries + objects < ARCHIVE_BATCH_SIZE && ageMs < GROUP_DELAY_MS) return false
  return await redis.set(WAKE_WINDOW, '1', 'EX', 30 * 60, 'NX') === 'OK'
}
