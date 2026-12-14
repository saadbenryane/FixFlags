import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { getAuditQueue } from '../client'
import { getWorkerExecutionCounts } from '../estimate'
import { addAuditJob, removeAuditJob, withRequestQueues } from '../request-queues'

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip
run('idle web queues with real Redis', () => {
  it('closes the shared web transport and can publish again without closing the worker connection', async () => {
    const database = new URL(process.env.DATABASE_URL!)
    const broker = new URL(process.env.REDIS_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname) ||
      !['localhost', '127.0.0.1'].includes(broker.hostname)) throw new Error('Use the disposable execution verifier')
    const worker = getAuditQueue()
    const connection = await worker.waitUntilReady()
    const jobId = 'idle-' + randomUUID()
    vi.stubEnv('FIXFLAGS_PROCESS_ROLE', 'web')
    try {
      await getWorkerExecutionCounts()
      const first = await withRequestQueues(queues => queues.getAuditQueue().waitUntilReady())
      expect(first).not.toBe(connection)
      await vi.waitFor(() => expect(first.status).toBe('end'), { timeout: 36_000, interval: 250 })
      expect(await connection.ping()).toBe('PONG')
      await addAuditJob('audit', { auditId: jobId }, { jobId })
      expect((await worker.getJob(jobId))?.id).toBe(jobId)
      await removeAuditJob(jobId)
      expect(await worker.getJob(jobId)).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
      await worker.remove(jobId)
      await worker.close()
      connection.disconnect()
    }
  }, 45_000)
})
