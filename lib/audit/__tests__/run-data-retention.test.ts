import { Prisma } from '@prisma/client'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/db', () => ({ prisma: {} }))
import { runDataRetention, storageCapBytes, storagePressure, type RetentionDatabase } from '../run-data-retention'

type Call = { sql: string; values: unknown[] }
type Rule = 'expired' | 'progress' | 'markup'
const sqlOf = (strings: TemplateStringsArray, values: unknown[]): Call => {
  const query = Prisma.sql(strings, ...values)
  return { sql: query.sql, values: query.values }
}
const ruleOf = (sql: string): Rule => sql.includes('UPDATE audit_execution_tasks') ? 'markup' : sql.includes('e.event IN') ? 'progress' : 'expired'

function fakeDatabase(audits: Array<{ id: string; settledBefore: boolean; createdBeforeEvents: boolean }>,
  counts: Partial<Record<Rule, number[]>>, size = [4_000_000_000, 3_900_000_000], usage = { total: 100, live: 90 }) {
  const calls: Call[] = [], unsafe: string[] = [], reads: Call[] = []
  const queue: Record<Rule, number[]> = { expired: [...counts.expired ?? []], progress: [...counts.progress ?? []], markup: [...counts.markup ?? []] }
  const sizes = [...size]
  const database = {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const call = sqlOf(strings, values); calls.push(call)
      return queue[ruleOf(call.sql)].shift() ?? 0
    }),
    $executeRawUnsafe: vi.fn(async (sql: string) => { unsafe.push(sql); return 0 }),
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const call = sqlOf(strings, values); reads.push(call)
      if (call.sql.includes('pg_total_relation_size')) return [{ total: BigInt(usage.total), live: BigInt(usage.live) }]
      return call.sql.includes('pg_database_size') ? [{ bytes: BigInt(sizes.shift() ?? 0) }] : audits
    }),
  } as unknown as RetentionDatabase
  return { database, calls, unsafe, reads }
}

const old = { id: 'audit-old', settledBefore: true, createdBeforeEvents: true }
const week = { id: 'audit-week', settledBefore: true, createdBeforeEvents: false }

