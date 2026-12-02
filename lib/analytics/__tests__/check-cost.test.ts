import { describe, expect, it, vi } from 'vitest'
import { configuredCheckEstimateSql, distribution, loadCheckCostSummary, summarizeCheckCosts } from '../check-cost'

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }))
vi.mock('@/lib/db', () => ({ prisma: { $queryRaw: queryRaw } }))

const measured = { pricingBasis: 'CONFIGURED_ESTIMATE' as const, aiCostKnown: true, pagespeedUsageComplete: true }

describe('check cost summary', () => {
  it('reports median and p90 over measured runs and counts unmeasured runs as missing', () => {
    expect(distribution([0.1, 0.3, null, 0.2, 1])).toEqual({ count: 5, missing: 1, medianUsd: 0.2, p90Usd: 1, totalUsd: 1.6 })
    expect(distribution([])).toEqual({ count: 0, missing: 0, medianUsd: null, p90Usd: null, totalUsd: 0 })
  })

  it('groups by original execution and totals each Site with owned checks', () => {
    const summary = summarizeCheckCosts([
      { ...measured, owned: false, projectId: null, cohort: 'anonymousFirstCheck', costUsd: 0.05, browserCapacityMs: 100 },
      { ...measured, owned: true, projectId: 'p1', cohort: 'anonymousFirstCheck', costUsd: 0.2, browserCapacityMs: 200 },
      { ...measured, owned: true, projectId: 'p1', cohort: 'watchSiteCheck', costUsd: 0.3, browserCapacityMs: 4_000 },
      { ...measured, owned: true, projectId: 'p2', cohort: 'watchOutcomeCheck', costUsd: 0.4, browserCapacityMs: 0 },
      { ...measured, owned: true, projectId: 'p2', cohort: 'watchOtherCheck', costUsd: null, browserCapacityMs: null },
      { ...measured, owned: true, projectId: null, cohort: 'otherCheck', costUsd: 0.1, browserCapacityMs: 10 },
      { ...measured, owned: true, projectId: 'p1', cohort: 'internalCheck', costUsd: 1, browserCapacityMs: 5_000 },
      { ...measured, owned: true, projectId: 'p3', cohort: 'internalCheck', costUsd: 0.4, browserCapacityMs: 1_000 },
    ], 30)
    expect(summary.anonymousFirstCheck).toMatchObject({ count: 2, medianUsd: 0.05 })
    expect(summary.watchSiteCheck).toMatchObject({ count: 1, medianUsd: 0.3 })
    expect(summary.watchOutcomeCheck).toMatchObject({ count: 1, medianUsd: 0.4, browser: { medianMs: 0, measured: 1 } })
    expect(summary.watchOtherCheck).toMatchObject({ count: 1, missing: 1 })
    expect(summary.otherCheck).toMatchObject({ count: 1, medianUsd: 0.1 })
    expect(summary.internalCheck).toMatchObject({ count: 2, medianUsd: 0.4, totalUsd: 1.4 })
    expect(summary.perActiveSite).toMatchObject({ count: 2, missing: 1, medianUsd: 0.5, browser: { medianMs: 4200, measured: 1 } })
    expect(summary.windowDays).toBe(30)
  })

  it('reports recorded gaps and counts each kind once per Site', () => {
    const unpriced = { ...measured, owned: true, projectId: 'site', cohort: 'watchSiteCheck' as const,
      costUsd: null, browserCapacityMs: 0, pricingBasis: 'UNPRICED' as const }
    const summary = summarizeCheckCosts([
      { ...unpriced, browserCapacityMs: null, aiCostKnown: false, pagespeedUsageComplete: false },
      { ...unpriced, pagespeedUsageComplete: false },
      { ...unpriced, pagespeedUsageComplete: null },
      { ...unpriced, pricingBasis: null, browserCapacityMs: null, aiCostKnown: false, pagespeedUsageComplete: null },
      { ...unpriced, pricingBasis: 'LEGACY_ESTIMATE', browserCapacityMs: null, aiCostKnown: false, pagespeedUsageComplete: null },
    ], 30)

    expect(summary.watchSiteCheck).toMatchObject({ count: 5, missing: 5, gaps: {
      browserUsage: 1, aiCost: 1, pageSpeedUsage: 2, missingReceipt: 1, legacyEstimate: 1, unrecorded: 1,
    } })
    expect(summary.perActiveSite).toMatchObject({ count: 1, missing: 1, gaps: {
      browserUsage: 1, aiCost: 1, pageSpeedUsage: 1, missingReceipt: 1, legacyEstimate: 1, unrecorded: 1,
    } })
  })

  it('withholds distributions when the window exceeds the query budget', async () => {
    const since = new Date('2026-10-24')
    const until = new Date('2026-11-23')
    queryRaw.mockResolvedValueOnce(Array.from({ length: 20_001 }))

    await expect(loadCheckCostSummary(since, 30, until)).resolves.toBeNull()
    expect(queryRaw).toHaveBeenLastCalledWith(expect.any(Array), since, until, 20_001, configuredCheckEstimateSql)
  })
})
