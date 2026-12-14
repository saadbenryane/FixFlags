import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '../route'
import { ACCOUNT_OFFER_VERSION } from '@/lib/billing/beta-policy'

const m = vi.hoisted(() => ({
  owner: vi.fn(), access: vi.fn(), capacity: vi.fn(), discount: vi.fn(), record: vi.fn(), ready: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: async () => ({ user: { id: 'buyer' } }) } } }))
vi.mock('@/lib/auth/permissions', () => ({ isAdminUser: (owner: { role: string }) => owner.role === 'admin' }))
vi.mock('@/lib/db', () => ({ prisma: { user: { findFirst: m.owner } } }))
vi.mock('@/lib/security/rate-limit', () => ({ enforceRateLimit: vi.fn() }))
vi.mock('@/lib/billing/waitlist', () => ({ hasPlanAccessGranted: m.access }))
vi.mock('@/lib/billing/product-capacity', () => ({ loadSiteCapacity: m.capacity }))
vi.mock('@/lib/billing/discount-tiers', () => ({ tierCheckoutDiscounts: m.discount }))
vi.mock('@/lib/billing/checkout-readiness', () => ({ checkoutReadiness: m.ready }))
vi.mock('@/lib/analytics/site-events', () => ({ recordSiteLifecycleEvent: m.record }))

const origin = 'https://fixflags.example'
function show(from = origin) {
  return POST(new NextRequest(origin + '/api/billing/offer', { method: 'POST', headers: { origin: from } }))
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_fixture')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'fixture')
  vi.stubEnv('STRIPE_PAID_OPEN', 'true')
  vi.stubEnv('STRIPE_ENROLLMENT', 'invite')
  vi.stubEnv('NEXT_PUBLIC_PAID_OPEN', 'false')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', origin)
  m.owner.mockResolvedValue({ id: 'buyer', role: 'user' })
  m.access.mockResolvedValue(true)
  m.ready.mockResolvedValue({ ok: true })
  m.capacity.mockResolvedValue({ used: 1 })
  m.discount.mockResolvedValue({ promotion_code: 'fixture', tier: 1 })
})
afterEach(() => vi.unstubAllEnvs())

it('counts the same owner and offer once across repeat views without storing checkout credentials', async () => {
  for (let i = 0; i < 2; i++) expect((await show()).status).toBe(204)
  const receipt = { name: 'pro_offer_viewed', userId: 'buyer',
    idempotencyKey: 'pro_offer_viewed:' + ACCOUNT_OFFER_VERSION + ':buyer', properties: { offer: ACCOUNT_OFFER_VERSION, tier: 1 } }
  expect(m.record.mock.calls).toEqual([[receipt], [receipt]])
  expect(m.owner).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
    id: 'buyer', lifecycleStatus: 'ACTIVE', plan: 'FREE', stripeSubscriptionId: null,
    entitlementGrants: { none: { revokedAt: null, expiresAt: { gt: expect.any(Date) } } },
  }) }))
})

it('excludes non-buyers and unavailable checkout from the denominator', async () => {
  expect((await show('https://other.example')).status).toBe(403)
  m.owner.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: 'admin' })
  await show()
  await show()
  m.access.mockResolvedValueOnce(false)
  await show()
  m.capacity.mockResolvedValueOnce({ used: 2 })
  await show()
  m.discount.mockResolvedValueOnce({ tier: 1 })
  await show()
  m.ready.mockResolvedValueOnce({ ok: false })
  await show()
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
  await show()
  expect(m.record).not.toHaveBeenCalled()
})
