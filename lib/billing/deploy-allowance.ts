import type { Prisma, RunRequest, User } from '@prisma/client'
import { PRO_DEPLOY_CHECKS } from './beta-policy'

// Called inside audit admission after locking the owner and checking for replay.
// Count across websites so replacing the saved website cannot reset the allowance.
export async function deployAllowanceReached(
  tx: Pick<Prisma.TransactionClient, 'runRequest'>,
  account: Pick<User, 'id' | 'plan' | 'accountPricedSubscription' | 'usagePeriodStart'>,
  source?: RunRequest['source'],
) {
  if ((source !== 'DEPLOYMENT' && source !== 'INTEGRATION') ||
      account.plan !== 'BUILDER' || !account.accountPricedSubscription) return false
  if (!account.usagePeriodStart) return true
  const used = await tx.runRequest.count({ where: {
    requestedByUserId: account.id, source: { in: ['DEPLOYMENT', 'INTEGRATION'] },
    requestedAt: { gte: account.usagePeriodStart },
  } })
  return used >= PRO_DEPLOY_CHECKS
}
