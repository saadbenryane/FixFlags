import type { Prisma, TeamRole } from '@prisma/client'
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/db'

export type TeamSiteGrant = { teamId: string; teamRole: TeamRole }

type Db = Prisma.TransactionClient | typeof prisma

/**
 * Whether `memberUserId` may work on Sites owned by `ownerUserId` through a
 * team. Both accounts must be active. A Site transferred to another owner leaves
 * the team automatically because the grant is read from the current owner.
 */
export async function resolveTeamSiteGrant(
  memberUserId: string,
  ownerUserId: string,
  db: Db = prisma,
): Promise<TeamSiteGrant | null> {
  if (!memberUserId || !ownerUserId || memberUserId === ownerUserId) return null
  const membership = await db.teamMembership.findFirst({
    where: {
      userId: memberUserId,
      user: { lifecycleStatus: 'ACTIVE' },
      team: { ownerUserId, owner: { lifecycleStatus: 'ACTIVE' } },
    },
    select: { teamId: true, role: true },
  })
  return membership ? { teamId: membership.teamId, teamRole: membership.role } : null
}

/** Owner accounts whose Sites this active account can open through a team. */
export async function teamSiteOwnerIds(memberUserId: string, db: Db = prisma): Promise<string[]> {
  const rows = await db.teamMembership.findMany({
    where: { userId: memberUserId, user: { lifecycleStatus: 'ACTIVE' }, team: { owner: { lifecycleStatus: 'ACTIVE' } } },
    select: { team: { select: { ownerUserId: true } } },
  })
  return [...new Set(rows.map(row => row.team.ownerUserId))]
}

/** Every account whose Sites appear for this viewer: their own, then their teams'. */
export async function siteOwnerIdsForViewer(userId: string, db: Db = prisma): Promise<string[]> {
  return [userId, ...(await teamSiteOwnerIds(userId, db)).filter(id => id !== userId)]
}

/**
 * Member commands borrow the owner's idempotency namespace. Prefixing the key
 * with a digest of the acting member keeps two people's retries from replaying
 * each other's request. The owner's own keys are unchanged.
 */
export function actorScopedIdempotencyKey(actorUserId: string, ownerUserId: string, key: string | undefined) {
  if (!key || actorUserId === ownerUserId) return key
  const actor = createHash('sha256').update(actorUserId).digest('hex').slice(0, 16)
  return `team-${actor}-${key}`
}
