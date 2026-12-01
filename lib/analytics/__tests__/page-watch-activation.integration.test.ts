import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'
import { DEFAULT_AVAILABILITY_EVALUATOR } from '@/lib/sites/domain/outcome-evaluation'
import { loadPageWatchActivation } from '../page-watch-activation'

describe.skipIf(process.env.DEFAULT_MONITORING_DB_REQUIRED !== 'true')('first scheduled page results', () => {
  it('retains missing proof and counts a shared physical execution once', async () => {
    const database = new URL(process.env.DATABASE_URL ?? '')
    expect(['localhost', '127.0.0.1']).toContain(database.hostname)
    expect(database.pathname).toMatch(/^\/fixflags_execution_test_[a-f0-9]+$/)
    const user = await prisma.user.create({ data: { email: `page-watch-${randomUUID()}@example.test` } })
    const url = 'https://example.com/'
    const date = (hour: number) => new Date(Date.UTC(2026, 11, 1, hour))
    const bindingKey = 'page-availability-v1'
    try {
      const project = await prisma.project.create({ data: { userId: user.id, name: 'Watch fixture', url, canonicalHost: 'example.com' } })
      const [clear, flag, missing, waiting, legacy] = await Promise.all(['clear', 'flag', 'missing', 'waiting', 'legacy'].map(slug =>
        prisma.siteOutcome.create({ data: { projectId: project.id, name: slug, slug, kind: 'AVAILABILITY' } })))
      await prisma.siteLifecycleEvent.createMany({ data: [clear, flag, missing, waiting].map(outcome => ({
        name: 'page_watch_saved', idempotencyKey: `page_watch_saved:${outcome.id}`, userId: user.id, projectId: project.id,
        properties: { outcomeId: outcome.id, bindingKey, bindingVersion: 1 }, createdAt: date(0),
      })) })
      const makeAudit = (hour: number) => prisma.audit.create({ data: {
        projectId: project.id, userId: user.id, url, status: 'COMPLETED', startedAt: date(hour), completedAt: date(hour + 2),
      } })
      const [manualAudit, sharedAudit, retryAudit, unpricedAudit] = await Promise.all([makeAudit(1), makeAudit(3), makeAudit(6), makeAudit(7)])
      await prisma.auditRunCost.createMany({ data: [
        { auditId: sharedAudit.id, durationMs: 100, browserCapacityComplete: true, browserCapacityMs: 100, estimatedCostUsd: 0.4, pricingBasis: 'CONFIGURED_ESTIMATE' },
        { auditId: unpricedAudit.id, durationMs: 100, browserCapacityComplete: false, estimatedCostUsd: 0.9, pricingBasis: 'CONFIGURED_ESTIMATE' },
      ] })

      async function run(auditId: string, hour: number, outcomes: Array<{ id: string }>, options: {
        receipt?: boolean; source?: 'WEB' | 'WATCH'; operator?: boolean; staging?: boolean
      } = {}) {
        const receipt = options.receipt !== false
        const request = await prisma.runRequest.create({ data: {
          projectId: project.id, requestedByUserId: user.id, auditId, idempotencyKey: randomUUID(),
          source: options.source ?? 'WATCH', status: 'COMPLETED', requestedAt: date(hour), completedAt: date(hour + 2),
          environment: options.staging ? 'staging' : 'production',
          context: { ...(receipt ? { scheduled: { version: 1 } } : {}), ...(options.operator ? { adminOperationId: 'fixture' } : {}) },
          executionSpec: { outcomes: outcomes.map(({ id }) => ({ id, bindings: [
            { key: bindingKey, version: 1, required: true, mechanism: 'HTTP_AVAILABILITY' },
          ] })) }, selections: { create: outcomes.map(outcome => ({ outcomeId: outcome.id })) },
        } })
        if (receipt) await prisma.runRequestKey.create({ data: {
          projectId: project.id, source: 'WATCH', idempotencyKey: randomUUID(), runRequestId: request.id,
          requestedByUserId: user.id, createdAt: date(hour + 1),
        } })
        return request.id
      }

      async function observe(requestId: string, auditId: string, hour: number, outcomeId: string, state: 'CLEAR' | 'FLAG', version = 1) {
        await prisma.outcomeAssessment.create({ data: { runRequestId: requestId, auditId, outcomeId, state,
          summary: 'Controlled receipt', assessedAt: date(hour), validUntil: date(20),
          coverage: { environment: 'production', requiredBindings: [bindingKey], observedBindings: [bindingKey],
            bindings: [{ key: bindingKey, version, mechanism: 'HTTP_AVAILABILITY', evaluator: DEFAULT_AVAILABILITY_EVALUATOR,
              result: state === 'CLEAR' ? 'SUCCEEDED' : 'FAILED' }] },
        } })
      }

      const manual = await run(manualAudit.id, 1, [waiting, clear], { source: 'WEB', receipt: false })
      await observe(manual, manualAudit.id, 2, clear.id, 'FLAG')
      await observe(manual, manualAudit.id, 2, waiting.id, 'CLEAR')
      await run(manualAudit.id, 1, [waiting], { operator: true })
      await run(manualAudit.id, 1, [waiting], { staging: true })
      const shared = await run(sharedAudit.id, 3, [clear, flag, legacy], { source: 'WEB' })
      await observe(shared, sharedAudit.id, 4, clear.id, 'CLEAR')
      await observe(shared, sharedAudit.id, 4, flag.id, 'CLEAR', 2)
      const retry = await run(retryAudit.id, 6, [flag])
      await observe(retry, retryAudit.id, 7, flag.id, 'FLAG')
      await run(unpricedAudit.id, 7, [missing])

      expect(await loadPageWatchActivation(date(0), date(10))).toEqual({
        awaitingSchedule: 1, awaitingResult: 0, settledWithoutProof: 1, firstClear: 1, firstFlag: 1, medianSecondsToResult: 5 * 3600,
        terminalExecutions: 2, measuredExecutions: 1, medianBrowserMs: 100, pricedExecutions: 1, configuredCostUsd: 0.4,
      })
      expect(await loadPageWatchActivation(date(9), date(10))).toMatchObject({
        awaitingSchedule: 0, awaitingResult: 0, terminalExecutions: 0, configuredCostUsd: null, medianSecondsToResult: null,
      })
    } finally {
      await prisma.user.delete({ where: { id: user.id } })
    }
  })
})
