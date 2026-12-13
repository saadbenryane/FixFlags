import { describe, expect, it } from 'vitest'
import { monitoringMargin, projectedMonitoringCost } from '../monitoring-offer'

const sample = { recordedSpendUsd: 1, spendByStatus: [{ executions: 9, missingCostExecutions: 0 },
  { executions: 1, missingCostExecutions: 0 }], settledRequestsWithoutExecution: 0, p95RecordedCostUsd: 0.8 }
const site = { netRevenueCents: 1900, executionCents: 210, infrastructureCents: 50, evidenceCents: 10,
  paymentsCents: 70, emailCents: 10, supportCents: 30 }

describe('one site monitoring economics', () => {
  it('includes failed work and never infers a passing margin from execution data', () => {
    expect(projectedMonitoringCost(sample)).toMatchObject({
      days: 30, ceiling: 3.8, uptimeSlots: 4320,
      weekly: { slots: 5, cost: 0.5, status: 'needs-reconciliation' },
      daily: { slots: 30, cost: 3, status: 'needs-reconciliation' },
    })
    const higherCost = projectedMonitoringCost({ ...sample, recordedSpendUsd: 3 })
    expect(higherCost.daily.status).toBe('over-budget')
    expect(higherCost.weekly.status).toBe('needs-reconciliation')
    expect(projectedMonitoringCost({ ...sample, recordedSpendUsd: 10 }).weekly.status).toBe('over-budget')
  })
  it('never prices a cadence from incomplete cost data', () => {
    for (const partial of [{ settledRequestsWithoutExecution: 1 }, { spendByStatus: [] },
      { spendByStatus: [{ executions: 1, missingCostExecutions: 1 }] }, { recordedSpendUsd: NaN }]) {
      const result = projectedMonitoringCost({ ...sample, ...partial })
      expect(result.weekly).toMatchObject({ cost: null, status: 'unknown' })
      expect(result.daily).toMatchObject({ cost: null, status: 'unknown' })
    }
  })
  it('checks all direct costs against realized revenue and retains the tail', () => {
    expect(monitoringMargin([site])).toMatchObject({ marginPercent: 80, withinTarget: true, spend: 380 })
    expect(monitoringMargin([site, { ...site, supportCents: 80, netRevenueCents: 1500 }])).toMatchObject({ p95: 430, withinTarget: false })
    expect(monitoringMargin([{ ...site, emailCents: NaN }])).toBeNull()
    expect(monitoringMargin([])).toBeNull()
  })
})
