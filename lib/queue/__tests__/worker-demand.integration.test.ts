import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Queue } from 'bullmq'
import { prisma } from '@/lib/db'
import { RECOVERY_KEY } from '@/lib/runtime/worker-wake.mjs'
import { canPark, durableWork, queuedWork } from '../worker-demand'
import { claimMaintenanceWake, previewBacklog } from '../preview-maintenance'
import { createQueueRedis } from '../redis'

const run = process.env.WORKER_DEMAND_DB_REQUIRED === 'true' ? describe : describe.skip
run('isolated PostgreSQL and Redis standby boundary', () => {
  const userId = randomUUID()
  const redis = createQueueRedis()
  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL!), broker = new URL(process.env.REDIS_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname)
        || !['localhost', '127.0.0.1'].includes(broker.hostname) || !broker.port || broker.port === '6379')
      throw new Error('Requires isolated execution database and broker')
    await redis.connect()
    expect(await redis.dbsize()).toBe(0)
  })
  afterAll(async () => { redis.disconnect(); await prisma.$disconnect() })
  it('keeps recovery online until independent sweeps work, then honors paid monitoring and pause', async () => {
    expect(await canPark(redis)).toBe(false)
    await redis.set(RECOVERY_KEY, '1', 'EX', 60)
    expect(await canPark(redis)).toBe(true)
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test' } })
    const site = await prisma.project.create({ data: { userId, name: 'Standby test', canonicalHost: 'example.test', url: 'https://example.test/', watchInterval: 'WEEKLY' } })
    expect(await durableWork()).toBe(false)
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    expect(await canPark(redis)).toBe(false)
    await prisma.project.update({ where: { id: site.id }, data: { watchPausedAt: new Date() } })
    expect(await canPark(redis)).toBe(true)
  })
  it('wakes a parked worker for delayed cleanup without keeping browsers active or looping on failure', async () => {
    const now = new Date()
    const preview = await prisma.audit.create({ data: { url: 'https://example.test/', status: 'COMPLETED',
      isPublic: false, includeAi: false, auditMode: 'SINGLE', executionSpec: { scope: 'SITE' },
      anonymousClaimExpiresAt: new Date(+now + 86_400_000), updatedAt: now, previewArchiveAfter: now } })
    try {
      expect(await previewBacklog(now)).toEqual({ archives: 0, expiries: 0, objects: 0, ageMs: 0 })
      const fresh = await previewBacklog(new Date(+now + 120_000))
      expect(fresh.archives).toBe(1)
      expect(await claimMaintenanceWake(redis, fresh)).toBe(false)
      const overdue = await previewBacklog(new Date(+now + 3_600_000))
      expect(await claimMaintenanceWake(redis, overdue)).toBe(true)
      expect(await claimMaintenanceWake(redis, overdue)).toBe(false)
      expect(await canPark(redis)).toBe(true)
      const expired = await previewBacklog(new Date(+now + 2 * 86_400_000))
      expect(expired).toMatchObject({ archives: 0, expiries: 1 })
      await prisma.audit.update({ where: { id: preview.id }, data: { isPublic: true } })
      expect((await previewBacklog(new Date(+now + 2 * 86_400_000))).expiries).toBe(0)
    } finally {
      await prisma.audit.delete({ where: { id: preview.id } })
    }
  })
  it.each(['audit', 'audit-task-browser', 'uptime-probes', 'admin-operations'])('blocks sleep on waiting or delayed %s jobs', async name => {
    const queue = new Queue(name, { connection: redis })
    try {
      for (const options of [{}, { delay: 60_000 }, { priority: 2 }]) {
        const job = await queue.add('example', {}, options)
        expect(await queuedWork(redis)).toBe(true)
        await job.remove()
        expect(await queuedWork(redis)).toBe(false)
      }
    } finally { await queue.close() }
  })
})
