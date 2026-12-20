import { prisma } from '../lib/db'
import { createQueueRedis } from '../lib/queue/redis'
import { claimMaintenanceWake, previewBacklog } from '../lib/queue/preview-maintenance'
import { hasDemand } from '../lib/queue/worker-demand'
import { ensureWorkerAwake } from '../lib/queue/wake'
import { ACTIVE_KEY, RECOVERY_KEY, STANDBY_KEY } from '../lib/runtime/worker-wake.mjs'

async function sweep() {
  if (!process.env.WORKER_WAKE_ORIGIN || !process.env.WORKER_WAKE_SECRET || !process.env.REDIS_URL || !process.env.DATABASE_URL)
    throw new Error('Missing worker recovery configuration')
  const redis = createQueueRedis()
  try {
    await redis.connect()
    const busy = await hasDemand(redis)
    const parked = await redis.get(STANDBY_KEY)
    // An interrupted worker leaves no standby receipt. A healthy active
    // consumer does its own scheduling. Expired receipts also run maintenance.
    const active = await redis.get(ACTIVE_KEY)
    let wake = !active && (busy || !parked)
    if (wake) await ensureWorkerAwake()
    // Never delay a visitor behind a maintenance query or its rate window.
    const backlog = await previewBacklog()
    if (backlog.ageMs >= 2 * 3_600_000) console.warn('Preview cleanup is overdue', backlog)
    if (!active && !wake && await claimMaintenanceWake(redis, backlog)) {
      await ensureWorkerAwake()
      wake = true
    }
    await redis.set(RECOVERY_KEY, '1', 'EX', 15 * 60)
    console.log('Worker recovery sweep', { busy, active: Boolean(active), parked: Boolean(parked), wake, backlog })
  } finally {
    redis.disconnect()
    await prisma.$disconnect()
  }
}
const deadline = setTimeout(() => process.exit(1), 55_000)
sweep().catch(() => { console.error('Worker recovery sweep failed'); process.exitCode = 1 }).finally(() => clearTimeout(deadline))
