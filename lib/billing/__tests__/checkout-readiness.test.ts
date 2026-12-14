import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { checkoutReadiness } from '../checkout-readiness'

const provider = vi.hoisted(() => ({
  prices: { retrieve: vi.fn() }, tax: { settings: { retrieve: vi.fn() } },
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
