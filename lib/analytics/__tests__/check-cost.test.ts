import { describe, expect, it, vi } from 'vitest'
import { distribution, loadCheckCostSummary, summarizeCheckCosts } from '../check-cost'

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }))
vi.mock('@/lib/db', () => ({ prisma: { audit: { findMany } } }))

describe('check cost summary', () => {
  it('reports median and p90 over measured runs and counts unmeasured runs as missing', () => {
    expect(distribution([0.1, 0.3, null, 0.2, 1])).toEqual({ count: 5, missing: 1, medianUsd: 0.2, p90Usd: 1, totalUsd: 1.6 })
    expect(distribution([])).toEqual({ count: 0, missing: 0, medianUsd: null, p90Usd: null, totalUsd: 0 })
  })

  it('separates anonymous first checks from owned checks and totals each active Site', () => {
    const summary = summarizeCheckCosts([
      { userId: null, parentId: null, projectId: null, costUsd: 0.05 },
      { userId: null, parentId: null, projectId: 'p0', costUsd: 0.07 },
      { userId: 'u1', parentId: null, projectId: 'p1', costUsd: 0.2 },
      { userId: 'u1', parentId: 'a', projectId: 'p1', costUsd: 0.3 },
      { userId: 'u2', parentId: null, projectId: 'p2', costUsd: 0.4 },
      { userId: 'u2', parentId: 'b', projectId: 'p2', costUsd: null },
      { userId: 'u3', parentId: null, projectId: null, costUsd: 0.1 },
    ], 30)
    expect(summary.anonymousFirstCheck).toMatchObject({ count: 2, medianUsd: 0.05 })
    expect(summary.ownedCheck).toMatchObject({ count: 5, missing: 1 })
    expect(summary.perActiveSite).toMatchObject({ count: 2, missing: 1, medianUsd: 0.5 })
    expect(summary.windowDays).toBe(30)
  })

  it('includes failed terminal runs and leaves estimates with a legacy basis unpriced', async () => {
    const since = new Date('2026-10-24')
    findMany.mockResolvedValueOnce([
      { userId: 'u1', parentId: null, projectId: 'p1', runCost: { estimatedCostUsd: '0.20', pricingBasis: 'CONFIGURED_ESTIMATE' } },
      { userId: 'u1', parentId: null, projectId: 'p1', runCost: { estimatedCostUsd: '0.01', pricingBasis: 'LEGACY_ESTIMATE' } },
    ])

    const summary = await loadCheckCostSummary(since, 30)

    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { createdAt: { gte: since }, status: { in: ['COMPLETED', 'FAILED'] } },
    }))
    expect(summary?.ownedCheck).toMatchObject({ count: 2, missing: 1, medianUsd: 0.2 })
    expect(summary?.perActiveSite).toMatchObject({ count: 1, missing: 1, medianUsd: null })
  })

  it('withholds distributions when the window exceeds the query budget', async () => {
    findMany.mockResolvedValueOnce(Array.from({ length: 20_001 }))

    await expect(loadCheckCostSummary(new Date('2026-10-24'), 30)).resolves.toBeNull()
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 20_001 }))
  })
})
