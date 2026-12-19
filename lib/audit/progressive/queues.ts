import { publicPreviewChecks } from '@/lib/sites/results-gate-contract'
import type { TaskKind, TaskInput } from './contracts'
import { browserCapacity, publicHttpCapacity, configuredLimit } from './capacity'
import { Prisma } from '@prisma/client'

export const TASK_QUEUES = {
  http: { name: 'audit-task-http', concurrency: publicHttpCapacity.capacity },
  browser: { name: 'audit-task-browser', concurrency: browserCapacity.capacity },
  pagespeed: { name: 'audit-task-pagespeed', concurrency: configuredLimit('AUDIT_PAGESPEED_CONCURRENCY', 2) },
  // Every task makes at most two requests against the project's 150/minute quota.
  crux: { name: 'audit-task-crux', concurrency: 2, limiter: { max: 1, duration: 1000 } },
  google: { name: 'audit-task-google', concurrency: configuredLimit('AUDIT_GOOGLE_CONCURRENCY', 2) },
  // Retain this queue for AI and deliveries published before resource isolation.
  provider: { name: 'audit-task-provider', concurrency: configuredLimit('AUDIT_PROVIDER_CONCURRENCY', 2) },
  evaluate: { name: 'audit-task-evaluate', concurrency: configuredLimit('AUDIT_EVALUATOR_CONCURRENCY', 2) },
  availability: { name: 'audit-task-availability', concurrency: 1 },
} as const
export type TaskQueue = keyof typeof TASK_QUEUES
export const DELIVERY_RECHECK_MS = 30_000
/** Prioritize queued primary-page work over linked documents. Active graphs are
 * bounded, so linked work retains a finite cohort. */
export function priorityForTask(kind: TaskKind, input: TaskInput, attempts = 0, continuation = false, ageMs = 0): number {
  if (kind === 'prescription') return 1
  // A slow provider retry must not overtake untried linked-page measurements.
  // Bound the persisted attempt count to BullMQ's supported priority range.
  if (kind === 'pagespeed') return Math.min(500_000, Math.max(0, Math.floor(attempts))) * 4 + (input.primary ? 1 : 3)
  // A resumed HTTP cohort must eventually compete with new primary requests.
  // This promotes queue order without increasing delivery or worker capacity.
  if (continuation && ageMs >= 2 * DELIVERY_RECHECK_MS && ['http', 'discovery', 'search', 'check'].includes(kind)) return 1
  if (['pagespeed', 'crux', 'google', 'judge'].includes(kind)) return input.primary ? 1 : 3
  if (queueForTask(kind, input) === 'browser') {
    if (ageMs >= 2 * DELIVERY_RECHECK_MS) return 1
    return input.primary ? continuation ? 2 : 1 : continuation ? 4 : 3
  }
  // Give the entered page's first useful results an early evaluation slot.
  // Aged work competes at the same priority so a burst cannot starve it.
  if (kind === 'check' && input.primary && input.module && Object.hasOwn(publicPreviewChecks, input.module)) return 1
  if (queueForTask(kind, input) === 'evaluate' && ageMs >= 2 * DELIVERY_RECHECK_MS) return 1
  return kind === 'http' ? 1 : kind === 'check' ? 2 : 3
}
// First matching rule owns routing for both delivery and capacity accounting.
const routing: Array<{ kinds: TaskKind[]; modules?: string[]; queue: TaskQueue }> = [
  { kinds: ['bindings'], modules: ['HTTP_AVAILABILITY'], queue: 'availability' },
  { kinds: ['browser', 'motion', 'overlays', 'keyboard', 'captures', 'flow', 'slow-replay', 'journeys', 'bindings', 'fixture-setup', 'automatic-accounts'], queue: 'browser' },
  { kinds: ['pagespeed'], queue: 'pagespeed' }, { kinds: ['google'], queue: 'google' },
  { kinds: ['crux'], queue: 'crux' },
  { kinds: ['judge', 'prescription'], queue: 'provider' },
  { kinds: ['search'], modules: ['search-canonical', 'search-crawl'], queue: 'http' },
  // Destination requests use HTTP capacity, keeping local evaluation independent.
  { kinds: ['check'], modules: ['og-image', 'auth-checkout', 'seo'], queue: 'http' },
  { kinds: ['http', 'search-resources', 'discovery'], queue: 'http' },
]
export function queueForTask(kind: TaskKind, input: TaskInput): TaskQueue {
  return routing.find(rule => rule.kinds.includes(kind) && (!rule.modules || rule.modules.includes(input.module ?? '')))?.queue ?? 'evaluate'
}
/** Fixed delivery alias, never interpolated from a caller. */
export const deliveryResourceSql = Prisma.sql`CASE ${Prisma.join(routing.map(rule => Prisma.sql`
  WHEN delivery."workKind" IN (${Prisma.join(rule.kinds)})
    ${rule.modules ? Prisma.sql`AND delivery."workInput"->>'module' IN (${Prisma.join(rule.modules)})` : Prisma.empty}
  THEN ${rule.queue}`), ' ')} ELSE 'evaluate' END`

/** Small independent delivery windows bound live deliveries as well as workers.
 * Additional admitted work remains in the existing database task ledger. */
export function taskDeliveryWindow(resource: TaskQueue): number {
  return Math.max(8, TASK_QUEUES[resource].concurrency * 4)
}
