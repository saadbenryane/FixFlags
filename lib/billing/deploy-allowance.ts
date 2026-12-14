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
  return (await deployUsage(tx, account.id, account.usagePeriodStart)).remaining === 0
}

export async function deployUsage(tx: Pick<Prisma.TransactionClient, 'runRequest'>, userId: string, start: Date) {
  const used = await tx.runRequest.count({ where: {
    requestedByUserId: userId, source: { in: ['DEPLOYMENT', 'INTEGRATION'] },
    requestedAt: { gte: start },
    OR: [{ errorCode: null }, { errorCode: { not: 'MONITORING_ACCESS_ENDED' } }],
  } })
  return { used, limit: PRO_DEPLOY_CHECKS, remaining: Math.max(0, PRO_DEPLOY_CHECKS - used) }
}
