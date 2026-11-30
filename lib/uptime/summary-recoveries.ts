import { Prisma } from '@prisma/client'
import { normalizeAuditUrl } from '@/lib/audit/url'
import { prisma } from '@/lib/db'
import { currentUptimeNotificationTargetSql } from './monitor-target'

type SummaryRecoveryScope = { id: string; url: string; watchTargetRevision: number; since: Date }

/** Count committed recoveries without scanning individual probes or borrowing a previous target's history. */
export async function loadSummaryRecoveries(userId: string, sites: readonly SummaryRecoveryScope[], through: Date) {
  const targets = sites.flatMap(site => {
    const target = normalizeAuditUrl(site.url)
    return target.ok ? [Prisma.sql`(${site.id}::text, ${site.url}::text, ${site.watchTargetRevision}::integer, ${target.url}::text, ${site.since}::timestamp)`] : []
  })
  if (!targets.length) return new Map<string, number>()
  const rows = await prisma.$queryRaw<Array<{ id: string; count: number }>>`
    SELECT p.id, count(*)::integer AS count
    FROM (VALUES ${Prisma.join(targets)}) scope(id, url, revision, target, since)
    JOIN projects p ON p.id = scope.id AND p.url = scope.url AND p."watchTargetRevision" = scope.revision
    JOIN users u ON u.id = p."userId"
    JOIN uptime_monitors m ON m."projectId" = p.id AND m."targetUrl" = scope.target AND m.enabled
    JOIN uptime_incidents i ON i."monitorId" = m.id AND ${currentUptimeNotificationTargetSql}
    WHERE p."userId" = ${userId} AND u."lifecycleStatus" = 'ACTIVE' AND p."deletedAt" IS NULL AND p."watchPausedAt" IS NULL
      AND p."watchInterval" IS NOT NULL AND p."notificationLevel" <> 'OFF' AND p."notifyOnRecovery"
      AND i."recoveredAt" > scope.since AND i."recoveredAt" <= ${through} AND i."recoveredAt" >= i."confirmedAt"
    GROUP BY p.id`
  return new Map(rows.map(row => [row.id, row.count]))
}
