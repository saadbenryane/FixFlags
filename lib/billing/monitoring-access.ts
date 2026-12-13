import type { EntitlementGrant, User } from '@prisma/client'

type PaidGrant = Pick<EntitlementGrant, 'plan' | 'expiresAt' | 'revokedAt'>
type Account = Pick<User, 'plan' | 'subscriptionStatus'>

export function subscribedToMonitoring(account: Account) {
  return (account.plan === 'BUILDER' || account.plan === 'TEAM') &&
    (account.subscriptionStatus === 'ACTIVE' || account.subscriptionStatus === 'TRIALING')
}

/** Manual beta access, staff roles and cadence-only grants never fund recurring work. */
export function monitoringAccess(account: Account, grants: readonly PaidGrant[], now: Date) {
  return subscribedToMonitoring(account) || grants.some(grant =>
    (grant.plan === 'BUILDER' || grant.plan === 'TEAM') && grant.revokedAt === null && grant.expiresAt > now)
}
