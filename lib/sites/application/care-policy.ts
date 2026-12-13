import { subscribedToMonitoring } from '@/lib/billing/monitoring-access'
import type { WatchInterval } from '@/lib/sites/watch-schedule'
import type { Plan, SubscriptionStatus } from '@prisma/client'
import { PLAN_DEFINITIONS, projectLimitForPlan } from '@/lib/billing/plans'

type CareUser = {
  role: string
  plan: Plan
  subscriptionStatus: SubscriptionStatus
}

export type SiteCarePolicy = {
  maxSites: number | null
  watchIntervals: Array<WatchInterval>
  targetedVerify: boolean
}

/**
 * A Session identity can carry a null plan before the account row is read, so
 * the derived cap has to survive a plan that is not in the plan definitions.
 * An unknown plan is treated as Free, which fails closed: the customer keeps
 * the Free cap instead of inheriting a paid one they never bought.
 */
function siteCapForPlan(plan: Plan): number | null {
  return projectLimitForPlan(plan in PLAN_DEFINITIONS ? plan : 'FREE')
}

/**
 * Product-level care policy for the session summary. Site commands additionally
 * resolve active grants and operator access from the account record.
 */
export function siteCarePolicy(user: CareUser): SiteCarePolicy {
  const watchIntervals: WatchInterval[] = subscribedToMonitoring(user) ? ['weekly', 'daily', 'hourly', 'custom'] : []
  if (user.role === 'admin') {
    return { maxSites: null, watchIntervals, targetedVerify: true }
  }
  const revoked = ['PAST_DUE', 'CANCELED', 'UNPAID'].includes(user.subscriptionStatus)
  const effectivePlan: Plan = revoked ? 'FREE' : user.plan
  return {
    maxSites: siteCapForPlan(effectivePlan),
    watchIntervals,
    targetedVerify: true,
  }
}
