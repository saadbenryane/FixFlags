import { Prisma, PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/db'

/**
 * Bounded retention for operational run data, so the database stays well
 * inside its volume. It only touches finished (COMPLETED or FAILED) audits.
 *
 * 1. Pipeline events older than 30 days are deleted, except `protected_*`
 *    events, which fence form submissions and their cleanup, and each audit's
 *    latest `projection_changed`.
 * 2. High-volume progress events (`task_observation_committed`,
 *    `projection_changed`) older than 7 days are deleted. Nothing reads the
 *    first after a run settles. The latest `projection_changed` of each audit
 *    is kept for the results gate and progress cursors.
 * 3. Rendered desktop markup retained on completed browser tasks of audits
 *    settled more than 7 days ago is cleared and marked compacted. Only the
 *    running audit's Search task reads that markup.
 *
 * Tasks, verifier executions, Flags, users, accounts and billing rows are
 * never deleted. A plain VACUUM makes the freed space reusable. When the event
 * table is mostly free space and its live data is small, a short VACUUM FULL
 * with a 5 second lock timeout returns that space to the volume.
 */
export const RUN_DATA_RETENTION = {
  eventDays: 30,
  progressEventDays: 7,
  markupDays: 7,
  batchSize: 5000,
  markupBatchSize: 500,
  maxBatchesPerRule: 200,
  storageCapBytes: 5_000_000_000,
  markupVacuumEvery: 3000,
  rewriteMaxLiveBytes: 512 * 1024 * 1024,
  rewriteMinFreeBytes: 256 * 1024 * 1024,
} as const

export const PROGRESS_EVENTS = ['task_observation_committed', 'projection_changed'] as const

export type RetentionDatabase = Pick<typeof prisma, '$executeRaw' | '$executeRawUnsafe' | '$queryRaw'>

export type RunDataRetentionResult = {
  expiredEvents: number
  progressEvents: number
  compactedMarkup: number
  vacuumed: string[]
  eventsRewritten: 'rewritten' | 'not-needed' | 'skipped' | 'failed'
  complete: boolean
  databaseBytesBefore: number
  databaseBytesAfter: number
  storageCapBytes: number
  storageRatio: number
}

export type TableRewriter = (table: 'audit_pipeline_events') => Promise<void>

type Options = { rewrite?: TableRewriter | false; now?: Date; signal?: AbortSignal; database?: RetentionDatabase; batchSize?: number; markupBatchSize?: number; maxBatchesPerRule?: number; storageCapBytes?: number; vacuum?: boolean }

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000)

async function inBatches(run: () => Promise<number>, batchSize: number, maxBatches: number, signal?: AbortSignal) {
  let total = 0
  for (let batch = 0; batch < maxBatches; batch++) {
    if (signal?.aborted) return { total, complete: false }
    const removed = await run()
    total += removed
    if (removed < batchSize) return { total, complete: true }
  }
  return { total, complete: false }
}

export async function databaseSizeBytes(database: RetentionDatabase = prisma) {
  const [row] = await database.$queryRaw<Array<{ bytes: bigint | number }>>`SELECT pg_database_size(current_database()) AS bytes`
  return Number(row?.bytes ?? 0)
}

export function storageCapBytes(env: NodeJS.ProcessEnv = process.env) {
  const configured = Number(env.DATABASE_STORAGE_CAP_BYTES)
  return Number.isFinite(configured) && configured > 0 ? configured : RUN_DATA_RETENTION.storageCapBytes
}

