import { BILLING_PAGE_COPY } from '@/lib/marketing/copy/plans'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getStripe } from '@/lib/stripe'
import { PLAN_DEFINITIONS } from '@/lib/billing/plans'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { headers } from 'next/headers'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { enforceRateLimit, requestClientId } from '@/lib/security/rate-limit'
import { getAppUrl } from '@/lib/get-app-url'
import { ACCOUNT_OFFER_VERSION, PLANNED_PAID_PRICING } from '@/lib/billing/beta-policy'
import { isPaidOpenServer } from '@/lib/billing/paid-open'
import { checkoutReadiness, matchesProPrice } from '@/lib/billing/checkout-readiness'
import { hasPlanAccessGranted, pendingProAccess } from '@/lib/billing/waitlist'
import { tierCheckoutDiscounts } from '@/lib/billing/discount-tiers'

const schema = z.object({
  plan: z.enum(['BUILDER', 'TEAM']),
  reviewedOffer: z.object({
    tier: z.union([z.literal(1), z.literal(2)]),
    invoices: z.number().int().min(1).max(12),
  }).nullable().optional(),
})

export async function POST(req: NextRequest) {
  try {
    await enforceRateLimit({
      scope: 'stripe_checkout',
      identifier: requestClientId(req.headers),
      limit: 10,
      windowSeconds: 60,
      onRedisDown: 'reject',
    })
    const session = await auth.api.getSession({ headers: await headers() })
    if (!session?.user) {
      return apiError('Sign in to start checkout', 401, { code: 'UNAUTHORIZED', action: 'sign_in' })
    }

    const body = await req.json().catch(() => ({}))
    const parsed = schema.safeParse(body)
    if (!parsed.success) return apiError('Select a valid plan', 400, { code: 'INVALID_PLAN' })

    const { plan } = parsed.data
    const priceId = PLAN_DEFINITIONS[plan]?.stripePriceId
    if (!priceId) {
      return apiError('This plan is not configured for checkout', 503, { code: 'BILLING_NOT_CONFIGURED' })
    }

    if (!isPaidOpenServer()) {
      return apiError('Paid checkout is not open yet. Join the waitlist on pricing.', 403, {
        code: 'PAID_CHECKOUT_CLOSED',
      })
    }

    if (plan !== 'BUILDER') {
      return apiError('Only Pro is open for new subscriptions.', 403, { code: 'PLAN_CLOSED' })
    }

    const hasAccess = await hasPlanAccessGranted(session.user.id, plan)
    if (!hasAccess) {
      return apiError(
        'Pro is open by invitation. Join the waitlist to request access.',
        403,
        { code: 'BATCH_ACCESS_REQUIRED' }
      )
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        stripeCustomerId: true,
        stripeSubscriptionId: true,
        plan: true,
        subscriptionStatus: true,
      },
    })
    const appUrl = getAppUrl()

    if (!user) return apiError('Account unavailable', 401)
    const stripe = getStripe()
    const customer = user.stripeCustomerId
    const subscribed = user.stripeSubscriptionId && user.subscriptionStatus !== 'CANCELED'
    const providerSubscription = customer && !subscribed
      ? (await stripe.subscriptions.list({ customer, limit: 100 })).data.some(
          sub => sub.status !== 'incomplete' && sub.status !== 'incomplete_expired' && sub.status !== 'canceled')
      : false
    if (customer && (subscribed || providerSubscription)) {
      const portalSession = await getStripe().billingPortal.sessions.create({
        customer,
        return_url: `${appUrl}/billing`,
      })
      return NextResponse.json(
        {
          url: portalSession.url,
          code: 'EXISTING_SUBSCRIPTION',
          message: 'You already have a subscription. Manage it in the billing portal.',
        },
        { status: 409 }
      )
    }

    if (plan === 'BUILDER' && user.plan === 'FREE' && await pendingProAccess(session.user.id)) {
      return apiError('Link your early access request in Billing before checkout to keep your original price.', 409,
        { code: 'EARLY_ACCESS_PENDING' })
    }

    // One subscription covers the included websites. Extra sites require a
    // separately priced add-on and explicit consent before they can be sold.
    const offer = PLANNED_PAID_PRICING[plan]
    const sites = await prisma.project.count({ where: { userId: session.user.id, deletedAt: null } })
    if (sites > offer.websites) {
      return apiError('This plan does not cover all your websites. Choose a plan with more websites or contact support.', 409,
        { code: 'PLAN_CAPACITY_EXCEEDED' })
    }

    const price = await stripe.prices.retrieve(priceId, { expand: ['product'] })
    if (!matchesProPrice(price)) {
      return apiError('We could not confirm the monthly price for this plan. No payment was taken.', 503,
        { code: 'BILLING_PRICE_MISMATCH' })
    }

    if (!(await checkoutReadiness()).ok) {
      return apiError('Billing setup is incomplete. No payment was taken.', 503, { code: 'BILLING_NOT_READY' })
    }

    // Auto-apply the launch discount tier when the user holds a waitlist spot.
    // Discount codes are never customer-enterable: a user without a tier gets
    // no promotion codes at all, so the 500/500 caps cannot be burned manually.
    const tierDiscount = await tierCheckoutDiscounts(plan, session.user.id)
    if (tierDiscount && !tierDiscount.promotion_code) {
      return apiError('We could not apply your launch discount. No payment was taken.', 503,
        { code: 'DISCOUNT_NOT_READY' })
    }
    const { reviewedOffer } = parsed.data
    if (reviewedOffer !== undefined &&
        (reviewedOffer?.tier !== tierDiscount?.tier || reviewedOffer?.invoices !== tierDiscount?.invoices)) {
      return apiError(BILLING_PAGE_COPY.offerChanged, 409, { code: 'OFFER_CHANGED' })
    }
    const metadata: Record<string, string> = {
      userId: session.user.id,
      plan,
      offer: ACCOUNT_OFFER_VERSION,
      licensed_site_quantity: String(offer.websites),
    }
    if (tierDiscount) {
      metadata.discount_tier = String(tierDiscount.tier)
      metadata.discount_invoices = String(tierDiscount.invoices)
      metadata.discount_deadline = String(tierDiscount.deadline)
      metadata.promotion_id = tierDiscount.promotion_code
    }

    // Repeated submissions and concurrent tabs must converge on one customer and session.
    const customerId = customer ?? (await stripe.customers.create({
      email: session.user.email, metadata: { userId: session.user.id },
    }, { idempotencyKey: `customer:${session.user.id}` })).id
    if (!customer) {
      const claimed = await prisma.user.updateMany({
        where: { id: session.user.id, stripeCustomerId: null },
        data: { stripeCustomerId: customerId },
      })
      if (!claimed.count) return apiError('Checkout is already starting. Please retry.', 409)
    }
    metadata.priceId = priceId
    const successUrl = `${appUrl}/dashboard?upgraded=1&plan=${plan}`
    const cancelUrl = `${appUrl}/billing`
    const [last] = (await stripe.checkout.sessions.list({ customer: customerId, limit: 1 })).data
    if (last?.status === 'open' && last.mode === 'subscription') {
      if (last.metadata?.userId !== session.user.id) {
        return apiError(BILLING_PAGE_COPY.offerChanged, 409, { code: 'CHECKOUT_OWNER_MISMATCH' })
      }
      if (last.url && last.success_url === successUrl && last.cancel_url === cancelUrl &&
          last.metadata.discount_tier === metadata.discount_tier &&
          Object.entries(metadata).every(([key, value]) => last.metadata?.[key] === value) &&
          (!tierDiscount || last.expires_at <= tierDiscount.expiresAt)) {
        return NextResponse.json({ url: last.url })
      }
      await stripe.checkout.sessions.expire(last.id)
    }
    const checkoutSession = await stripe.checkout.sessions.create({
      mode: 'subscription',
      adaptive_pricing: { enabled: false },
      payment_method_types: ['card'],
      line_items: [{ price: priceId, quantity: 1 }],
      customer: customerId,
      billing_address_collection: 'required',
      automatic_tax: { enabled: true },
      customer_update: { address: 'auto', name: 'auto' },
      success_url: successUrl,
      cancel_url: cancelUrl,
      ...(tierDiscount?.promotion_code
        ? { discounts: [{ promotion_code: tierDiscount.promotion_code }], expires_at: tierDiscount.expiresAt }
        : {}),
      metadata,
      subscription_data: {
        metadata,
      },
    }, { idempotencyKey: `pro:${customerId}:${priceId}:${last?.id ?? 'first'}` })

    return NextResponse.json({ url: checkoutSession.url })
  } catch (error) {
    return handleRouteError(error, 'Could not start checkout')
  }
}
