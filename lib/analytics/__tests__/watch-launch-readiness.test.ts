import { describe, expect, it } from 'vitest'
import {
  calculateWatchLaunchReadiness,
  type WatchRunEvidence,
} from '../watch-launch-readiness'

const AS_OF = new Date('2026-10-05T12:00:00.000Z')

function assessment(index: number, state: string, outcomeId = 'primary') {
  return { auditId: `audit-${index}`, outcomeId, state }
}

function run(index: number, overrides: Partial<WatchRunEvidence> = {}): WatchRunEvidence {
  const requestedAt = new Date(AS_OF.getTime() - (index + 1) * 2 * 60 * 60 * 1000)
  return {
    id: `run-${index}`,
    projectId: `project-${index % 4}`,
    requestedAt,
    completedAt: new Date(requestedAt.getTime() + 5 * 60 * 1000),
    status: 'COMPLETED',
    leaseUntil: null,
    errorCode: null,
    selections: [{ outcomeId: 'primary' }],
    assessments: [assessment(index, 'CLEAR')],
    audit: {
      id: `audit-${index}`,
      status: 'COMPLETED',
      reportCompleteness: 'FULL',
      failureCode: null,
      watchRegressionCount: 0,
      watchRecoveryCount: 0,
      watchNotificationStatus: 'NOT_APPLICABLE',
      watchNotificationAttempts: 0,
      watchNotificationAttemptCeiling: 5,
      watchNotificationLeaseUntil: null,
      estimatedCostUsd: 0.3,
      flags: [],
    },
    ...overrides,
  }
}

function customerFlag(id: string, improvementId: string | null) {
  return {
    id,
    fingerprint: 'checkout-dead-link',
    status: 'OPEN',
    severity: 'CRITICAL',
    confidence: 0.98,
    impactTag: 'REVENUE',
    checkId: 'checkout-failed',
    improvementId,
  }
}

