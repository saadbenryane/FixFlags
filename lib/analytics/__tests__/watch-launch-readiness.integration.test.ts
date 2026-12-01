import { describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'
import { loadWatchLaunchReadiness } from '../watch-launch-readiness'

describe.skipIf(process.env.DEFAULT_MONITORING_DB_REQUIRED !== 'true')('Watch launch readiness database cohort', () => {
  it('uses production customer requests for both the observation window and linked assessments', async () => {
    const database = new URL(process.env.DATABASE_URL ?? '')
    expect(['localhost', '127.0.0.1']).toContain(database.hostname)
    expect(database.pathname).toMatch(/^\/fixflags_execution_test_[a-f0-9]+$/)

    const asOf = new Date('2026-11-30T12:00:00.000Z')
    const requestedAt = new Date('2026-11-29T12:00:00.000Z')
    const historical = new Date('2026-11-10T12:00:00.000Z')
    const url = 'https://watch-readiness.example.com/'
    const user = await prisma.user.create({ data: { name: 'Watch owner', email: 'watch-readiness@example.com' } })
    try {
      const project = await prisma.project.create({ data: { userId: user.id, name: 'Website', url, canonicalHost: new URL(url).hostname } })
      const audit = await prisma.audit.create({ data: { userId: user.id, projectId: project.id, url, status: 'COMPLETED',
        reportCompleteness: 'PARTIAL', completedAt: requestedAt, watchNotificationStatus: 'FAILED',
        watchNotificationAttempts: 2, watchNotificationAttemptCeiling: 3 } })
      await prisma.auditRunCost.create({ data: { auditId: audit.id, durationMs: 10, estimatedCostUsd: 0.3,
        browserCapacityMs: 0, browserCapacityComplete: true, pricingBasis: 'CONFIGURED_ESTIMATE' } })
      const outcomes = await Promise.all(['availability', 'contact'].map(slug => prisma.siteOutcome.create({
        data: { projectId: project.id, slug, name: slug, kind: 'AVAILABILITY' },
      })))
      const customer = await prisma.runRequest.create({ data: {
        projectId: project.id, auditId: audit.id, idempotencyKey: 'customer', source: 'WATCH', requestedAt,
        status: 'COMPLETED', completedAt: requestedAt,
        selections: { create: outcomes.map(outcome => ({ outcomeId: outcome.id })) },
      } })
      await prisma.outcomeAssessment.create({ data: { runRequestId: customer.id, outcomeId: outcomes[0]!.id,
        auditId: audit.id, state: 'CLEAR', summary: 'Observed availability', assessedAt: requestedAt, validUntil: asOf } })
      const failedRequest = { projectId: project.id, status: 'FAILED' as const, completedAt: requestedAt }
      await prisma.runRequest.createMany({ data: [
        { projectId: project.id, auditId: audit.id, idempotencyKey: 'second-receipt', source: 'WATCH', requestedAt,
          status: 'COMPLETED', completedAt: requestedAt },
        { ...failedRequest, idempotencyKey: 'owner-context', source: 'WATCH', requestedAt, context: { cadence: 'weekly' } },
        { ...failedRequest, idempotencyKey: 'operator-old', source: 'WATCH', requestedAt: historical, context: { adminOperationId: 'operator-proof' } },
        { ...failedRequest, idempotencyKey: 'operator-recent', source: 'WATCH', requestedAt, context: { adminOperationId: 'operator-proof' } },
        { ...failedRequest, idempotencyKey: 'staging-old', source: 'WATCH', requestedAt: historical, environment: 'staging' },
        { ...failedRequest, idempotencyKey: 'staging-recent', source: 'WATCH', requestedAt, environment: 'staging' },
        { ...failedRequest, idempotencyKey: 'manual', source: 'WEB', requestedAt },
      ] })

      const readiness = await loadWatchLaunchReadiness(asOf)

      expect(readiness.firstWatchRequestedAt).toBe(requestedAt.toISOString())
      expect(readiness.metrics).toMatchObject({ scheduledExecutions: 3, terminalCompletions: 2,
        analysisCoverage: { FULL: 0, PARTIAL: 1, UNKNOWN: 0 }, outcomeCoverage: { missingSelectedAssessments: 1 }, unchangedClearRuns: 0,
        costedExecutions: 1, recordedSpendUsd: 0.3, notificationAttempts: 1, durableNotificationRecords: 0 })
      expect(readiness.gates.noLostRuns.status).toBe('failed')
      expect(readiness.gates.notificationRecords.status).toBe('failed')
    } finally {
      await prisma.user.delete({ where: { id: user.id } })
    }
  })
})
