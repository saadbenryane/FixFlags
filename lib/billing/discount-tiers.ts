import type Stripe from 'stripe'
import { getStripe } from '@/lib/stripe'
import { prisma } from '@/lib/db'
import { isPaidOpenServer } from '@/lib/billing/paid-open'

/**
 * Launch discount tiers. Replaces the retired 40% founder offer.
 *
 * Tiers are a snapshot AT JOIN TIME, assigned by join order per plan:
 * - positions 1..500   -> tier 1 (25% off)
 * - positions 501..1000 -> tier 2 (15% off)
 * - positions 1001+    -> no tier (list price)
 *
 * Assignment is burst-safe (see lib/billing/waitlist.ts): a Postgres advisory
 * lock per plan serializes concurrent joins so a Product Hunt burst can never
 * overshoot the 500/500 caps.
 *
 * The discount window is "12 months from plan release", configured with
 * PLAN_RELEASE_DATE (unset or invalid -> no discount window). Stripe promotion
 * codes get `redeem_by = PLAN_RELEASE_DATE + 12 months`; see docs/stripe-setup.md.
 */

import { TIER_1_CAP, TIER_2_CAP, TIER_DURATION_MONTHS, TIER_PERCENT, type DiscountTier } from './launch-terms'
export { TIER_1_CAP, TIER_2_CAP, TIER_DURATION_MONTHS, TIER_PERCENT, type DiscountTier } from './launch-terms'

export type TierCheckoutPlan = 'BUILDER' | 'TEAM'

export const DEFAULT_WAITLIST_CAMPAIGN = 'waitlist_launch_2026'

/** Tier for a 1-indexed join position per plan, or null when past both caps. */
export function discountTierForPosition(position: number): DiscountTier | null {
  if (position <= TIER_1_CAP) return 1
  if (position <= TIER_2_CAP) return 2
  return null
}

const TIER_PROMOTION_ENV: Record<DiscountTier, Record<TierCheckoutPlan, string>> = {
  1: {
    BUILDER: 'STRIPE_TIER1_PRO_PROMOTION_ID',
    TEAM: 'STRIPE_TIER1_STUDIO_PROMOTION_ID',
  },
  2: {
    BUILDER: 'STRIPE_TIER2_PRO_PROMOTION_ID',
    TEAM: 'STRIPE_TIER2_STUDIO_PROMOTION_ID',
  },
}

export function tierPromotionIdForPlan(
  tier: DiscountTier,
  plan: TierCheckoutPlan
): string | undefined {
  const key = TIER_PROMOTION_ENV[tier][plan]
  const value = process.env[key]
  return value && value.length > 0 ? value : undefined
}

/**
 * PLAN_RELEASE_DATE as an ISO date (e.g. "2026-09-01"). Unset or invalid
 * values yield null, which disables the discount window entirely.
 */
export function getPlanReleaseDate(): Date | null {
  const raw = process.env.PLAN_RELEASE_DATE
  if (!raw) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

export function addMonths(date: Date, months: number): Date {
  const result = new Date(date)
  // A promotion expires at the same UTC instant regardless of the host timezone.
  const day = result.getUTCDate()
  result.setUTCMonth(result.getUTCMonth() + months + 1, 0)
  result.setUTCDate(Math.min(day, result.getUTCDate()))
  return result
}

/**
 * The discount window is active when PLAN_RELEASE_DATE is set and `now` is
 * between release and release + 12 months. The same window is enforced on the
 * Stripe side with `redeem_by` on each tier promotion code; this check is the
 * app-side guard so a misconfigured code never discounts after the window.
 */
export function isDiscountWindowActive(now: Date = new Date()): boolean {
  const release = getPlanReleaseDate()
  if (!release) return false
  if (now < release) return false
  return now < addMonths(release, TIER_DURATION_MONTHS)
}

/** Unix seconds for Stripe `redeem_by`: release + 12 months. */
export function tierPromoRedeemBy(): number | null {
  const release = getPlanReleaseDate()
  if (!release) return null
  return Math.floor(addMonths(release, TIER_DURATION_MONTHS).getTime() / 1000)
}

export function tierLabel(tier: DiscountTier): string {
  return `${TIER_PERCENT[tier]}% off`
}

// Stripe counts monthly invoices from redemption. The Terms use one absolute
// launch anniversary. Never use a fresh year of discounts for a late signup.
export function discountedInvoices(start: Date, deadline: Date): number {
  let count = 0
  while (count < TIER_DURATION_MONTHS && addMonths(start, count) < deadline) count++
  return count
}

export function matchesLaunchPromotion(promotion: Stripe.PromotionCode, tier: DiscountTier, invoices: number, deadline: number) {
  const coupon = promotion.coupon
  if (!promotion.active || !coupon?.valid || coupon.percent_off !== TIER_PERCENT[tier] ||
      promotion.customer || promotion.restrictions.minimum_amount || promotion.restrictions.first_time_transaction) return false
  const duration = coupon.duration === 'once' ? 1 : coupon.duration === 'repeating' ? coupon.duration_in_months : null
  return duration === invoices && Math.min(promotion.expires_at ?? Infinity, coupon.redeem_by ?? Infinity) === deadline
}

type LaunchDiscount = { tier: DiscountTier; promotion_code: null } |
  { tier: DiscountTier; promotion_code: string; invoices: number; deadline: number; expiresAt: number }

/**
 * Auto-apply the tier discount at checkout. Eligibility:
 * paid is open, the discount window is active, the user has a waitlist entry
 * for the plan with a tier, and the tier's Stripe promotion is configured.
 */
export async function tierCheckoutDiscounts(
  plan: TierCheckoutPlan,
  userId: string
): Promise<LaunchDiscount | null> {
  if (!isPaidOpenServer()) return null
  const release = getPlanReleaseDate()
  if (release && Date.now() >= addMonths(release, TIER_DURATION_MONTHS).getTime()) return null
  const entry = await prisma.paidPlanWaitlistEntry.findUnique({
    where: { userId_plan: { userId, plan } },
    select: { discountTier: true },
  })
  const tier = entry?.discountTier
  if (tier !== 1 && tier !== 2) return null
  return resolveTierPromotion(plan, tier, new Date())
}

/** Inspect the applicable billing window without creating a customer or a checkout. */
export async function resolveTierPromotion(plan: TierCheckoutPlan, tier: DiscountTier, now: Date): Promise<LaunchDiscount> {
  const pending = { tier, promotion_code: null } as const
  const deadline = tierPromoRedeemBy()
  if (!deadline || !isDiscountWindowActive(now)) return pending
  const end = new Date(deadline * 1000)
  const invoices = discountedInvoices(now, end)
  // Use a stable expiry across retries and keep every possible redemption
  // in the same invoice window. Stripe requires at least 30 minutes.
  const expiresAt = Math.floor(now.getTime() / 3600000) * 3600 + 7200
  let expiry = expiresAt
  while (expiry > now.getTime() / 1000 + 31 * 60 && discountedInvoices(new Date(expiry * 1000), end) !== invoices) {
    expiry -= 60
  }
  if (expiry <= now.getTime() / 1000 + 31 * 60) return pending
  const promotionId = process.env[`${TIER_PROMOTION_ENV[tier][plan]}_${invoices}M`] ?? tierPromotionIdForPlan(tier, plan)
  if (!promotionId) return pending
  const promotion = await getStripe().promotionCodes.retrieve(promotionId).catch(() => null)
  if (!promotion || !matchesLaunchPromotion(promotion, tier, invoices, deadline)) return pending
  return { tier, promotion_code: promotionId, invoices, deadline, expiresAt: expiry }
}
