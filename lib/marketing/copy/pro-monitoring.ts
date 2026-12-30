import { TIER_1_CAP, TIER_2_CAP, TIER_DURATION_MONTHS, TIER_PERCENT } from '@/lib/billing/launch-terms'
import { PLANNED_PAID_PRICING, PRO_DEPLOY_CHECKS } from '@/lib/billing/beta-policy'
import { isPaidOpenClient } from '@/lib/billing/paid-open'

const plan = PLANNED_PAID_PRICING.BUILDER
const available = isPaidOpenClient()

/** Pricing and the saved website share one offer. Buying Pro still requires a separate opt-in to monitoring. */
export const PRO_MONITORING = {
  ...plan,
  available,
  priceLabel: available ? 'USD per month, plus applicable tax' : 'USD per month at launch',
  priceLine: available ? `Pro · ${plan.price} USD/month plus applicable tax` : `Pro · ${plan.price} USD/month at launch`,
  status: available ? 'Available now' : 'Early access',
  href: available ? '/billing' : '/waitlist/pro',
  pricingAction: available ? 'Get Pro' : 'Get early access',
  websiteAction: available ? 'Get Pro' : 'Get early access',
  summary: 'If a link breaks, get an email showing the affected page and what to check next.',
  launchNote: 'No card required. You decide whether to subscribe.',
  launchTerms: `The first ${TIER_1_CAP} Pro signups get ${TIER_PERCENT[1]}% off. The next ${TIER_2_CAP - TIER_1_CAP} get ${TIER_PERCENT[2]}% off. Both offers end ${TIER_DURATION_MONTHS} months after Pro launches.`,
  launchLabel: 'Early pricing',
  launchTermsLink: 'Offer terms',
  weekly: 'Weekly website checks',
  deploys: `${PRO_DEPLOY_CHECKS} deploy or integration checks per billing month`,
  uptime: 'Uptime checks every 10 minutes',
  alerts: 'Problem and recovery emails',
  details: 'Compare plans',
} as const

export const PRO_FEATURE_KEYS = ['deploys', 'weekly', 'alerts', 'uptime'] as const
export const PRO_FEATURES = PRO_FEATURE_KEYS.map(key => PRO_MONITORING[key])
