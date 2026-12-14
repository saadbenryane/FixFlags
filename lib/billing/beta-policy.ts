/** Public launch policy, shared by server and client without billing secrets.
 * Changing this policy is an explicit commercial release, not a Stripe toggle.
 * Stored subscriptions and purchased allowances remain independent of beta access.
 */
export const OPEN_BETA_ACCESS = true

/** Pro is sold per account. Other offers remain closed to new purchases. */
function monthlyAccountOffer<const Dollars extends number, const Sites extends number>(dollars: Dollars, websites: Sites) {
  return { price: `$${dollars}`, period: '/month', amountMinor: dollars * 100, websites } as const
}

export const PRO_WATCH_INTERVALS = ['weekly'] as const
export const PRO_DEPLOY_CHECKS = 5
export const ACCOUNT_OFFER_VERSION = 'account-v1'

export const PLANNED_PAID_PRICING = {
  BUILDER: monthlyAccountOffer(29, 1),
  TEAM: monthlyAccountOffer(149, 5),
  AGENCY: monthlyAccountOffer(399, 25),
} as const

export const PLANNED_ADD_ON_PRICING = {
  extraWebsite: { price: '$19', unit: 'a month each' },
  extraChecks: { price: '$29', unit: 'per 1,000' },
} as const

/** Call only with a resolved account. Anonymous visitors retain claim boundaries. */
export function hasOpenBetaAccess(account: { role: string } | null | undefined): boolean {
  return OPEN_BETA_ACCESS && account != null
}
