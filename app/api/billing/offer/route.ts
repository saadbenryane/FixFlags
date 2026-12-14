import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { isAdminUser } from '@/lib/auth/permissions'
import { checkoutReadiness } from '@/lib/billing/checkout-readiness'
import { isPaidOpenServer } from '@/lib/billing/paid-open'
import { hasPlanAccessGranted } from '@/lib/billing/waitlist'
import { loadSiteCapacity } from '@/lib/billing/product-capacity'
import { tierCheckoutDiscounts } from '@/lib/billing/discount-tiers'
import { ACCOUNT_OFFER_VERSION } from '@/lib/billing/beta-policy'
import { recordSiteLifecycleEvent } from '@/lib/analytics/site-events'
import { getAppUrl } from '@/lib/get-app-url'
import { prisma } from '@/lib/db'
import { enforceRateLimit } from '@/lib/security/rate-limit'
import { handleRouteError } from '@/lib/api/errors'

export async function POST(req: NextRequest) {
  const done = () => new NextResponse(null, { status: 204 })
  if (req.headers.get('origin') !== new URL(getAppUrl()).origin) return new NextResponse(null, { status: 403 })
  if (!isPaidOpenServer() || !process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_')) return done()
  try {
    const userId = (await auth.api.getSession({ headers: req.headers }))?.user.id
    if (!userId) return new NextResponse(null, { status: 401 })
    await enforceRateLimit({ scope: 'offer-view', identifier: userId, onRedisDown: 'reject', limit: 10, windowSeconds: 60 })
    const owner = await prisma.user.findFirst({ where: { id: userId, lifecycleStatus: 'ACTIVE',
      stripeSubscriptionId: null, plan: 'FREE', entitlementGrants: { none: { revokedAt: null, expiresAt: { gt: new Date() } } } },
      select: { id: true, role: true } })
    if (!owner || isAdminUser(owner) || !await hasPlanAccessGranted(userId, 'BUILDER')) return done()
    if ((await loadSiteCapacity(userId)).used > 1) return done()
    const discount = await tierCheckoutDiscounts('BUILDER', userId)
    if ((discount && !discount.promotion_code) || !(await checkoutReadiness()).ok) return done()
    await recordSiteLifecycleEvent({ name: 'pro_offer_viewed', idempotencyKey: `pro_offer_viewed:${ACCOUNT_OFFER_VERSION}:${userId}`,
      userId, properties: { offer: ACCOUNT_OFFER_VERSION, tier: discount?.tier ?? 0 } })
    return done()
  } catch (error) { return handleRouteError(error) }
}