describe('run data retention', () => {
  const now = new Date('2026-11-29T12:00:00Z')

  it('deletes each audit in bounded batches until a short batch, then vacuums the touched tables', async () => {
    const { database, calls, unsafe } = fakeDatabase([old], { expired: [10, 10, 3], progress: [4], markup: [2] })
    const result = await runDataRetention({ database, now, batchSize: 10, markupBatchSize: 10, rewrite: false })
    expect(result).toMatchObject({ expiredEvents: 23, progressEvents: 4, compactedMarkup: 2, complete: true,
      databaseBytesBefore: 4_000_000_000, databaseBytesAfter: 3_900_000_000, storageRatio: 0.78 })
    expect(calls).toHaveLength(5)
    expect(unsafe).toEqual(['VACUUM (ANALYZE) audit_pipeline_events', 'VACUUM (ANALYZE) audit_execution_tasks'])
  })

  it('selects only finished audits and keeps protected events and the latest projection', async () => {
    const { database, calls, reads } = fakeDatabase([old], {})
    await runDataRetention({ database, now })
    expect(reads[1].sql).toContain("status IN ('COMPLETED', 'FAILED')")
    expect(reads[1].values).toEqual(expect.arrayContaining([new Date('2026-11-22T12:00:00Z'), new Date('2026-10-30T12:00:00Z')]))
    const [expired, progress, markup] = calls
    for (const call of [expired, progress, markup]) {
      expect(call.sql).toContain("a.status IN ('COMPLETED', 'FAILED')")
      expect(call.values).toContain('audit-old')
    }
    expect(expired.sql).toContain("e.event NOT LIKE 'protected\\_%'")
    expect(expired.sql).toContain('max(l.sequence)')
    expect(expired.values).toContainEqual(new Date('2026-10-30T12:00:00Z'))
    expect(progress.sql).toContain('max(l.sequence)')
    expect(progress.values).toEqual(expect.arrayContaining([new Date('2026-11-22T12:00:00Z'), 'task_observation_committed', 'projection_changed']))
    expect(markup.sql).toContain(`t."workKind" = 'browser' AND t."workState" = 'COMPLETED'`)
    expect(markup.sql).toContain('desktopHtmlCompacted')
    expect(calls.some(call => /DELETE FROM (audit_execution_tasks|audit_verifier_executions|users|flags|audits)/.test(call.sql))).toBe(false)
  })

  it('applies only the 7 day rules to audits younger than 30 days', async () => {
    const { database, calls } = fakeDatabase([week, { ...week, id: 'audit-unsettled', settledBefore: false }], {})
    await runDataRetention({ database, now })
    expect(calls.map(call => ruleOf(call.sql))).toEqual(['progress', 'markup', 'progress'])
  })

  it('skips vacuum when nothing changed and stops between batches when aborted', async () => {
    const idle = fakeDatabase([old], {})
    expect((await runDataRetention({ database: idle.database, now })).vacuumed).toEqual([])
    expect(idle.unsafe).toEqual([])
    const controller = new AbortController()
    const busy = fakeDatabase([old, week], { expired: [10, 10, 10] })
    ;(busy.database.$executeRaw as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => { controller.abort(); return 10 })
    const result = await runDataRetention({ database: busy.database, now, batchSize: 10, signal: controller.signal })
    expect(result).toMatchObject({ expiredEvents: 10, complete: false, vacuumed: [] })
  })

  it('stops a rule after its batch ceiling and reports incomplete', async () => {
    const { database } = fakeDatabase([old], { expired: [10, 10, 10] })
    const result = await runDataRetention({ database, now, batchSize: 10, maxBatchesPerRule: 2 })
    expect(result).toMatchObject({ expiredEvents: 20, complete: false })
  })

  it('rewrites the event table only when it is mostly free space and small', async () => {
    const MB = 1024 * 1024
    const rewrite = vi.fn(async () => {})
    const free = fakeDatabase([old], { expired: [5] }, undefined, { total: 900 * MB, live: 80 * MB })
    expect((await runDataRetention({ database: free.database, now, rewrite })).eventsRewritten).toBe('rewritten')
    expect(rewrite).toHaveBeenCalledWith('audit_pipeline_events')
    const busy = fakeDatabase([old], {}, undefined, { total: 2000 * MB, live: 1500 * MB })
    rewrite.mockClear()
    expect((await runDataRetention({ database: busy.database, now, rewrite })).eventsRewritten).toBe('not-needed')
    expect(rewrite).not.toHaveBeenCalled()
    const locked = fakeDatabase([old], {}, undefined, { total: 900 * MB, live: 80 * MB })
    const timeout = vi.fn(async () => { throw new Error('canceling statement due to lock timeout') })
    expect((await runDataRetention({ database: locked.database, now, rewrite: timeout })).eventsRewritten).toBe('skipped')
  })

  it('vacuums tasks between markup batches so compaction reuses space', async () => {
    const audits = Array.from({ length: 4 }, (_, index) => ({ ...week, id: 'audit-' + index }))
    const { database, unsafe } = fakeDatabase(audits, { markup: [400, 1000, 0, 1000, 0, 1000, 0, 1000, 0] })
    await runDataRetention({ database, now, markupBatchSize: 1000, rewrite: false })
    expect(unsafe.filter(sql => sql === 'VACUUM audit_execution_tasks')).toHaveLength(1)
  })

  it('classifies storage pressure and reads the configured cap', () => {
    expect(storagePressure(0.5)).toBe('ok')
    expect(storagePressure(0.7)).toBe('warning')
    expect(storagePressure(0.85)).toBe('urgent')
    expect(storageCapBytes({ DATABASE_STORAGE_CAP_BYTES: '1000' } as NodeJS.ProcessEnv)).toBe(1000)
    expect(storageCapBytes({} as NodeJS.ProcessEnv)).toBe(5_000_000_000)
  })
})
