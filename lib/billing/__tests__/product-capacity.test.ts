import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assertCanCreateProduct, ProductLimitReached } from '@/lib/billing/product-capacity'
import { resolveEffectiveEntitlements } from '@/lib/billing/effective-entitlements'
import { getEntitlements } from '@/lib/auth/entitlements'
import { projectLimitForPlan } from '@/lib/billing/plans'
import { parseSiteLimitOverrideUserIds, SITE_LIMIT_OVERRIDE_CAP } from '@/lib/billing/site-limit-override'
import { siteCarePolicy } from '@/lib/sites/application/care-policy'
import type { Plan, SubscriptionStatus } from '@prisma/client'

const env = vi.hoisted(() => ({
  ADMIN_USER_IDS: [] as string[],
  SITE_LIMIT_OVERRIDE_USER_IDS: [] as string[] | undefined,
}))
const logInfo = vi.hoisted(() => vi.fn())
vi.mock('@/lib/env', () => ({ getEnv: () => env }))
vi.mock('@/lib/logger', () => ({ logger: { info: logInfo, warn: vi.fn() } }))

type CareAccount = {
  plan?: Plan
  subscriptionStatus?: SubscriptionStatus
  role?: string
}

function client(account: CareAccount, count: number) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(1),
    user: {
      findUnique: vi.fn().mockResolvedValue({
        id:'user-1',lifecycleStatus:'ACTIVE',licensedSiteQuantity:0,accountPricedSubscription:false,entitlementGrants:[],auditsLimit:3,deepReviewsLimit:1,
        plan: account.plan ?? 'FREE',
        subscriptionStatus: account.subscriptionStatus ?? 'ACTIVE',
        role: account.role ?? 'user',
      }),
    },
    project: { count: vi.fn().mockResolvedValue(count) },
  }
}

