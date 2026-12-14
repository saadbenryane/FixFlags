import { createQueueRedis } from './redis'
import { createQueueProducer } from './bullmq-ownership'
import { logger } from '@/lib/logger'
import type Redis from 'ioredis'
import { TASK_QUEUES, type TaskQueue } from '@/lib/audit/progressive/queues'

/** Each group owns its connection. A web session can retire the entire group
 * without disconnecting a worker or a subsequent request. */
export function createAuditQueues() {
  let redis: Redis | undefined
  const connection = () => redis ??= createQueueRedis()
  const tasks = new Map<TaskQueue, ReturnType<typeof createQueueProducer>>()
  const admin = createQueueProducer('admin-operations', { connection,
    onError: error => logger.error('Admin queue diagnostics unavailable', { message: error.message }),
  })
  const audit = createQueueProducer('audit', { connection,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'fixed', delay: 10_000 },
      removeOnComplete: { count: 1000, age: 7 * 24 * 3600 },
      removeOnFail: { count: 5000, age: 30 * 24 * 3600 },
    },
    onError: error => logger.error('Audit queue error', error),
  })

  function getAuditTaskQueue(resource: TaskQueue) {
    let producer = tasks.get(resource)
    if (!producer) {
      producer = createQueueProducer(TASK_QUEUES[resource].name, { connection,
        defaultJobOptions: { attempts: 1, removeOnComplete: { count: 1000, age: 7 * 24 * 3600 }, removeOnFail: { count: 5000, age: 30 * 24 * 3600 } },
        onError: error => logger.error('Execution task queue unavailable', { resource, error: error.message }),
      })
      tasks.set(resource, producer)
    }
    return producer.get()
  }

  function isAuditTaskTransportReady() {
    const client = connection()
    if (client.status === 'wait') void client.connect().catch(() => { /* Connection errors are logged by the client. */ })
    return client.status === 'ready'
  }

  function disconnect() {
    const producers = [audit, admin, ...tasks.values()]
    void Promise.allSettled(producers.map(producer => producer.close())).then(results => {
      redis?.disconnect()
      if (results.some(result => result.status === 'rejected')) logger.warn('An idle queue could not close cleanly')
    })
  }

  return { getAdminOperationQueue: admin.get, getAuditQueue: audit.get, getAuditTaskQueue, isAuditTaskTransportReady, disconnect }
}

export const { getAuditQueue, getAdminOperationQueue, getAuditTaskQueue, isAuditTaskTransportReady } = createAuditQueues()
