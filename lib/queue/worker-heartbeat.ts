import { RECOVERY_KEY, STANDBY_KEY } from '@/lib/runtime/worker-wake.mjs'
import { createRedisSession } from '@/lib/runtime/redis-session'
import { accountInfrastructureReady } from '@/lib/sites/accounts/contracts'
import { accountConfigurationFingerprint } from '@/lib/sites/accounts/configuration'
import { createQueueRedis } from './redis'
import { randomUUID } from 'node:crypto'
import type Redis from 'ioredis'
import { executionSpecSchema } from '@/lib/sites/domain/execution-spec'
import { resolveCommitSha } from '@/lib/health/commit-sha'
import type { browserContextInventory } from '@/lib/audit/browser/context-inventory'

const HEARTBEAT_PREFIX = 'fixflags:worker:heartbeat:'
const STALLED_COUNT_KEY = 'fixflags:worker:stalled-count'
const HEARTBEAT_TTL_SECONDS = 45
export const WORKER_ID =
  process.env.RAILWAY_REPLICA_ID ??
  process.env.FIXFLAGS_WORKER_ID ??
  randomUUID()
const WORKER_BOOTED_AT_MS = Date.now()
const WORKER_VERSION = process.env.npm_package_version ?? '0.1.0'
const WORKER_SHA = resolveCommitSha() ?? 'unknown'

let redis: Redis | null = null
let stopping = false
let draining = false
let runtimeReady = false
let publishedHeartbeat: WorkerHeartbeatRecord | null = null
let diagnostics: WorkerDiagnostics = {
  browserOk: false,
  activeBrowserContexts: 0,
  lastBrowserConnectedAt: null,
  lastSuccessfulBrowserProbeAt: null,
  uptimeReady: false, lastUptimeSweepAt: null,
  queueState: 'starting',
}

function getRedis(): Redis {
  if (!redis) {
    // Diagnostics are bounded RPCs, not BullMQ's persistent blocking consumer.
    redis = createQueueRedis()
  }
  return redis
}

export interface WorkerDiagnostics {
  contextOwnership?: ReturnType<typeof browserContextInventory>
  uptimeReady?: boolean
  lastUptimeSweepAt?: string | null
  browserOk: boolean
  activeBrowserContexts: number
  browserResources?: import('../audit/browser/context-lifetime').AuditContextDiagnostics
  lastBrowserConnectedAt: string | null
  lastSuccessfulBrowserProbeAt: string | null
  queueState: 'starting' | 'idle' | 'active' | 'paused' | 'stopping'
}

export interface WorkerHeartbeatRecord extends WorkerDiagnostics {
  workerId: string
  lastSeenMs: number
  configuredConcurrency: number
  bootedAtMs?: number
  version?: string
  sha?: string
  supportedScopes?: string[]
  accountChecksReady?: boolean
  accountConfigurationFingerprint?: string | null
}

/** Private readiness acknowledgement to the process that owns this worker. */
export function publishWorkerState(state: 'starting' | 'ready' | 'stopping') {
  runtimeReady = state === 'ready'
  const now = Date.now()
  const ready = publishedHeartbeat && heartbeatIsFresh(publishedHeartbeat, now) && uptimeSweepIsFresh(publishedHeartbeat, now) &&
    (publishedHeartbeat.queueState === 'idle' || publishedHeartbeat.queueState === 'active')
  if (process.connected && process.send)
    process.send({ type: 'fixflags:worker-state', state: state === 'ready' && !ready ? 'starting' : state }, () => {})
}

