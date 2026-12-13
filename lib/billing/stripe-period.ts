import type Stripe from 'stripe'
import { planFromPriceId } from './plans'

type Period = { current_period_start?: number; current_period_end?: number }

// Stripe moved periods to subscription items in Basil. Only the plan line
// determines the review allowance, even when other items have different dates.
export function stripePeriod(subscription: Stripe.Subscription) {
  const item = subscription.items.data.find(line => planFromPriceId(line.price.id)) ??
    (subscription.items.data.length === 1 ? subscription.items.data[0] : undefined)
  const line = item as Period | undefined
  const legacy = subscription as Period
  const start = line?.current_period_start ?? legacy.current_period_start
  const end = line?.current_period_end ?? legacy.current_period_end
  return { start: start ? new Date(start * 1000) : null, end: end ? new Date(end * 1000) : null }
}
