/** Public launch offer. Shared by plan copy and Stripe validation. */
export type DiscountTier = 1 | 2

export const TIER_1_CAP = 500

export const TIER_2_CAP = 1000

/** Percent off per tier. */
export const TIER_PERCENT: Record<DiscountTier, number> = { 1: 25, 2: 15 }

export const TIER_DURATION_MONTHS = 12
