import { describe, expect, it } from 'vitest'
import { monitoringMargin, projectedMonitoringCost } from '../monitoring-offer'

const sample = { recordedSpendUsd: 1, spendByStatus: [{ executions: 9, missingCostExecutions: 0 },
  { executions: 1, missingCostExecutions: 0 }], settledRequestsWithoutExecution: 0, p95RecordedCostUsd: 0.8 }
const site = { netRevenueCents: 1900, executionCents: 210, infrastructureCents: 50, evidenceCents: 10,
  paymentsCents: 70, emailCents: 10, supportCents: 30 }

describe('one site monitoring economics', () => {
  it('includes failed work and never infers a passing margin from execution data', () => {
    expect(projectedMonitoringCost(sample)).toMatchObject({
      offer: 'account-v1', included: { slots: 10, cost: 1 },
      budgets: [{ revenueCents: 2900, ceilingCents: 580, remainingCents: 480 },
        { revenueCents: 2175, ceilingCents: 435, remainingCents: 335 },
        { revenueCents: 2465, ceilingCents: 493, remainingCents: 393 }],
      days: 30, ceiling: 5.8, uptimeSlots: 4320,
      weekly: { slots: 5, cost: 0.5, status: 'needs-reconciliation' },
      daily: { slots: 30, cost: 3, status: 'needs-reconciliation' },
    })
    const higherCost = projectedMonitoringCost({ ...sample, recordedSpendUsd: 3 })
    expect(higherCost.daily.status).toBe('over-budget')
    expect(higherCost.weekly.status).toBe('needs-reconciliation')
    expect(projectedMonitoringCost({ ...sample, recordedSpendUsd: 12 }).weekly.status).toBe('over-budget')
  })
  it('never prices a cadence from incomplete cost data', () => {
    for (const partial of [{ settledRequestsWithoutExecution: 1 }, { spendByStatus: [] },
      { spendByStatus: [{ executions: 1, missingCostExecutions: 1 }] }, { recordedSpendUsd: NaN }]) {
      const result = projectedMonitoringCost({ ...sample, ...partial })
      expect(result.weekly).toMatchObject({ cost: null, status: 'unknown' })
      expect(result.budgets.every(b => b.remainingCents === null)).toBe(true)
      expect(result.daily).toMatchObject({ cost: null, status: 'unknown' })
    }
  })
  it('shows cost drivers and loss-making sites even when the overall margin passes', () => {
    const result = monitoringMargin([{ ...site, netRevenueCents: 4000 }, { ...site, netRevenueCents: 0 }])
    expect(result).toMatchObject({
      revenue: 4000, spend: 760, withinTarget: true, sitesOverBudget: 1, lossMakingSites: 1,
      byCategory: { executionCents: 420, infrastructureCents: 100, evidenceCents: 20,
        paymentsCents: 140, emailCents: 20, supportCents: 60 },
    })
    expect(monitoringMargin([{ ...site, supportCents: Number.MAX_SAFE_INTEGER }])).toBeNull()
  })
  it('checks all direct costs against realized revenue and retains the tail', () => {
    expect(monitoringMargin([site])).toMatchObject({ marginPercent: 80, withinTarget: true, spend: 380 })
    expect(monitoringMargin([site, { ...site, supportCents: 80, netRevenueCents: 1500 }])).toMatchObject({ p95: 430, withinTarget: false })
    expect(monitoringMargin([{ ...site, emailCents: NaN }])).toBeNull()
    expect(monitoringMargin([])).toBeNull()
  })
})
