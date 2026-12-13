import { Prisma } from '@prisma/client'

export const monitoringAccountSelect = {
  id: true, lifecycleStatus: true, plan: true, subscriptionStatus: true,
  entitlementGrants: { where: { revokedAt: null, plan: { in: ['BUILDER', 'TEAM'] } },
    select: { plan: true, revokedAt: true, expiresAt: true } },
} satisfies Prisma.UserSelect

export function monitoringAccountWhere(now: Date): Prisma.UserWhereInput {
  return { lifecycleStatus: 'ACTIVE', OR: [
    { plan: { in: ['BUILDER', 'TEAM'] }, subscriptionStatus: { in: ['ACTIVE', 'TRIALING'] } },
    { entitlementGrants: { some: { plan: { in: ['BUILDER', 'TEAM'] }, revokedAt: null, expiresAt: { gt: now } } } },
  ] }
}

/** SQL selectors join the current owner as u. Apply before LIMIT to avoid starvation. */
export function monitoringAccountSql(now: Date) {
  return Prisma.sql`(u."lifecycleStatus" = 'ACTIVE' AND (
    (u.plan IN ('BUILDER','TEAM') AND u."subscriptionStatus" IN ('ACTIVE','TRIALING'))
    OR EXISTS (SELECT 1 FROM entitlement_grants g WHERE g."userId" = u.id
      AND g.plan IN ('BUILDER','TEAM') AND g."revokedAt" IS NULL AND g."expiresAt" > ${now})
  ))`
}
