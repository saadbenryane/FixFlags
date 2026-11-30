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
      failureCode: null,
      watchRegressionCount: 0,
      watchRecoveryCount: 0,
      watchNotificationStatus: 'NOT_APPLICABLE',
      watchNotificationAttempts: 0,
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

    const readiness = calculateWatchLaunchReadiness({
      asOf: AS_OF,
      firstWatchRequestedAt: new Date('2026-09-20T11:59:59.000Z'),
      runs,
    })

    expect(readiness.status).toBe('passed')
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
    expect(readiness.metrics.spendByStatus).toContainEqual({ status: 'FAILED', executions: 2, recordedSpendUsd: 8, missingCostExecutions: 1 })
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