/** Called by the worker process on start, idle tick, and each job lifecycle event. */
export async function touchWorkerHeartbeat(
  update?: Partial<WorkerDiagnostics>
): Promise<void> {
  if (stopping) return
  diagnostics = { ...diagnostics, ...update, ...(draining ? { queueState: 'stopping' as const } : {}) }
  const record: WorkerHeartbeatRecord = {
    workerId: WORKER_ID,
    lastSeenMs: Date.now(),
    configuredConcurrency: configuredWorkerConcurrency(),
    bootedAtMs: WORKER_BOOTED_AT_MS,
    version: WORKER_VERSION,
    sha: WORKER_SHA,
    supportedScopes: [...executionSpecSchema.shape.scope.options],
    accountChecksReady: accountInfrastructureReady(),
    accountConfigurationFingerprint: accountConfigurationFingerprint(),
    ...diagnostics,
  }
  await getRedis().set(
    `${HEARTBEAT_PREFIX}${WORKER_ID}`,
    JSON.stringify(record),
    'EX',
    HEARTBEAT_TTL_SECONDS
  )
  publishedHeartbeat = record
  if (runtimeReady && record.queueState !== 'starting') publishWorkerState(record.queueState === 'stopping' ? 'stopping' : 'ready')
}

export interface WorkerHeartbeatStatus {
  uptimeReady: boolean
  accountChecksReady: boolean
  accountConfigurationMatches: boolean
  alive: boolean
  lastSeenMs: number | null
  ageSeconds: number | null
  workerCount: number
  browserOk: boolean
  activeBrowserContexts: number
  contextOwnership?: ReturnType<typeof browserContextInventory> | null
  configuredConcurrency: number
  workers: Array<{
    workerId: string
    bootedAtMs: number | null
    version: string
    sha: string
    supportedScopes?: string[]
    lastBrowserConnectedAt: string | null
    lastSuccessfulBrowserProbeAt: string | null
    browserResources: import('../audit/browser/context-lifetime').AuditContextDiagnostics | null
    queueState: WorkerDiagnostics['queueState']
  }>
}

function configuredWorkerConcurrency(): number {
  const value = Number.parseInt(process.env.AUDIT_WORKER_CONCURRENCY ?? '', 10)
  return Number.isFinite(value) && value > 0
    ? value
    : process.env.NODE_ENV === 'production'
      ? 2
      : 1
}

export async function recordStalledJob(): Promise<void> {
  await getRedis().incr(STALLED_COUNT_KEY)
}

const withDiagnostics = createRedisSession(() => createQueueRedis())

export async function confirmedStandby() {
  if (!process.env.WORKER_WAKE_ORIGIN || !process.env.WORKER_WAKE_SECRET) return false
  const [parked, recovery] = await withDiagnostics(client => client.mget(STANDBY_KEY, RECOVERY_KEY))
  return Boolean(parked && recovery)
}

export function canConfirmStandby() {
  return process.env.ACCOUNT_CHECKS_ENABLED === 'false' && publishedHeartbeat?.browserOk && uptimeSweepIsFresh(publishedHeartbeat, Date.now()) &&
    heartbeatIsFresh(publishedHeartbeat, Date.now()) && !draining && runtimeReady
}

export async function readStalledJobCount(): Promise<number> {
  const value = await withDiagnostics(client => client.get(STALLED_COUNT_KEY))
  const count = Number.parseInt(value ?? '0', 10)
  return Number.isFinite(count) && count > 0 ? count : 0
}

/** Keep a fresh stopping record while consumers finish their active work. */
export async function beginWorkerShutdown(): Promise<void> {
  draining = true
  await touchWorkerHeartbeat({ queueState: 'stopping' })
}

export async function clearWorkerHeartbeat(): Promise<void> {
  stopping = true
  if (!redis) return
  const client = redis
  redis = null
  try { await client.del(`${HEARTBEAT_PREFIX}${WORKER_ID}`) }
  finally { client.disconnect() }
}

async function listHeartbeatKeys(client: Redis): Promise<string[]> {
  let cursor = '0'
  const keys: string[] = []
  do {
    const [next, page] = await client.scan(
      cursor,
      'MATCH',
      `${HEARTBEAT_PREFIX}*`,
      'COUNT',
      100
    )
    cursor = next
    keys.push(...page)
  } while (cursor !== '0')
  return keys
}

/** Read aggregate worker liveness from Redis (web process). */
export async function readWorkerHeartbeat(): Promise<WorkerHeartbeatStatus> {
  return withDiagnostics(readHeartbeatSnapshot)
}

