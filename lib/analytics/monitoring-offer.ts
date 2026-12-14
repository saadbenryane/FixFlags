import { ACCOUNT_OFFER_VERSION, PLANNED_PAID_PRICING, PRO_DEPLOY_CHECKS } from '@/lib/billing/beta-policy'
import { TIER_PERCENT } from '@/lib/billing/discount-tiers'
import { watchIntervalMinutes } from '@/lib/sites/watch-schedule'
import { UPTIME_INTERVAL_MS } from '@/lib/uptime/domain'

// Analytical assumptions only. Never grant entitlements or charge against this model.
export const historicalMonitoringOffer = { id: 'monitoring-one-v1', monthlyCents: 1900 } as const
export const monitoringOffer = {
  id: ACCOUNT_OFFER_VERSION,
  monthlyCents: PLANNED_PAID_PRICING.BUILDER.amountMinor,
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
  const weekly = scenario('weekly')
  const slots = weekly.slots + PRO_DEPLOY_CHECKS
  const cost = mean === null ? null : mean * slots
  const budgets = [0, TIER_PERCENT[1], TIER_PERCENT[2]].map(discount => {
    const revenueCents = Math.round(monitoringOffer.monthlyCents * (100 - discount) / 100)
    const ceilingCents = Math.floor(revenueCents * monitoringOffer.directCostPercent / 100)
    return { discount, revenueCents, ceilingCents, remainingCents: cost === null ? null : ceilingCents - Math.ceil(cost * 100) }
  })
  return {
    offer: monitoringOffer.id, budgets, included: { slots, cost },
    runs, unknown, ceiling, p95: sample.p95RecordedCostUsd,
    days: monitoringOffer.windowDays,
    uptimeSlots: Math.ceil(minutes * 60_000 / UPTIME_INTERVAL_MS),
    weekly, daily: scenario('daily'),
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
  const byCategory = {
    executionCents: 0, infrastructureCents: 0, evidenceCents: 0,
    emailCents: 0, paymentsCents: 0, supportCents: 0,
  } satisfies Omit<MonthlySiteCost, 'netRevenueCents'>
  const categories = Object.keys(byCategory) as Array<keyof typeof byCategory>
  let revenue = 0, sitesOverBudget = 0, lossMakingSites = 0
  for (const site of sites) {
    if (!Number.isSafeInteger(site.netRevenueCents) || site.netRevenueCents < 0) return null
    let total = 0
    for (const key of categories) {
      const cost = site[key]
      if (!Number.isSafeInteger(cost) || cost < 0) return null
      byCategory[key] += cost
      total += cost
    }
    revenue += site.netRevenueCents
    totals.push(total)
    if (total * 100 > site.netRevenueCents * monitoringOffer.directCostPercent) sitesOverBudget++
    if (total > site.netRevenueCents) lossMakingSites++
  }
  if (!revenue) return null
  totals.sort((a, b) => a - b)
  const spend = totals.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(spend * 100) || !Number.isSafeInteger(revenue * 100)) return null
  return {
    sites: sites.length, revenue, spend, byCategory, sitesOverBudget, lossMakingSites, mean: spend / sites.length,
    median: (totals[Math.floor((sites.length - 1) / 2)]! + totals[Math.floor(sites.length / 2)]!) / 2,
    p95: totals[Math.ceil(sites.length * 0.95) - 1]!, maximum: totals.at(-1)!,
    marginPercent: 100 * (revenue - spend) / revenue,
    withinTarget: spend * 100 <= revenue * monitoringOffer.directCostPercent,
  }
}
