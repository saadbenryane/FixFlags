import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  project: { count: vi.fn() },
  paidPlanWaitlistEntry: { findUnique: vi.fn() },
}))
const getSession = vi.hoisted(() => vi.fn())
const getStripe = vi.hoisted(() => vi.fn())
const getAppUrl = vi.hoisted(() => vi.fn())
const tierCheckoutDiscounts = vi.hoisted(() => vi.fn())

vi.mock('@/lib/db', () => ({ prisma: prismaMock }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession } } }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/security/rate-limit', () => ({
  enforceRateLimit: vi.fn().mockResolvedValue(undefined),
  requestClientId: () => 'test-client',
  RateLimitError: class RateLimitError extends Error { retryAfter = 60 },
}))
vi.mock('@/lib/stripe', () => ({ getStripe }))
vi.mock('@/lib/get-app-url', () => ({ getAppUrl }))
vi.mock('@/lib/billing/checkout-readiness', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/checkout-readiness')>(),
  checkoutReadiness: async () => ({ ok: true }),
}))
vi.mock('@/lib/billing/paid-open', () => ({ isPaidOpenServer: () => true, isPaidOpenClient: () => true }))
vi.mock('@/lib/billing/waitlist', () => ({ hasPlanAccessGranted: () => true, pendingProAccess: async () => null }))
vi.mock('@/lib/billing/discount-tiers', () => ({ tierCheckoutDiscounts }))
vi.mock('@/lib/billing/plans', () => ({
  PLAN_DEFINITIONS: {
    FREE: { plan: 'FREE', stripePriceId: null },
    BUILDER: { plan: 'BUILDER', stripePriceId: 'price_builder' },
    TEAM: { plan: 'TEAM', stripePriceId: 'price_team' },
  },
}))

import { POST as checkout } from '@/app/api/stripe/checkout/route'
import { POST as portal } from '@/app/api/stripe/portal/route'