async function readHeartbeatSnapshot(client: Redis): Promise<WorkerHeartbeatStatus> {
  const keys = await listHeartbeatKeys(client)
  if (keys.length === 0) {
    return {
      uptimeReady: false, accountChecksReady: false, accountConfigurationMatches: false,
      alive: false,
      lastSeenMs: null,
      ageSeconds: null,
      workerCount: 0,
      browserOk: false,
      activeBrowserContexts: 0,
      configuredConcurrency: 0,
      workers: [],
    }
  }
  const values = await client.mget(...keys)
  const records = values.flatMap((raw) => {
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw) as WorkerHeartbeatRecord
      return Number.isFinite(parsed.lastSeenMs) ? [parsed] : []
    } catch {
      return []
    }
  })
  return aggregateWorkerHeartbeats(records)
}

export function aggregateWorkerHeartbeats(
  records: WorkerHeartbeatRecord[],
  now = Date.now()
): WorkerHeartbeatStatus {
  const aliveRecords = records.filter(record => heartbeatIsFresh(record, now))
  if (aliveRecords.length === 0) {
    return {
      uptimeReady: false, accountChecksReady: false, accountConfigurationMatches: false,
      alive: false,
      lastSeenMs: null,
      ageSeconds: null,
      workerCount: 0,
      browserOk: false,
      activeBrowserContexts: 0,
      configuredConcurrency: 0,
      workers: [],
    }
  }
  const lastSeenMs = Math.max(...aliveRecords.map((record) => record.lastSeenMs))
  return {
    uptimeReady: aliveRecords.every(record => uptimeSweepIsFresh(record, now)),
    accountChecksReady: aliveRecords.every(record => record.accountChecksReady === true),
    accountConfigurationMatches: accountConfigurationFingerprint() != null && aliveRecords.every(record =>
      record.accountConfigurationFingerprint === accountConfigurationFingerprint()),
    alive: true,
    lastSeenMs,
    ageSeconds: Math.round((now - lastSeenMs) / 1000),
    workerCount: aliveRecords.length,
    browserOk: aliveRecords.every((record) => record.browserOk),
    activeBrowserContexts: aliveRecords.reduce(
      (total, record) => total + record.activeBrowserContexts,
      0
    ),
    contextOwnership: aliveRecords.every(validContextOwnership)
      ? aliveRecords.reduce((total, record) => {
          for (const key of Object.keys(total) as Array<keyof typeof total>) total[key] += record.contextOwnership![key]
          return total
        }, { audit: 0, inspection: 0, probe: 0, closing: 0, unattributed: 0, overdue: 0 }) : null,
    configuredConcurrency: aliveRecords.reduce(
      (total, record) =>
        total +
        (Number.isFinite(record.configuredConcurrency)
          ? record.configuredConcurrency
          : 1),
      0
    ),
    workers: aliveRecords.map((record) => ({
      workerId: record.workerId,
      bootedAtMs: record.bootedAtMs ?? null,
      version: record.version ?? 'unknown',
      sha: record.sha ?? 'unknown',
      supportedScopes: Array.isArray(record.supportedScopes) ? record.supportedScopes.filter(scope => typeof scope === 'string') : [],
      lastBrowserConnectedAt: record.lastBrowserConnectedAt ?? null,
      lastSuccessfulBrowserProbeAt: record.lastSuccessfulBrowserProbeAt ?? null,
      browserResources: record.browserResources ?? null,
      queueState: record.queueState ?? 'idle',
    })),
  }
}

function heartbeatIsFresh(record: WorkerHeartbeatRecord, now: number) {
  const age = now - record.lastSeenMs
  return age >= 0 && age <= HEARTBEAT_TTL_SECONDS * 1000
}

function uptimeSweepIsFresh(record: WorkerHeartbeatRecord, now: number) {
  const age = now - Date.parse(record.lastUptimeSweepAt ?? '')
  return record.uptimeReady === true && age >= 0 && age <= 90_000
}

function validContextOwnership(record: WorkerHeartbeatRecord): boolean {
  const counts = record.contextOwnership
  if (!counts || !Object.values(counts).every(value => Number.isSafeInteger(value) && value >= 0)) return false
  const total = counts.audit + counts.inspection + counts.probe + counts.unattributed
  return total === record.activeBrowserContexts && counts.closing <= total && counts.overdue <= total
}
