import { describe, expect, it } from 'vitest'
import type { EntitlementGrant } from '@prisma/client'
import { uptimeEligible, type MonitoringProject } from './eligibility'

const now = new Date('2026-10-16T12:00:00Z')
const grant: EntitlementGrant = { id: 'grant', userId: 'owner', operationId: 'operation', grantedBy: 'fixture', plan: 'TEAM',
  siteAllowance: null, scanAllowance: null, deepReviewAllowance: null, allowedWatchIntervals: [],
  expiresAt: new Date(now.getTime() + 60_000), revokedAt: null, createdAt: now }
function project(grants: EntitlementGrant[] = []): MonitoringProject {
  return { id: 'site', url: 'https://example.com/', deletedAt: null, watchInterval: 'DAILY', watchNextRunAt: now, watchPausedAt: null,
    user: { id: 'owner', role: 'user', plan: 'FREE', subscriptionStatus: 'NONE', lifecycleStatus: 'ACTIVE',
      auditsLimit: 5, deepReviewsLimit: 1, licensedSiteQuantity: 0, entitlementGrants: grants } } as MonitoringProject
}
describe('paid monitoring access', () => {
  it('requires an active paid subscription or unexpired paid plan grant', () => {
    const site = project()
    expect(uptimeEligible(site, now)).toBe(false)
    expect(uptimeEligible(project([{ ...grant, plan: null, allowedWatchIntervals: ['daily'] }]), now)).toBe(false)
    expect(uptimeEligible(project([{ ...grant, expiresAt: now }]), now)).toBe(false)
    expect(uptimeEligible(project([{ ...grant, revokedAt: now }]), now)).toBe(false)
    expect(uptimeEligible(project([grant]), now)).toBe(true)
    for (const subscriptionStatus of ['ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'UNPAID', 'NONE'] as const) {
      expect(uptimeEligible({ ...site, user: { ...site.user, plan: 'BUILDER', subscriptionStatus } }, now))
        .toBe(['ACTIVE', 'TRIALING'].includes(subscriptionStatus))
    }
  })
  it('honors pauses, deletion and lifecycle even with a paid grant', () => {
    const site = project([grant])
    expect(uptimeEligible({ ...site, watchNextRunAt: null }, now)).toBe(true)
    expect(uptimeEligible({ ...site, watchPausedAt: now }, now)).toBe(false)
    expect(uptimeEligible({ ...site, watchInterval: null }, now)).toBe(false)
    expect(uptimeEligible({ ...site, deletedAt: now }, now)).toBe(false)
    expect(uptimeEligible({ ...site, user: { ...site.user, lifecycleStatus: 'SUSPENDED' } }, now)).toBe(false)
  })
})
