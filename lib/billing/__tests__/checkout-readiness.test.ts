import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inspectStripeSandbox } from '../sandbox-readiness'
import { checkoutReadiness } from '../checkout-readiness'

const provider = vi.hoisted(() => ({
  promotionCodes: { retrieve: vi.fn() }, prices: { retrieve: vi.fn() }, tax: { settings: { retrieve: vi.fn() } },
  billingPortal: { configurations: { list: vi.fn() } }, accounts: { retrieve: vi.fn() },
  webhookEndpoints: { list: vi.fn() },
}))
vi.mock('@/lib/stripe', () => ({ getStripe: () => provider }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-13T00:00:00Z'))
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_APP_URL: 'https://fixflags.com', STRIPE_SECRET_KEY: 'sk_live_example',
    STRIPE_WEBHOOK_SECRET: 'whsec_example', STRIPE_BUILDER_PRICE_ID: 'price_pro',
    NEXT_PUBLIC_PAID_OPEN: 'true', STRIPE_PAID_OPEN: 'true', STRIPE_ENROLLMENT: 'public',
  })) vi.stubEnv(key, value)
  provider.prices.retrieve.mockResolvedValue({
    product: { active: true }, active: true, livemode: true, currency: 'usd',
    unit_amount: 2900, billing_scheme: 'per_unit', tax_behavior: 'exclusive', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  })
  provider.tax.settings.retrieve.mockResolvedValue({ status: 'active' })
  provider.billingPortal.configurations.list.mockResolvedValue({ data: [{ features: {
    invoice_history: { enabled: true }, payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: 'at_period_end' }, subscription_update: { enabled: false },
  } }] })
  provider.accounts.retrieve.mockResolvedValue({ charges_enabled: true, payouts_enabled: true })
  provider.webhookEndpoints.list.mockResolvedValue({ data: [{
    status: 'enabled', url: 'https://fixflags.com/api/webhooks/stripe', livemode: true, enabled_events: ['*'],
  }] })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

it('checks provider capabilities, shares the probe and honors closure immediately', async () => {
  expect((await checkoutReadiness()).ok).toBe(true)
  expect((await checkoutReadiness()).ok).toBe(true)
  expect(provider.accounts.retrieve).toHaveBeenCalledOnce()
  vi.stubEnv('STRIPE_PAID_OPEN', 'false')
  expect((await checkoutReadiness()).ok).toBe(false)
  vi.stubEnv('STRIPE_PAID_OPEN', 'true')
  for (const [probe, value] of [
    [provider.accounts.retrieve, { charges_enabled: false, payouts_enabled: true }],
    [provider.tax.settings.retrieve, { status: 'pending' }],
    [provider.billingPortal.configurations.list, { data: [] }],
    [provider.webhookEndpoints.list, { data: [] }],
    [provider.webhookEndpoints.list, { has_more: true, data: [{
      status: 'enabled', url: 'https://fixflags.com/api/webhooks/stripe', livemode: true, enabled_events: ['*'],
    }] }],
  ] as const) {
    vi.advanceTimersByTime(61000)
    probe.mockResolvedValueOnce(value)
    expect((await checkoutReadiness()).ok).toBe(false)
  }
})

describe('local Stripe sandbox inspection', () => {
  const origin = 'http://127.0.0.1:3419'
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', origin)
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_example')
    vi.stubEnv('STRIPE_PAID_OPEN', 'true')
    vi.stubEnv('STRIPE_ENROLLMENT', 'invite')
    vi.stubEnv('NEXT_PUBLIC_PAID_OPEN', 'false')
    vi.stubEnv('PLAN_RELEASE_DATE', '2026-12-01')
    vi.stubEnv('STRIPE_TIER1_PRO_PROMOTION_ID_12M', 'promo_first')
    vi.stubEnv('STRIPE_TIER2_PRO_PROMOTION_ID_12M', 'promo_second')
    provider.prices.retrieve.mockResolvedValue({
      product: { active: true }, active: true, livemode: false, currency: 'usd',
      unit_amount: 2900, billing_scheme: 'per_unit', tax_behavior: 'exclusive',
      recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
    })
    provider.promotionCodes.retrieve.mockImplementation(async (id: string) => ({
      active: true, restrictions: {}, coupon: { valid: true, percent_off: id === 'promo_first' ? 25 : 15,
        duration: 'repeating', duration_in_months: 12, redeem_by: Date.parse('2027-12-01T00:00:00Z') / 1000 },
    }))
  })

  it('checks both discounts with public enrollment closed and omits provider identifiers', async () => {
    const result = await inspectStripeSandbox()
    expect(result).toMatchObject({ configurationReady: true, deliveryVerified: false })
    expect(JSON.stringify(result)).not.toMatch(/promo_|whsec_|sk_test_|price_pro|127\.0\.0\.1/)
  })

  it.each(['https://fixflags.com', 'https://validation.example.test', 'http://127.0.0.1:3419/path', ''])(
    'cannot qualify a buyer rehearsal at %s', async value => {
      vi.stubEnv('NEXT_PUBLIC_APP_URL', value)
      expect(await inspectStripeSandbox()).toMatchObject({ configurationReady: false, checks: { loopbackOrigin: false } })
    })

  it('refuses public enrollment and incorrect tier percentages', async () => {
    vi.stubEnv('NEXT_PUBLIC_PAID_OPEN', 'true')
    vi.stubEnv('STRIPE_TIER2_PRO_PROMOTION_ID_12M', 'promo_first')
    expect(await inspectStripeSandbox()).toMatchObject({ configurationReady: false,
      checks: { inviteOnly: false, firstTier: true, secondTier: false } })
  })

  it('keeps individual failures visible when no discount window has been set', async () => {
    vi.stubEnv('PLAN_RELEASE_DATE', '')
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '')
    expect(await inspectStripeSandbox()).toMatchObject({ configurationReady: false, checks: {
      proPrice: true, portal: true, tax: true, signingSecretPresent: false, launchWindow: false, firstTier: false, secondTier: false,
    } })
  })

  it('refuses live credentials before contacting Stripe', async () => {
    provider.prices.retrieve.mockClear()
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_example')
    await expect(inspectStripeSandbox()).rejects.toThrow('test credentials')
    expect(provider.prices.retrieve).not.toHaveBeenCalled()
  })
})