describe('Product capacity', () => {
  beforeEach(() => {
    env.SITE_LIMIT_OVERRIDE_USER_IDS = []
    logInfo.mockClear()
  })

  it('blocks a second Product on Free', async () => {
    const tx = client({ plan: 'FREE' }, 1)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).rejects.toEqual(
      new ProductLimitReached(1)
    )
  })

  it.each([['BUILDER', 1], ['TEAM', 5]] as const)('uses the included capacity for account-priced %s', (plan, limit) => {
    const user = { id: 'bundle', role: 'user', lifecycleStatus: 'ACTIVE', subscriptionStatus: 'ACTIVE',
      plan, licensedSiteQuantity: limit, accountPricedSubscription: true, auditsLimit: 30, deepReviewsLimit: -1 } as const
    expect(resolveEffectiveEntitlements(user, []).maxSites).toBe(limit)
    if (plan === 'BUILDER') expect(resolveEffectiveEntitlements(user, []).watchIntervals).toEqual(['weekly'])
    expect(resolveEffectiveEntitlements({ ...user, subscriptionStatus: 'CANCELED' }, []).maxSites).toBe(1)
  })

  it('blocks a sixth Product on legacy Pro', async () => {
    const tx = client({ plan: 'BUILDER' }, 5)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).rejects.toEqual(
      new ProductLimitReached(5)
    )
  })

  it('does not count Products for Studio', async () => {
    const tx = client({ plan: 'TEAM' }, 500)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).resolves.toBeUndefined()
    expect(tx.project.count).not.toHaveBeenCalled()
  })

  it('applies the Free Site cap while a paid subscription is revoked', async () => {
    const tx = client({ plan: 'BUILDER', subscriptionStatus: 'PAST_DUE' }, 5)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).rejects.toEqual(
      new ProductLimitReached(1)
    )
  })

  it('keeps the Free open beta cap at one with no override', async () => {
    const tx = client({ plan: 'FREE', subscriptionStatus: 'NONE' }, 1)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).rejects.toEqual(
      new ProductLimitReached(1)
    )
  })

  it('allows an exact user ID up to eleven Sites', async () => {
    env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds(' user-1 ')
    const tx = client({ plan: 'FREE' }, 10)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).resolves.toBeUndefined()
    tx.project.count.mockResolvedValue(11)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).rejects.toEqual(
      new ProductLimitReached(11)
    )
  })

  it('keeps another account at one Site when an override is configured', async () => {
    env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds('other-user')
    const tx = client({ plan: 'FREE' }, 1)
    await expect(assertCanCreateProduct(tx as never, 'user-1')).rejects.toEqual(
      new ProductLimitReached(1)
    )
  })

  it('raises only maxSites and leaves paid features unchanged', () => {
    const user = {
      id: 'user-1', lifecycleStatus: 'ACTIVE' as const,
      licensedSiteQuantity: 0, accountPricedSubscription: false, auditsLimit: 3, deepReviewsLimit: 1,
      plan: 'FREE' as const, subscriptionStatus: 'NONE' as const, role: 'user',
    }
    const base = resolveEffectiveEntitlements(user, [])
    const basicFeatures = getEntitlements(user)
    env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds('user-1')
    const raised = resolveEffectiveEntitlements(user, [])
    expect(base.maxSites).toBe(1)
    expect(raised).toEqual({
      ...base,
      maxSites: SITE_LIMIT_OVERRIDE_CAP,
      sources: [...base.sources, 'SITE_LIMIT_OVERRIDE'],
    })
    expect(getEntitlements(user)).toEqual(basicFeatures)
  })

  it('keeps missing, empty and whitespace configuration identical to the default', () => {
    const user = {
      id: 'user-1', lifecycleStatus: 'ACTIVE' as const,
      licensedSiteQuantity: 0, accountPricedSubscription: false, auditsLimit: 3, deepReviewsLimit: 1,
      plan: 'FREE' as const, subscriptionStatus: 'NONE' as const, role: 'user',
    }
    env.SITE_LIMIT_OVERRIDE_USER_IDS = undefined
    const base = resolveEffectiveEntitlements(user, [])
    for (const value of ['', '   ', ', , ']) {
      env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds(value)
      expect(resolveEffectiveEntitlements(user, [])).toEqual(base)
    }
    expect(logInfo).not.toHaveBeenCalled()
  })

  it('matches exact IDs only and honors the first three valid IDs', () => {
    expect(parseSiteLimitOverrideUserIds(' ,qa@example.com,*, bad id,first,second,third,fourth'))
      .toEqual(['first', 'second', 'third'])
    env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds('first,second,third,user-1')
    const user = {
      id: 'user-1', lifecycleStatus: 'ACTIVE' as const,
      licensedSiteQuantity: 0, accountPricedSubscription: false, auditsLimit: 3, deepReviewsLimit: 1,
      plan: 'FREE' as const, subscriptionStatus: 'NONE' as const, role: 'user',
    }
    expect(resolveEffectiveEntitlements(user, []).maxSites).toBe(1)
    env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds('user-1')
    for (const id of ['user-1-extra', 'USER-1', 'user -1']) {
      expect(resolveEffectiveEntitlements({ ...user, id }, []).maxSites).toBe(1)
    }
    env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds('qa@example.com')
    expect(resolveEffectiveEntitlements({ ...user, email: 'qa@example.com' }, []).maxSites).toBe(1)
    expect(logInfo).not.toHaveBeenCalled()
  })

  it('logs exactly once when the cap rises, and never when it does not', () => {
    env.SITE_LIMIT_OVERRIDE_USER_IDS = parseSiteLimitOverrideUserIds('user-1')
    const user = {
      id: 'user-1', lifecycleStatus: 'ACTIVE' as const,
      licensedSiteQuantity: 0, accountPricedSubscription: false, auditsLimit: 3, deepReviewsLimit: 1,
      plan: 'FREE' as const, subscriptionStatus: 'NONE' as const, role: 'user',
    }
    resolveEffectiveEntitlements(user, [])
    expect(logInfo).toHaveBeenCalledExactlyOnceWith('site_limit_override_applied', {
      userId: 'user-1', baseLimit: 1, overrideLimit: 11,
    })
    logInfo.mockClear()
    expect(resolveEffectiveEntitlements({ ...user, plan: 'TEAM' }, []).maxSites).toBeNull()
    expect(resolveEffectiveEntitlements({ ...user, plan: 'TEAM' }, []).sources)
      .not.toContain('SITE_LIMIT_OVERRIDE')
    expect(resolveEffectiveEntitlements({ ...user, lifecycleStatus: 'SUSPENDED' }, []).maxSites)
      .toBe(0)
    expect(resolveEffectiveEntitlements({
      ...user, subscriptionStatus: 'ACTIVE', licensedSiteQuantity: 12,
    }, []).maxSites).toBe(12)
    expect(logInfo).not.toHaveBeenCalled()
  })
})

describe('Site cap has one source of truth', () => {
  const PLANS: Plan[] = ['FREE', 'BUILDER', 'TEAM']

  it('enforces exactly the Site cap the care policy states', () => {
    for (const plan of PLANS) {
      expect(siteCarePolicy({ role: 'user', plan, subscriptionStatus: 'ACTIVE' }).maxSites).toBe(
        projectLimitForPlan(plan)
      )
    }
  })

  it('keeps the care policy and the plan definition on the same cap', () => {
    for (const plan of PLANS) {
      const policy = siteCarePolicy({ role: 'user', plan, subscriptionStatus: 'ACTIVE' })
      const sold = projectLimitForPlan(plan)
      // Guards the two former sources of truth: enforcement must never sell more
      // Sites than the policy states.
      expect(
        policy.maxSites,
        `care policy and plan definition disagree on the ${plan} Site cap`
      ).toBe(sold)
    }
  })
})