describe('Watch launch readiness', () => {
  it('reports late and missing schedule evidence separately from complete comparable checks', () => {
    const context = (lag: number) => ({ scheduled: { version: 1, targetHash: 'a'.repeat(64), interval: 'weekly',
      everyMinutes: null, scheduledAt: 100, attemptedAt: 100 + lag, nextRunAt: 1_000_000, failures: 0 } })
    const report = calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: null, runs: [
      run(1, { context: context(300000) }), run(2, { context: context(300001), assessments: [] }),
      run(3, { audit: { ...run(3).audit!, reportCompleteness: 'PARTIAL' } }),
    ] })
    expect(report.metrics.qualifyingSchedules).toBe(0)
    expect(report.metrics.scheduleQuality).toMatchObject({ onTime: 1, late: 1, missingTiming: 1,
      onTimePercent: 33.33, fullComparable: 1, comparablePercent: 33.33 })
  })

  it('passes only after the full sample and exercised reliability paths are evidenced', () => {
    const runs = Array.from({ length: 100 }, (_, index) => run(index))
    runs[0] = run(0, {
      projectId: 'project-repeat',
      assessments: [assessment(0, 'FLAG')],
      audit: {
        ...run(0).audit!,
        watchRegressionCount: 1,
        watchNotificationStatus: 'SENT',
        watchNotificationAttempts: 1,
        flags: [customerFlag('flag-1', 'improvement-1')],
      },
    })
    runs[1] = run(1, {
      projectId: 'project-repeat',
      assessments: [assessment(1, 'FLAG')],
      audit: {
        ...run(1).audit!,
        watchRegressionCount: 1,
        watchNotificationStatus: 'SENT',
        watchNotificationAttempts: 1,
        flags: [customerFlag('flag-2', 'improvement-1')],
      },
    })

    for (const item of runs) {
      const time = item.requestedAt.getTime()
      item.context = { scheduled: { version: 1, targetHash: 'a'.repeat(64), interval: 'weekly', everyMinutes: null,
        scheduledAt: time, attemptedAt: time, nextRunAt: time + 604800000, failures: 0 } }
    }
    const readiness = calculateWatchLaunchReadiness({
      asOf: AS_OF,
      firstWatchRequestedAt: new Date('2026-09-20T11:59:59.000Z'),
      runs,
    })

    expect(readiness.status).toBe('passed')
    const replay = calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: new Date('2026-09-20'),
      runs: [...runs.slice(0, 99), { ...runs[0], id: 'retry', audit: run(102).audit },
        { ...runs[99], audit: runs[1].audit }, { ...runs[99], audit: null }, run(100), run(101, { requestedAt: AS_OF })] })
    expect(replay.metrics.qualifyingSchedules).toBe(99)
    expect(replay.gates.sample.status).toBe('collecting')
    expect(readiness.metrics).toMatchObject({
      scheduledExecutions: 100,
      terminalCompletionRate: 100,
      lostScheduledRuns: 0,
      notificationAttempts: 2,
      durableNotificationRecords: 2,
      unchangedClearRuns: 98,
      repeatedFailureGroups: 1,
      duplicateActiveFlagGroups: 0,
      costedExecutions: 100,
      missingCostExecutions: 0,
      projectedDailyCareCostUsd: 9,
    })
    expect(Object.values(readiness.gates).every((gate) => gate.status === 'passed')).toBe(true)
  })

  it('includes failed execution spend and reports the expensive tail separately from the success estimate', () => {
    const ordinary = run(0)
    const failed = run(1, { status: 'FAILED', errorCode: 'SITE_UNREACHABLE', audit: { ...run(1).audit!, status: 'FAILED', estimatedCostUsd: 8 } })
    const missing = run(2, { status: 'FAILED', audit: null })
    const readiness = calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: null, runs: [ordinary, failed, missing] })
    expect(readiness.metrics.recordedSpendUsd).toBe(8.3)
    expect(readiness.metrics.p95RecordedCostUsd).toBe(8)
    expect(readiness.metrics.maximumRecordedCostUsd).toBe(8)
    expect(readiness.metrics.spendByStatus).toContainEqual({ status: 'FAILED', executions: 1, recordedSpendUsd: 8, missingCostExecutions: 0 })
    expect(readiness.metrics.settledRequestsWithoutExecution).toBe(1)
    expect(readiness.metrics.medianWatchCostUsd).toBe(0.3)
  })

  it('distinguishes finished work from conclusive assessments in the settled cohort', () => {
    const runs = [
      run(0, { selections: [], assessments: [assessment(0, 'CLEAR'), assessment(0, 'FLAG', 'secondary')] }),
      run(1, { selections: [], assessments: [assessment(1, 'FLAG'), assessment(1, 'COULD_NOT_VERIFY', 'secondary')] }),
      run(2, { assessments: [assessment(2, 'COULD_NOT_VERIFY')] }),
      run(3, { selections: [], assessments: [] }),
      run(4, { status: 'FAILED' }),
      run(5, { completedAt: null }),
      run(6, { audit: null }),
      run(7, { requestedAt: new Date(AS_OF.getTime() - 60_000) }),
    ]

    const { metrics } = calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: null, runs })
    expect(metrics.terminalCompletions).toBe(4)
    expect(metrics.outcomeCoverage).toEqual({
      allRecordedConclusive: 1, mixed: 1, inconclusiveOnly: 1, noAssessments: 1, missingSelectedAssessments: 0,
    })
  })

  it('counts recorded analysis coverage once per completed execution', () => {
    const partial = { ...run(0).audit!, reportCompleteness: 'PARTIAL' as const }
    const runs = [
      run(0, { audit: partial }),
      run(1, { audit: partial }),
      run(2, { audit: { ...run(2).audit!, reportCompleteness: 'UNKNOWN' } }),
      run(3),
      run(4, { audit: { ...run(4).audit!, status: 'FAILED' } }),
    ]
    const { metrics } = calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: null, runs })
    expect(metrics.terminalCompletions).toBe(4)
    expect(metrics.analysisCoverage).toEqual({ FULL: 1, PARTIAL: 1, UNKNOWN: 1 })
  })

  it('counts shared execution cost, Flags and alert records once while retaining each request', () => {
    const shared = { ...run(0).audit!, reportCompleteness: 'PARTIAL' as const,
      watchNotificationStatus: 'SENT' as const, watchNotificationAttempts: 2, watchRegressionCount: 1,
      flags: [customerFlag('one-flag', 'one-incidence')] }
    const first = run(0, { audit: shared, assessments: [assessment(0, 'FLAG')] })
    const attached = run(1, { projectId: first.projectId, audit: shared, assessments: [assessment(0, 'FLAG')] })
    const readiness = calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: null, runs: [first, attached] })
    expect(readiness.metrics).toMatchObject({
      scheduledExecutions: 2, terminalCompletions: 2, analysisCoverage: { FULL: 0, PARTIAL: 1, UNKNOWN: 0 },
      outcomeCoverage: { allRecordedConclusive: 2 }, notificationAttempts: 1, durableNotificationRecords: 1,
      sentNotifications: 1, recordedSpendUsd: 0.3, costedExecutions: 1, duplicateActiveFlagGroups: 0,
      spendByStatus: [{ status: 'COMPLETED', executions: 1, recordedSpendUsd: 0.3, missingCostExecutions: 0 }],
    })
  })

  it('requires a failed alert to exhaust its saved retry limit before it counts as terminal', () => {
    const audit = { ...run(0).audit!, watchRegressionCount: 1, watchNotificationStatus: 'FAILED' as const,
      watchNotificationAttemptCeiling: 3, watchNotificationAttempts: 2 }
    const evaluate = (attempts: number) => calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: null,
      runs: [run(0, { audit: { ...audit, watchNotificationAttempts: attempts } })] })
    expect(evaluate(2).gates.notificationRecords.status).toBe('failed')
    expect(evaluate(2).metrics.durableNotificationRecords).toBe(0)
    expect(evaluate(3).gates.notificationRecords.status).toBe('passed')
    expect(evaluate(3).gates.providerAcceptance.status).toBe('failed')
    expect(evaluate(3).metrics).toMatchObject({ durableNotificationRecords: 1, sentNotifications: 0 })
  })

  it('requires a receipt from the linked execution for each selected Outcome', () => {
    const selections = [{ outcomeId: 'primary' }, { outcomeId: 'secondary' }]
    const runs = [
      run(0, { selections, assessments: [assessment(0, 'CLEAR')] }),
      run(1, { selections, assessments: [assessment(1, 'CLEAR'), assessment(1, 'CLEAR', 'unselected')] }),
      run(2, { selections, assessments: [assessment(2, 'CLEAR'), assessment(0, 'CLEAR', 'secondary')] }),
      run(3, { selections, assessments: [] }),
      run(4, { selections, assessments: [assessment(4, 'CLEAR'), assessment(4, 'CLEAR', 'secondary')] }),
    ]

    const { gates, metrics } = calculateWatchLaunchReadiness({ asOf: AS_OF, firstWatchRequestedAt: null, runs })
    expect(metrics.terminalCompletions).toBe(5)
    expect(metrics.outcomeCoverage).toEqual({
      allRecordedConclusive: 1, mixed: 0, inconclusiveOnly: 0, noAssessments: 0, missingSelectedAssessments: 4,
    })
    expect(metrics.unchangedClearRuns).toBe(1)
    expect(gates.noLostRuns.status).toBe('failed')
  })

  it('requires a completed execution and request timestamp to count a Watch completion', () => {
    const runs = Array.from({ length: 100 }, (_, index) => run(index))
    runs[0] = run(0, { audit: null })
    runs[1] = run(1, { audit: { ...run(1).audit!, status: 'FAILED' } })
    runs[2] = run(2, { completedAt: null })

    const readiness = calculateWatchLaunchReadiness({
      asOf: AS_OF,
      firstWatchRequestedAt: new Date('2026-09-20T00:00:00.000Z'),
      runs,
    })

    expect(readiness.metrics.terminalCompletions).toBe(97)
    expect(readiness.metrics.costedExecutions).toBe(97)
    expect(readiness.gates.terminalCompletion.status).toBe('failed')
  })

  it('keeps unexercised paths collecting instead of treating absence as success', () => {
    const readiness = calculateWatchLaunchReadiness({
      asOf: AS_OF,
      firstWatchRequestedAt: new Date('2026-10-01T00:00:00.000Z'),
      runs: [run(0)],
    })

    expect(readiness.status).toBe('collecting')
    expect(readiness.gates.sample.status).toBe('collecting')
    expect(readiness.gates.notificationRecords.status).toBe('collecting')
    expect(readiness.gates.flagDeduplication.status).toBe('collecting')
  })

  it('fails measured platform loss, incomplete delivery, noisy Clear, duplicate Flags, and excess cost', () => {
    const duplicateOne = run(0, {
      projectId: 'project-repeat',
      assessments: [assessment(0, 'FLAG')],
      audit: {
        ...run(0).audit!,
        watchRegressionCount: 1,
        watchNotificationStatus: 'SENDING',
        watchNotificationAttempts: 1,
        watchNotificationLeaseUntil: new Date('2026-10-05T13:00:00.000Z'),
        estimatedCostUsd: 0.5,
        flags: [customerFlag('flag-1', 'improvement-1')],
      },
    })
    const duplicateTwo = run(1, {
      projectId: 'project-repeat',
      assessments: [assessment(1, 'FLAG')],
      audit: {
        ...run(1).audit!,
        watchRegressionCount: 1,
        estimatedCostUsd: 0.5,
        flags: [customerFlag('flag-2', 'improvement-2')],
      },
    })
    const noisyClear = run(2, {
      audit: {
        ...run(2).audit!,
        watchNotificationStatus: 'SENT',
        watchNotificationAttempts: 1,
        estimatedCostUsd: 0.5,
      },
    })
    const lost = run(3, {
      status: 'FAILED',
      completedAt: new Date('2026-10-05T05:00:00.000Z'),
      errorCode: 'RUN_ABANDONED',
      audit: null,
    })
    const readiness = calculateWatchLaunchReadiness({
      asOf: AS_OF,
      firstWatchRequestedAt: new Date('2026-09-20T00:00:00.000Z'),
      runs: [duplicateOne, duplicateTwo, noisyClear, lost],
    })

    expect(readiness.status).toBe('failed')
    expect(readiness.gates.terminalCompletion.status).toBe('failed')
    expect(readiness.gates.noLostRuns.status).toBe('failed')
    expect(readiness.gates.notificationRecords.status).toBe('failed')
    expect(readiness.gates.quietClear.status).toBe('failed')
    expect(readiness.gates.flagDeduplication.status).toBe('failed')
    expect(readiness.gates.economics.status).toBe('failed')
  })

  it('excludes explicit target failures and reports ambiguous historical evidence as unavailable', () => {
    const targetFailure = run(0, {
      status: 'FAILED',
      completedAt: new Date('2026-10-05T10:05:00.000Z'),
      errorCode: 'SITE_UNREACHABLE',
      assessments: [assessment(0, 'COULD_NOT_VERIFY')],
      audit: {
        ...run(0).audit!,
        status: 'FAILED',
        failureCode: 'SITE_UNREACHABLE',
      },
    })
    const ambiguous = run(1, {
      audit: {
        ...run(1).audit!,
        watchRecoveryCount: null,
        estimatedCostUsd: null,
      },
    })
    const readiness = calculateWatchLaunchReadiness({
      asOf: AS_OF,
      firstWatchRequestedAt: new Date('2026-09-20T00:00:00.000Z'),
      runs: [targetFailure, ambiguous],
    })

    expect(readiness.metrics.targetFailuresExcluded).toBe(1)
    expect(readiness.metrics.terminalCompletionRate).toBe(100)
    expect(readiness.status).toBe('unavailable')
    expect(readiness.gates.quietClear.status).toBe('unavailable')
    expect(readiness.gates.economics.status).toBe('unavailable')
  })
})
