import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'

const database = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip
const run = promisify(execFile)

database('run data retention in PostgreSQL', () => {
  it('expires progress and scratch markup while preserving prior observations and proof', async () => {
    const target = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(target.pathname))
      throw new Error('Use the disposable execution verifier')

    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)
    const [old, recent, active] = await prisma.$transaction([
      prisma.audit.create({ data: { url: 'https://old.example.test/', status: 'COMPLETED',
        createdAt: daysAgo(45), completedAt: daysAgo(44) }, select: { id: true } }),
      prisma.audit.create({ data: { url: 'https://recent.example.test/', status: 'FAILED',
        createdAt: daysAgo(12), completedAt: daysAgo(11) }, select: { id: true } }),
      prisma.audit.create({ data: { url: 'https://active.example.test/', status: 'CHECKING',
        createdAt: daysAgo(40) }, select: { id: true } }),
    ])
    const terminalAudits = [old, recent]
    const currentResult = { version: 1, kind: 'check', data: { flags: [], receipt: { assertion: 'recovery' } } }
    const privateCapture = { desktopHtml: '<main>Transient tree</main>', desktopUrl: 'private-capture-id', desktopHtmlTruncated: false }
    const oldObservation = { version: 1, generation: 1, kind: 'check', observations: { receipt: { assertion: 'failure' } } }
    const event = (auditId: string, suffix: string, occurredAt: Date, event: string, status: string) => ({
      id: auditId + '-' + suffix, auditId, executionId: auditId + '-check', traceId: auditId, attempt: 1,
      stage: 'checking', occurredAt, event, status,
    })

    try {
      await prisma.auditExecutionTask.createMany({ data: [
        { id: old.id + '-check', auditId: old.id, targetKey: 'task:check', source: 'EXECUTION', status: 'COMPLETED',
          workKind: 'check', workState: 'COMPLETED', workGeneration: 2, workResult: currentResult },
        ...[old, active].map(audit => ({
          id: audit.id + '-browser', auditId: audit.id, targetKey: 'task:browser', source: 'EXECUTION' as const,
          status: 'COMPLETED' as const, workKind: 'browser', workState: 'COMPLETED' as const,
          workResult: { version: 1, kind: 'browser', data: { snapshot: privateCapture } },
        })),
      ] })
      const receipt = await prisma.auditVerificationReceipt.create({
        data: { auditId: old.id, taskId: old.id + '-check', targetKey: 'assertion:fixture', source: 'DETERMINISTIC',
          status: 'COMPLETED', evidenceReference: { id: 'private-verification' }, detail: currentResult.data },
      })
      for (const audit of terminalAudits) {
        const occurredAt = audit === old ? daysAgo(44) : daysAgo(11)
        // Create projections in order because the most recent cursor is defined by sequence.
        await prisma.auditPipelineEvent.create({ data: event(audit.id, 'projection-before', occurredAt, 'projection_changed', 'completed') })
        await prisma.auditPipelineEvent.create({ data: event(audit.id, 'projection-latest', occurredAt, 'projection_changed', 'completed') })
        await prisma.auditPipelineEvent.createMany({ data: [
          { ...event(audit.id, 'observation', occurredAt, 'task_observation_committed', 'partial'), detail: oldObservation },
          { ...event(audit.id, 'progress', occurredAt, 'task_observation_committed', 'completed'), detail: { evidenceReference: audit.id + '-check' } },
          event(audit.id, 'protected', occurredAt, 'protected_submission', 'completed'),
          event(audit.id, 'diagnostic', occurredAt, 'execution_started', 'completed'),
        ] })
      }
      await prisma.auditPipelineEvent.create({ data: event(active.id, 'progress', daysAgo(38), 'task_observation_committed', 'completed') })

      const sweep = async () => JSON.parse((await run(process.execPath, ['--import', 'tsx', 'scripts/run-data-retention.ts'], { timeout: 15_000 })).stdout)
      expect(await sweep()).toMatchObject({ expiredEvents: 3, progressEvents: 2, compactedMarkup: 1, complete: true,
        vacuumed: ['audit_pipeline_events', 'audit_execution_tasks'], databasePressure: 'ok' })
      const events = await prisma.auditPipelineEvent.findMany({ where: { auditId: { in: [old.id, recent.id, active.id] } }, select: { id: true, detail: true } })
      expect(events.map(row => row.id).sort()).toEqual([
        ...terminalAudits.flatMap(audit => ['projection-latest', 'observation', 'protected'].map(suffix => audit.id + '-' + suffix)),
        recent.id + '-diagnostic', active.id + '-progress',
      ].sort())
      expect(events.filter(row => row.id.endsWith('-observation')).map(row => row.detail)).toEqual([oldObservation, oldObservation])
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: old.id + '-check' } })).toMatchObject({ workResult: currentResult })
      expect(await prisma.auditVerificationReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).toEqual(receipt)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: old.id + '-browser' } }))
        .toMatchObject({ workResult: { data: { snapshot: { ...privateCapture, desktopHtml: null, desktopHtmlCompacted: true } } } })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: active.id + '-browser' } }))
        .toMatchObject({ workResult: { data: { snapshot: privateCapture } } })
      expect(await sweep()).toMatchObject({ expiredEvents: 0, progressEvents: 0, compactedMarkup: 0, complete: true, vacuumed: [] })
    } finally {
      await prisma.audit.deleteMany({ where: { id: { in: [old.id, recent.id, active.id] } } })
    }
  }, 35_000)
})