describe('stripe checkout and portal routes', () => {
  const stripe = {
    prices: { retrieve: vi.fn() },
    customers: { create: vi.fn().mockResolvedValue({ id: 'cus_new' }) },
    subscriptions: { list: vi.fn().mockResolvedValue({ data: [] }) },
    checkout: { sessions: { create: vi.fn(), expire: vi.fn(), list: vi.fn().mockResolvedValue({ data: [] }) } },
    billingPortal: { sessions: { create: vi.fn() } },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.user.updateMany.mockResolvedValue({ count: 1 })
    getSession.mockResolvedValue({ user: { id: 'user-1', email: 'a@example.com' } })
    getStripe.mockReturnValue(stripe)
    stripe.prices.retrieve.mockImplementation(async (id: string) => ({
      active: true, product: { active: true }, billing_scheme: 'per_unit', tax_behavior: 'exclusive', currency: 'usd',
      unit_amount: id === 'price_team' ? 14900 : 2900,
      recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
    }))
    getAppUrl.mockReturnValue('http://localhost:3000')
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      plan: 'FREE',
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionStatus: null,
    })
    stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://stripe.test/checkout' })
    stripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://stripe.test/portal' })
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue(null)
    tierCheckoutDiscounts.mockResolvedValue(null)
    prismaMock.project.count.mockResolvedValue(1)
  })

  it('requires sign-in for checkout', async () => {
    getSession.mockResolvedValue(null)
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(response.status).toBe(401)
  })

  it('rejects invalid plans and starts checkout for free users', async () => {
    const invalid = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: 'FREE' }),
    }))
    expect(invalid.status).toBe(400)

    const ok = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ url: 'https://stripe.test/checkout' })
  })

  it('redirects active subscribers to the portal', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      plan: 'BUILDER',
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      subscriptionStatus: 'ACTIVE',
    })
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('EXISTING_SUBSCRIPTION')
  })

  it('opens the billing portal for customers and rejects users without one', async () => {
    const missing = await portal()
    expect(missing.status).toBe(400)

    prismaMock.user.findUnique.mockResolvedValue({
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      subscriptionStatus: 'ACTIVE',
    })
    const ok = await portal()
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ url: 'https://stripe.test/portal' })
  })

  it.each([1, 2])('refuses a full-price checkout when tier %i cannot be applied', async tier => {
    tierCheckoutDiscounts.mockResolvedValue({ tier, promotion_code: null })
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'DISCOUNT_NOT_READY' })
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('auto-applies the tier promotion and tags metadata for tier holders', async () => {
    tierCheckoutDiscounts.mockResolvedValue({
      tier: 1,
      promotion_code: 'promo_tier1_pro', invoices: 3, deadline: 1800000000, expiresAt: 1799999999,
    })
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(response.status).toBe(200)
    const createArgs = stripe.checkout.sessions.create.mock.calls[0][0]
    expect(createArgs.discounts).toEqual([{ promotion_code: 'promo_tier1_pro' }])
    expect(createArgs.allow_promotion_codes).toBeUndefined()
    expect(createArgs.metadata).toMatchObject({ discount_tier: '1' })
    expect(createArgs.subscription_data.metadata).toMatchObject({ discount_tier: '1' })
  })

  it('passes no promotion codes at all for non-tier users (not customer-enterable)', async () => {
    tierCheckoutDiscounts.mockResolvedValue(null)
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(response.status).toBe(200)
    const createArgs = stripe.checkout.sessions.create.mock.calls[0][0]
    expect(createArgs.discounts).toBeUndefined()
    expect(createArgs.allow_promotion_codes).toBeUndefined()
    expect(createArgs.metadata.discount_tier).toBeUndefined()
  })

  it('keeps Team closed even on direct checkout requests', async () => {
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan: 'TEAM' }),
    }))
    expect(response.status).toBe(403)
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('resumes the same checkout after cancellation without creating a duplicate', async () => {
    stripe.checkout.sessions.list.mockResolvedValueOnce({ data: [{
      status: 'open', mode: 'subscription', url: 'https://checkout.stripe.com/first',
      metadata: { userId: 'user-1', priceId: 'price_builder', offer: 'account-v1', plan: 'BUILDER', licensed_site_quantity: '1' },
      success_url: 'http://localhost:3000/dashboard?upgraded=1&plan=BUILDER', cancel_url: 'http://localhost:3000/billing',
    }] })
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(await response.json()).toEqual({ url: 'https://checkout.stripe.com/first' })
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it.each([['BUILDER', 2]])('refuses to multiply the %s price for extra websites', async (plan, count) => {
    prismaMock.project.count.mockResolvedValue(count)
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan }),
    }))
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('PLAN_CAPACITY_EXCEEDED')
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('rejects a changed tier with the same number of discounted invoices', async () => {
    tierCheckoutDiscounts.mockResolvedValueOnce({ tier: 2, invoices: 3, promotion_code: 'promo_tier2' })
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan: 'BUILDER', reviewedOffer: { tier: 1, invoices: 3 } }),
    }))
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('OFFER_CHANGED')
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('requires a new price review if an earlier launch offer just expired', async () => {
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan: 'BUILDER', reviewedOffer: { tier: 1, invoices: 1 } }),
    }))
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('OFFER_CHANGED')
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('expires an obsolete offer before starting checkout for the same owner', async () => {
    stripe.checkout.sessions.list.mockResolvedValueOnce({ data: [{
      id: 'old', status: 'open', mode: 'subscription', url: 'https://checkout.stripe.com/old',
      metadata: { userId: 'user-1', priceId: 'price_builder', offer: 'old' },
    }] })
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('old')
    expect(await response.json()).toEqual({ url: 'https://stripe.test/checkout' })
  })

  it.each([{ tax_behavior: 'inclusive' }, { tax_behavior: 'unspecified' }, { unit_amount: 4900 }, { active: false }, { currency: 'eur' }, { product: { active: false } },
    { recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' } },
    { recurring: null }, { transform_quantity: { divide_by: 2 } }])('refuses an incompatible Stripe price %o', async change => {
    const price = await stripe.prices.retrieve('price_builder')
    stripe.prices.retrieve.mockResolvedValueOnce({ ...price, ...change })
    const response = await checkout(new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST', body: JSON.stringify({ plan: 'BUILDER' }),
    }))
    expect(response.status).toBe(503)
    expect((await response.json()).code).toBe('BILLING_PRICE_MISMATCH')
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })
})
