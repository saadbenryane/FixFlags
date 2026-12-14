import type Redis from 'ioredis'
import { prisma } from '@/lib/db'
import { TASK_QUEUES } from '@/lib/audit/progressive/queues'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'
import { RECOVERY_KEY } from '@/lib/runtime/worker-wake.mjs'

// BullMQ 5 retains terminal jobs. Only live lists and sorted sets require a
// consumer. Include scheduled retries and queue-only repo and integrity jobs.
export async function queuedWork(redis: Redis) {
  const queues = ['audit', 'admin-operations', 'uptime-probes', ...Object.values(TASK_QUEUES).map(q => q.name)]
  const pipeline = redis.pipeline()
  for (const name of queues) {
    const prefix = 'bull:' + name + ':'
    for (const list of ['active', 'wait', 'paused']) pipeline.llen(prefix + list)
    for (const set of ['prioritized', 'delayed', 'waiting-children']) pipeline.zcard(prefix + set)
  }
  const counts = await pipeline.exec()
  if (!counts || counts.some(([error]) => error)) throw new Error('Queue demand unavailable')
  return counts.some(([, count]) => Number(count) > 0)
}

export async function durableWork(now = new Date()) {
  if (await prisma.project.findFirst({ where: uptimeProjectWhere(now), select: { id: true } })) return true
  const [result] = await prisma.$queryRaw<Array<{ busy: boolean }>>`
    SELECT EXISTS (SELECT 1 FROM audits WHERE status NOT IN ('COMPLETED','FAILED'))
      OR EXISTS (SELECT 1 FROM run_requests WHERE status IN ('QUEUED','RUNNING'))
      OR EXISTS (SELECT 1 FROM admin_operations WHERE status IN ('QUEUED','RUNNING'))
      OR EXISTS (SELECT 1 FROM audit_execution_tasks t JOIN audits a ON a.id = t."auditId"
          WHERE t."workKind" IN ('finalize','prescription')
          AND t."workState" NOT IN ('COMPLETED','BLOCKED','EXHAUSTED') AND a.status <> 'FAILED')
      OR EXISTS (SELECT 1 FROM audits WHERE "watchNotificationStatus" IN ('PENDING','SENDING','FAILED')
          AND "watchNotificationNextAttemptAt" IS NOT NULL AND "watchNotificationAttempts" < "watchNotificationAttemptCeiling")
      OR EXISTS (SELECT 1 FROM uptime_notifications WHERE status IN ('PENDING','SENDING')
          AND attempts < "maxAttempts")
      OR EXISTS (SELECT 1 FROM site_account_messages)
      OR EXISTS (SELECT 1 FROM notification_digests WHERE status IN ('PENDING','SENDING','FAILED')
          AND attempts < 5 AND "nextAttemptAt" <= ${now})
      OR EXISTS (SELECT 1 FROM email_logs e JOIN users u ON e."userId" = u.id
          LEFT JOIN notification_preferences n ON n."userId" = e."userId"
          WHERE e.status IN ('PENDING','FAILED') AND e.attempts < 5
          AND u."lifecycleStatus" = 'ACTIVE' AND u."emailVerified"
          AND (e."emailType" = 'welcome' OR e."emailType" LIKE 'weekly-start:%' OR n."productTips")
          AND (e."nextAttemptAt" IS NULL OR e."nextAttemptAt" <= ${now}))
      OR EXISTS (SELECT 1 FROM revenue_paths WHERE "watchNextRunAt" <= ${now} OR "pulseNextRunAt" <= ${now})
      AS busy`
  return result.busy
}

export async function hasDemand(redis: Redis) {
  return await durableWork() || await queuedWork(redis)
}

// Losing the independent recovery schedule must leave an active consumer.
export async function canPark(redis: Redis) {
  return Boolean(await redis.get(RECOVERY_KEY)) && !await hasDemand(redis)
}
