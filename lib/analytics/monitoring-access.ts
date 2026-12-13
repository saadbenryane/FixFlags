import { monitoringAccountSql } from '@/lib/billing/monitoring-query'
import { prisma } from '@/lib/db'

/** Count eligibility separately from successful delivery. No owner or target identifiers leave the query. */
export async function monitoringAccessSummary(now: Date) {
  const [counts] = await prisma.$queryRaw<Array<{
    eligible: number; subscriptions: number; trials: number; grants: number; suspended: number; paused: number
  }>>`
    WITH schedules AS (
      SELECT p."watchPausedAt" IS NOT NULL AS paused, ${monitoringAccountSql(now)} AS eligible,
        CASE WHEN u.plan IN ('BUILDER','TEAM') THEN u."subscriptionStatus"::text END AS subscription
      FROM projects p JOIN users u ON u.id = p."userId"
      WHERE p."deletedAt" IS NULL AND p."watchInterval" IS NOT NULL AND u."lifecycleStatus" = 'ACTIVE'
    )
    SELECT count(*) FILTER (WHERE NOT paused AND eligible)::int AS eligible,
      count(*) FILTER (WHERE NOT paused AND eligible AND subscription = 'ACTIVE')::int AS subscriptions,
      count(*) FILTER (WHERE NOT paused AND eligible AND subscription = 'TRIALING')::int AS trials,
      count(*) FILTER (WHERE NOT paused AND eligible AND coalesce(subscription,'') NOT IN ('ACTIVE','TRIALING'))::int AS grants,
      count(*) FILTER (WHERE NOT paused AND NOT eligible)::int AS suspended,
      count(*) FILTER (WHERE paused)::int AS paused
    FROM schedules`
  if (!counts) throw new Error('Monitoring access counts unavailable')
  return counts
}
