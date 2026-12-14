import { createRedisSession } from '@/lib/runtime/redis-session'
import * as queues from './client'

type Clients = Pick<typeof queues, 'getAuditQueue' | 'getAdminOperationQueue' | 'getAuditTaskQueue'>
const webQueues = createRedisSession(() => queues.createAuditQueues())

export function withRequestQueues<T>(run: (clients: Clients) => Promise<T>) {
  return process.env.FIXFLAGS_PROCESS_ROLE === 'web' ? webQueues(run) : run(queues)
}

export function addAuditJob(...args: Parameters<ReturnType<typeof queues.getAuditQueue>['add']>) {
  return withRequestQueues(clients => clients.getAuditQueue().add(...args))
}

export function removeAuditJob(id: string) {
  return withRequestQueues(clients => clients.getAuditQueue().remove(id))
}
