import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  project: { count: vi.fn() },
  waitlistLead: { findUnique: vi.fn().mockResolvedValue(null) },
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
vi.mock('@/lib/billing/checkout-readiness', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/checkout-readiness')>(),
  checkoutReadiness: async () => ({ ok: true }),
}))
// paid-open is intentionally NOT mocked: the batch gate reads the real env
// (STRIPE_PAID_OPEN, WAITLIST_OPEN_BATCH) so this test exercises the true gate.
vi.mock('@/lib/billing/discount-tiers', () => ({ tierCheckoutDiscounts }))
vi.mock('@/lib/billing/plans', () => ({
  PLAN_DEFINITIONS: {
    FREE: { plan: 'FREE', label: 'Free', stripePriceId: null },
    BUILDER: { plan: 'BUILDER', label: 'Pro', stripePriceId: 'price_builder' },
    TEAM: { plan: 'TEAM', label: 'Studio', stripePriceId: 'price_team' },
  },
}))

import { POST as checkout } from '@/app/api/stripe/checkout/route'

function postCheckout(plan: string) {
  return checkout(
    new NextRequest('http://localhost/api/stripe/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan }),
    })
  )
}

describe('checkout batch gate (403 BATCH_ACCESS_REQUIRED)', () => {
  const stripe = {
    prices: { retrieve: vi.fn() },
    customers: { create: vi.fn().mockResolvedValue({ id: 'cus_new' }) },
    subscriptions: { list: vi.fn().mockResolvedValue({ data: [] }) },
    checkout: { sessions: { create: vi.fn(), list: vi.fn().mockResolvedValue({ data: [] }) } },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.user.updateMany.mockResolvedValue({ count: 1 })
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_example')
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_example')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://127.0.0.1:3419')
    vi.stubEnv('STRIPE_ENROLLMENT', 'invite')
    vi.stubEnv('NEXT_PUBLIC_PAID_OPEN', 'false')
    process.env.STRIPE_PAID_OPEN = 'true'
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
      email: 'customer@example.test',
      plan: 'FREE',
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionStatus: null,
    })
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue(null)
    tierCheckoutDiscounts.mockResolvedValue(null)
    prismaMock.project.count.mockResolvedValue(1)
    stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://stripe.test/checkout' })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    delete process.env.STRIPE_PAID_OPEN
    delete process.env.WAITLIST_OPEN_BATCH
  })

  it('blocks a waitlist member whose batch is not released (403 BATCH_ACCESS_REQUIRED)', async () => {
    process.env.WAITLIST_OPEN_BATCH = '1'
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue({
      id: 'entry-1',
      batch: 2,
      accessGrantedAt: null,
    })
    const response = await postCheckout('BUILDER')
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('BATCH_ACCESS_REQUIRED')
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('requires the customer to review pending early access before creating a full-price session', async () => {
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue({ batch: 1, accessGrantedAt: new Date() })
    prismaMock.waitlistLead.findUnique.mockResolvedValueOnce({ id: 'pending' })
    const response = await postCheckout('BUILDER')
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('EARLY_ACCESS_PENDING')
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('lets an invited member through the gate (explicit accessGrantedAt)', async () => {
    process.env.WAITLIST_OPEN_BATCH = '1'
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue({
      id: 'entry-1',
      batch: 2,
      accessGrantedAt: new Date(),
    })
    const response = await postCheckout('BUILDER')
    expect(response.status).toBe(200)
    expect((await response.json()).url).toBe('https://stripe.test/checkout')
  })

  it('lets a released-batch member through the gate', async () => {
    process.env.WAITLIST_OPEN_BATCH = '1'
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue({
      id: 'entry-1',
      batch: 1,
      accessGrantedAt: null,
    })
    const response = await postCheckout('BUILDER')
    expect(response.status).toBe(200)
  })

  it('keeps the master switch authoritative: closed paid-open blocks even granted members', async () => {
    delete process.env.STRIPE_PAID_OPEN
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue({
      id: 'entry-1',
      batch: 1,
      accessGrantedAt: new Date(),
    })
    const response = await postCheckout('BUILDER')
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('PAID_CHECKOUT_CLOSED')
  })

  it('denies unlisted users until public enrollment', async () => {
    expect((await postCheckout('BUILDER')).status).toBe(403)
    vi.stubEnv('NEXT_PUBLIC_PAID_OPEN', 'true')
    vi.stubEnv('STRIPE_ENROLLMENT', 'public')
    process.env.WAITLIST_OPEN_BATCH = '1'
    prismaMock.paidPlanWaitlistEntry.findUnique.mockResolvedValue(null)
    const response = await postCheckout('BUILDER')
    expect(response.status).toBe(200)
  })
})
