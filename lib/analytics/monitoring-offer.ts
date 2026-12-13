import { watchIntervalMinutes } from '@/lib/sites/watch-schedule'
import { UPTIME_INTERVAL_MS } from '@/lib/uptime/domain'

// Analytical assumptions only. Never grant entitlements or charge against this model.
export const monitoringOffer = {
  id: 'monitoring-one-v1',
  monthlyCents: 1900,
  directCostPercent: 20,
  windowDays: 30,
} as const

type CostSample = {
  recordedSpendUsd: number
  spendByStatus: readonly { executions: number; missingCostExecutions: number }[]
  settledRequestsWithoutExecution: number
  p95RecordedCostUsd: number | null
}

/** Execution alone can rule out the offer. It cannot establish a positive margin. */
export function projectedMonitoringCost(sample: CostSample) {
  const runs = sample.spendByStatus.reduce((n, group) => n + group.executions, 0)
  const unknown = sample.spendByStatus.reduce((n, group) => n + group.missingCostExecutions, sample.settledRequestsWithoutExecution)
  const ceiling = monitoringOffer.monthlyCents * monitoringOffer.directCostPercent / 10000
  const mean = runs && !unknown && Number.isFinite(sample.recordedSpendUsd) && sample.recordedSpendUsd >= 0
    ? sample.recordedSpendUsd / runs : null
  // In a rolling window a weekly review can fall four or five times. Use the
  // larger slot count for budgeting. Neither case prices HTTP probes as full scans.
  const minutes = monitoringOffer.windowDays * 24 * 60
  function scenario(interval: 'weekly' | 'daily') {
    const slots = Math.ceil(minutes / watchIntervalMinutes(interval))
    const cost = mean === null ? null : mean * slots
    return { interval, slots, cost,
      status: cost === null ? 'unknown' : cost >= ceiling ? 'over-budget' : 'needs-reconciliation',
    } as const
  }
  return {
    runs, unknown, ceiling, p95: sample.p95RecordedCostUsd,
    days: monitoringOffer.windowDays,
    uptimeSlots: Math.ceil(minutes * 60_000 / UPTIME_INTERVAL_MS),
    weekly: scenario('weekly'), daily: scenario('daily'),
  }
}

export type MonthlySiteCost = {
  netRevenueCents: number
  executionCents: number
  infrastructureCents: number
  evidenceCents: number
  emailCents: number
  paymentsCents: number
  supportCents: number
}

// One reconciled row per site-month. Infrastructure excludes compute already in execution.
export function monitoringMargin(sites: readonly MonthlySiteCost[]) {
  const totals: number[] = []
  let revenue = 0
  for (const site of sites) {
    const costs = [site.executionCents, site.infrastructureCents, site.evidenceCents, site.emailCents,
      site.paymentsCents, site.supportCents]
    if (![site.netRevenueCents, ...costs].every(n => Number.isSafeInteger(n) && n >= 0)) return null
    revenue += site.netRevenueCents
    totals.push(costs.reduce((a, b) => a + b, 0))
  }
  if (!revenue) return null
  totals.sort((a, b) => a - b)
  const spend = totals.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(spend * 100) || !Number.isSafeInteger(revenue * 100)) return null
  return {
    sites: sites.length, revenue, spend, mean: spend / sites.length,
    p95: totals[Math.ceil(sites.length * 0.95) - 1]!, maximum: totals.at(-1)!,
    marginPercent: 100 * (revenue - spend) / revenue,
    withinTarget: spend * 100 <= revenue * monitoringOffer.directCostPercent,
  }
}