export async function runDataRetention(options: Options = {}): Promise<RunDataRetentionResult> {
  const database = options.database ?? prisma, now = options.now ?? new Date(), signal = options.signal
  const batchSize = options.batchSize ?? RUN_DATA_RETENTION.batchSize
  const markupBatchSize = options.markupBatchSize ?? RUN_DATA_RETENTION.markupBatchSize
  const maxBatches = options.maxBatchesPerRule ?? RUN_DATA_RETENTION.maxBatchesPerRule
  const cap = options.storageCapBytes ?? storageCapBytes()
  const databaseBytesBefore = await databaseSizeBytes(database)

  const eventCutoff = daysBefore(now, RUN_DATA_RETENTION.eventDays)
  const progressCutoff = daysBefore(now, RUN_DATA_RETENTION.progressEventDays)
  const markupCutoff = daysBefore(now, RUN_DATA_RETENTION.markupDays)
  // Each rule works one finished audit at a time so every statement stays on
  // the auditId indexes instead of scanning the whole event or task table.
  const audits = await database.$queryRaw<Array<{ id: string; settledBefore: boolean; createdBeforeEvents: boolean }>>`
    SELECT id, COALESCE("finalizedAt", "completedAt", "updatedAt") < ${markupCutoff} AS "settledBefore",
      "createdAt" < ${eventCutoff} AS "createdBeforeEvents"
    FROM audits WHERE status IN ('COMPLETED', 'FAILED') AND "createdAt" < ${progressCutoff}
    ORDER BY "createdAt" ASC`
  let expired = 0, progress = 0, markup = 0, markupSinceVacuum = 0, complete = true
  const vacuumed: string[] = []
  for (const audit of audits) {
    if (signal?.aborted) { complete = false; break }
    if (audit.createdBeforeEvents) {
      const result = await inBatches(() => database.$executeRaw`
        DELETE FROM audit_pipeline_events WHERE id IN (
          SELECT e.id FROM audit_pipeline_events e JOIN audits a ON a.id = e."auditId"
          WHERE e."auditId" = ${audit.id} AND a.status IN ('COMPLETED', 'FAILED')
            AND e."occurredAt" < ${eventCutoff} AND e.event NOT LIKE 'protected\\_%'
            AND NOT (e.event = 'projection_changed' AND e.sequence = (
              SELECT max(l.sequence) FROM audit_pipeline_events l
              WHERE l."auditId" = ${audit.id} AND l.event = 'projection_changed'))
          LIMIT ${batchSize})`, batchSize, maxBatches, signal)
      expired += result.total; complete &&= result.complete
    }
    const recent = await inBatches(() => database.$executeRaw`
      DELETE FROM audit_pipeline_events WHERE id IN (
        SELECT e.id FROM audit_pipeline_events e JOIN audits a ON a.id = e."auditId"
        WHERE e."auditId" = ${audit.id} AND a.status IN ('COMPLETED', 'FAILED')
          AND e."occurredAt" < ${progressCutoff} AND e.event IN (${Prisma.join([...PROGRESS_EVENTS])})
          AND NOT (e.event = 'projection_changed' AND e.sequence = (
            SELECT max(l.sequence) FROM audit_pipeline_events l
            WHERE l."auditId" = ${audit.id} AND l.event = 'projection_changed'))
        LIMIT ${batchSize})`, batchSize, maxBatches, signal)
    progress += recent.total; complete &&= recent.complete
    if (audit.settledBefore) {
      const result = await inBatches(() => database.$executeRaw`
        UPDATE audit_execution_tasks SET "workResult" = jsonb_set(
          jsonb_set("workResult", '{data,snapshot,desktopHtml}', 'null'::jsonb, false),
          '{data,snapshot,desktopHtmlCompacted}', 'true'::jsonb, true)
        WHERE id IN (
          SELECT t.id FROM audit_execution_tasks t JOIN audits a ON a.id = t."auditId"
          WHERE t."auditId" = ${audit.id} AND t."workKind" = 'browser' AND t."workState" = 'COMPLETED'
            AND jsonb_typeof(t."workResult"#>'{data,snapshot,desktopHtml}') = 'string'
            AND a.status IN ('COMPLETED', 'FAILED')
          LIMIT ${markupBatchSize})`, markupBatchSize, maxBatches, signal)
      markup += result.total; markupSinceVacuum += result.total; complete &&= result.complete
      // Compaction writes new row versions. Vacuum periodically so later
      // batches reuse that space instead of growing a nearly full volume.
      if (options.vacuum !== false && markupSinceVacuum >= RUN_DATA_RETENTION.markupVacuumEvery) {
        await database.$executeRawUnsafe('VACUUM audit_execution_tasks'); markupSinceVacuum = 0
      }
    }
  }

  if (options.vacuum !== false && !signal?.aborted) {
    // VACUUM cannot run inside a transaction and accepts no bind parameters.
    if (expired + progress > 0) { await database.$executeRawUnsafe('VACUUM (ANALYZE) audit_pipeline_events'); vacuumed.push('audit_pipeline_events') }
    if (markup > 0) { await database.$executeRawUnsafe('VACUUM (ANALYZE) audit_execution_tasks'); vacuumed.push('audit_execution_tasks') }
  }
  let eventsRewritten: RunDataRetentionResult['eventsRewritten'] = 'not-needed'
  if (options.rewrite !== false && options.vacuum !== false && !signal?.aborted) {
    const [usage] = await database.$queryRaw<Array<{ total: bigint | number; live: bigint | number | null }>>`
      SELECT pg_total_relation_size('audit_pipeline_events') AS total,
        (SELECT sum(pg_column_size(e.*)) FROM audit_pipeline_events e) AS live`
    const total = Number(usage?.total ?? 0), live = Number(usage?.live ?? 0)
    if (live <= RUN_DATA_RETENTION.rewriteMaxLiveBytes && total - 2 * live >= RUN_DATA_RETENTION.rewriteMinFreeBytes) {
      try { await (options.rewrite ?? rewriteTable)('audit_pipeline_events'); eventsRewritten = 'rewritten' }
      catch (error) { eventsRewritten = /lock timeout|canceling statement due to lock/i.test(String(error)) ? 'skipped' : 'failed' }
    }
  }
  const databaseBytesAfter = await databaseSizeBytes(database)
  return { expiredEvents: expired, progressEvents: progress, compactedMarkup: markup, vacuumed, eventsRewritten, complete,
    databaseBytesBefore, databaseBytesAfter, storageCapBytes: cap, storageRatio: cap > 0 ? databaseBytesAfter / cap : 0 }
}

/** VACUUM FULL on one dedicated connection so its lock and statement timeouts
 * apply to the rewrite. A busy table is skipped rather than queued behind. */
export async function rewriteTable(table: 'audit_pipeline_events', url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is required')
  const single = new URL(url); single.searchParams.set('connection_limit', '1')
  const client = new PrismaClient({ datasources: { db: { url: single.toString() } }, log: ['error'] })
  try {
    await client.$executeRawUnsafe("SET lock_timeout = '5s'")
    await client.$executeRawUnsafe("SET statement_timeout = '300s'")
    await client.$executeRawUnsafe(`VACUUM (FULL, ANALYZE) ${table}`)
  } finally { await client.$disconnect() }
}

/** 70% starts an investigation and 85% is urgent, as in the storage runbook. */
export function storagePressure(ratio: number): 'ok' | 'warning' | 'urgent' {
  return ratio >= 0.85 ? 'urgent' : ratio >= 0.7 ? 'warning' : 'ok'
}
