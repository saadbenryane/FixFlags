import type { User } from '@prisma/client'

/** Beta access, staff permissions and scan credits never authorize inference. */
export function hasPaidModelAccess(account: Pick<User, 'plan' | 'subscriptionStatus'> | null | undefined): boolean {
  return account?.subscriptionStatus === 'ACTIVE' && (account.plan === 'BUILDER' || account.plan === 'TEAM')
}

export const modelAccountSelect = { plan: true, subscriptionStatus: true, lifecycleStatus: true } as const

export function canSpendOnModels(account: Pick<User, keyof typeof modelAccountSelect> | null | undefined): boolean {
  return account?.lifecycleStatus === 'ACTIVE' && hasPaidModelAccess(account)
}
