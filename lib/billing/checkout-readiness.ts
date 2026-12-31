import type Stripe from 'stripe'
import { getStripe } from '@/lib/stripe'
import { getAppUrl } from '@/lib/get-app-url'
import { PLANNED_PAID_PRICING } from './beta-policy'
import { isBillingFullyConfigured } from './config'
import { isPaidOpenServer } from './paid-open'

export function matchesProPrice(price: Stripe.Price) {
  const product = price.product
  return price.active && typeof product !== 'string' && !product.deleted && product.active &&
    price.tax_behavior === 'exclusive' && price.currency === 'usd' && price.unit_amount === PLANNED_PAID_PRICING.BUILDER.amountMinor &&
    price.billing_scheme === 'per_unit' && !price.transform_quantity &&
    price.recurring?.interval === 'month' && price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed'
}

const events = ['customer.subscription.created', 'customer.subscription.updated',
  'customer.subscription.deleted', 'invoice.payment_failed', 'invoice.paid', 'charge.refunded',
  'refund.created', 'refund.updated', 'refund.failed']

type Result = { ok: boolean; detail?: string }
let pending: { until: number; result: Promise<Result> } | undefined

export function matchesDefaultPortal(portal: Stripe.ApiList<Stripe.BillingPortal.Configuration>) {
  const features = portal.data[0]?.features
  return Boolean(features?.invoice_history.enabled && features.payment_method_update.enabled &&
    features.subscription_cancel.enabled && features.subscription_cancel.mode === 'at_period_end' &&
    !features.subscription_update.enabled)
}

async function verifyProvider(priceId: string): Promise<Result> {
  const stripe = getStripe()
  const live = process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_')
  const [price, tax, portal, account, endpoints] = await Promise.all([
    stripe.prices.retrieve(priceId, { expand: ['product'] }),
    stripe.tax.settings.retrieve(),
    stripe.billingPortal.configurations.list({ active: true, is_default: true }),
    live ? stripe.accounts.retrieve() : null,
    live ? stripe.webhookEndpoints.list({ limit: 100 }) : null,
  ])
  if (!matchesProPrice(price) || price.livemode !== live) return { ok: false, detail: 'Pro price mismatch' }
  if (tax.status !== 'active') return { ok: false, detail: 'Stripe Tax setup incomplete' }
  if (!matchesDefaultPortal(portal)) return { ok: false, detail: 'Check default customer portal settings' }
  if (account && (!account.charges_enabled || !account.payouts_enabled))
    return { ok: false, detail: 'Live charges or payouts unavailable' }
  if (endpoints) {
    if (endpoints.has_more) return { ok: false, detail: 'Incomplete Stripe webhook inventory' }
    const enabled = endpoints.data.filter(w => w.livemode && w.status === 'enabled' &&
      w.url === `${getAppUrl()}/api/webhooks/stripe`)
    if (enabled.length !== 1 || !events.every(name => enabled[0].enabled_events.some(e => e === '*' || e === name)))
      return { ok: false, detail: 'Check the live Stripe webhook destination and events' }
  }
  return { ok: true }
}

// Share a short-lived result across readiness probes and purchase attempts.
export async function checkoutReadiness(): Promise<Result> {
  const priceId = process.env.STRIPE_BUILDER_PRICE_ID
  if (!priceId || !isBillingFullyConfigured() || !isPaidOpenServer())
    return { ok: false, detail: 'Stripe enrollment closed or configuration incomplete' }
  if (!pending || pending.until <= Date.now()) {
    pending = { until: Date.now() + 60_000, result: verifyProvider(priceId).catch(() => ({
      ok: false, detail: 'Could not verify Stripe configuration',
    })) }
  }
  return pending.result
}
