import { getStripe } from '@/lib/stripe'
import { matchesDefaultPortal, matchesProPrice } from './checkout-readiness'
import { isDiscountWindowActive, resolveTierPromotion } from './discount-tiers'

// Match the controlled buyer test. Hosted sites ignore signed test events.
function localBuyerOrigin() {
  try {
    const origin = process.env.NEXT_PUBLIC_APP_URL
    if (!origin) return false
    const url = new URL(origin)
    return url.origin === origin && url.hostname === '127.0.0.1' && ['https:', 'http:'].includes(url.protocol)
  } catch { return false }
}

/** Provider reads only. Listener delivery still requires a signed test event. */
export async function inspectStripeSandbox(now = new Date()) {
  if (!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) throw new Error('Stripe test credentials required')
  const stripe = getStripe()
  const priceId = process.env.STRIPE_BUILDER_PRICE_ID
  const [price, tax, portal, first, second] = await Promise.all([
    priceId ? stripe.prices.retrieve(priceId, { expand: ['product'] }) : null,
    stripe.tax.settings.retrieve(),
    stripe.billingPortal.configurations.list({ active: true, is_default: true }),
    resolveTierPromotion('BUILDER', 1, now),
    resolveTierPromotion('BUILDER', 2, now),
  ])
  const checks = {
    proPrice: Boolean(price && !price.livemode && matchesProPrice(price)),
    tax: tax.status === 'active',
    portal: matchesDefaultPortal(portal),
    loopbackOrigin: localBuyerOrigin(),
    inviteOnly: process.env.STRIPE_ENROLLMENT === 'invite' && process.env.STRIPE_PAID_OPEN === 'true' &&
      process.env.NEXT_PUBLIC_PAID_OPEN !== 'true',
    signingSecretPresent: Boolean(process.env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')),
    launchWindow: isDiscountWindowActive(now),
    firstTier: Boolean(first.promotion_code),
    secondTier: Boolean(second.promotion_code),
  }
  return { configurationReady: Object.values(checks).every(Boolean), checks, deliveryVerified: false }
}
