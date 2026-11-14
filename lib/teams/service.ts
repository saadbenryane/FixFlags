import { Prisma, type TeamRole } from '@prisma/client'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { TEAM_ERRORS, TEAM_SETTINGS } from '@/lib/marketing/copy/teams'
import { TEAM_INVITATION_TTL_MS, TEAM_SEAT_LIMIT, teamRoleCanManage } from './permissions'

export class TeamError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409 | 429, readonly code: string) {
    super(message)
    this.name = 'TeamError'
  }
}

const notFound = () => new TeamError(TEAM_ERRORS.notFound, 404, 'TEAM_NOT_FOUND')
const forbidden = () => new TeamError(TEAM_ERRORS.forbidden, 403, 'TEAM_FORBIDDEN')

export const teamEmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email())
export const teamRoleSchema = z.enum(['ADMIN', 'MEMBER'])
export const teamNameSchema = z.string().trim().min(1).max(80)

export function normalizeTeamEmail(email: string): string | null {
  const parsed = teamEmailSchema.safeParse(email)
  return parsed.success ? parsed.data : null
}

export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** A 32-byte bearer token; only its SHA-256 hash is stored. */
function newInvitationToken() {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashInvitationToken(token) }
}

export function invitationTokenShape(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token)
}

type Tx = Prisma.TransactionClient

/** Lock the acting account so suspension and erasure serialize with team changes. */
async function lockActiveUser(tx: Tx, userId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string; email: string; emailVerified: boolean; name: string | null }>>`
    SELECT "id", "email", "emailVerified", "name" FROM "users"
    WHERE "id" = ${userId} AND "lifecycleStatus" = 'ACTIVE' FOR UPDATE`
  if (rows.length !== 1) throw new TeamError(TEAM_ERRORS.accountUnavailable, 403, 'ACCOUNT_UNAVAILABLE')
  return rows[0]
}

/** Lock the team row and resolve the actor's management role inside the same transaction. */
async function lockManagedTeam(tx: Tx, teamId: string, actorUserId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string; ownerUserId: string; name: string }>>`
    SELECT t."id", t."ownerUserId", t."name" FROM "teams" t
    JOIN "users" o ON o."id" = t."ownerUserId" AND o."lifecycleStatus" = 'ACTIVE'
    WHERE t."id" = ${teamId} FOR UPDATE OF t`
  const team = rows[0]
  if (!team) throw notFound()
  if (team.ownerUserId === actorUserId) return { team, actorRole: 'OWNER' as const }
  const membership = await tx.teamMembership.findUnique({
    where: { teamId_userId: { teamId, userId: actorUserId } }, select: { role: true },
  })
  if (!membership) throw notFound()
  if (!teamRoleCanManage(membership.role)) throw forbidden()
  return { team, actorRole: membership.role }
}

function transaction<T>(work: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10_000 })
}

/** The team anchored to this owner account, created on first use. */
export async function ensureOwnedTeam(ownerUserId: string, tx?: Tx) {
  const run = async (db: Tx) => {
    const owner = await lockActiveUser(db, ownerUserId)
    const existing = await db.team.findUnique({ where: { ownerUserId }, select: { id: true, name: true } })
    if (existing) return existing
    const ownerName = owner.name?.trim() || owner.email.split('@')[0]
    return db.team.create({ data: { ownerUserId, name: TEAM_SETTINGS.defaultName(ownerName).slice(0, 80) }, select: { id: true, name: true } })
  }
  return tx ? run(tx) : transaction(run)
}

export async function renameTeam(input: { teamId: string; actorUserId: string; name: string }) {
  const name = teamNameSchema.safeParse(input.name)
  if (!name.success) throw new TeamError(TEAM_ERRORS.invalidName, 400, 'INVALID_NAME')
  return transaction(async tx => {
    await lockActiveUser(tx, input.actorUserId)
    await lockManagedTeam(tx, input.teamId, input.actorUserId)
    return tx.team.update({ where: { id: input.teamId }, data: { name: name.data }, select: { id: true, name: true } })
  })
}

export type CreatedInvitation = {
  invitationId: string
  teamId: string
  teamName: string
  email: string
  role: TeamRole
  token: string
  expiresAt: Date
  inviterName: string
}

/**
 * Invite an address, or rotate the token of its existing pending invitation.
 * The previous link stops working because only the new hash is stored.
 */
export async function inviteToTeam(input: {
  actorUserId: string
  email: string
  role: TeamRole
  teamId?: string
  now?: Date
}): Promise<CreatedInvitation> {
  const email = normalizeTeamEmail(input.email)
  if (!email) throw new TeamError(TEAM_ERRORS.invalidEmail, 400, 'INVALID_EMAIL')
  const role = teamRoleSchema.safeParse(input.role)
  if (!role.success) throw new TeamError(TEAM_ERRORS.invalidRole, 400, 'INVALID_ROLE')
  const now = input.now ?? new Date()
  const { token, tokenHash } = newInvitationToken()
  const expiresAt = new Date(now.getTime() + TEAM_INVITATION_TTL_MS)

  return transaction(async tx => {
    const actor = await lockActiveUser(tx, input.actorUserId)
    const teamId = input.teamId ?? (await ensureOwnedTeam(input.actorUserId, tx)).id
    const { team } = await lockManagedTeam(tx, teamId, input.actorUserId)
    const owner = await tx.user.findUniqueOrThrow({ where: { id: team.ownerUserId }, select: { email: true } })
    if (owner.email.toLowerCase() === email) throw new TeamError(TEAM_ERRORS.selfInvite, 409, 'OWNER_EMAIL')
    const existingMember = await tx.teamMembership.findFirst({
      where: { teamId, user: { email: { equals: email, mode: 'insensitive' } } }, select: { id: true },
    })
    if (existingMember) throw new TeamError(TEAM_ERRORS.alreadyMember, 409, 'ALREADY_MEMBER')

    const pending = await tx.teamInvitation.findFirst({ where: { teamId, email, status: 'PENDING' }, select: { id: true } })
    if (!pending) {
      const [members, invitations] = await Promise.all([
        tx.teamMembership.count({ where: { teamId } }),
        tx.teamInvitation.count({ where: { teamId, status: 'PENDING', expiresAt: { gt: now } } }),
      ])
      // The owner occupies one seat.
      if (1 + members + invitations >= TEAM_SEAT_LIMIT)
        throw new TeamError(TEAM_ERRORS.seatLimit(TEAM_SEAT_LIMIT), 409, 'SEAT_LIMIT')
    }
    const data = { role: role.data, tokenHash, expiresAt, invitedByUserId: actor.id,
      emailSentAt: null, emailProviderId: null, emailError: null }
    // The team row lock serializes writers, so the partial unique index is a backstop.
    const invitation = pending
      ? await tx.teamInvitation.update({ where: { id: pending.id }, data, select: { id: true } })
      : await tx.teamInvitation.create({ data: { ...data, teamId, email }, select: { id: true } })
    return { invitationId: invitation.id, teamId, teamName: team.name, email, role: role.data, token, expiresAt,
      inviterName: actor.name?.trim() || actor.email }
  })
}

export async function recordInvitationEmail(invitationId: string, tokenHash: string,
  result: { providerId: string } | { error: string }) {
  await prisma.teamInvitation.updateMany({
    where: { id: invitationId, tokenHash, status: 'PENDING' },
    data: 'providerId' in result
      ? { emailSentAt: new Date(), emailProviderId: result.providerId, emailError: null }
      : { emailError: result.error.slice(0, 300) },
  })
}

export async function revokeInvitation(input: { actorUserId: string; invitationId: string }) {
  return transaction(async tx => {
    await lockActiveUser(tx, input.actorUserId)
    const invitation = await tx.teamInvitation.findUnique({ where: { id: input.invitationId }, select: { teamId: true } })
    if (!invitation) throw notFound()
    await lockManagedTeam(tx, invitation.teamId, input.actorUserId)
    const revoked = await tx.teamInvitation.updateMany({
      where: { id: input.invitationId, teamId: invitation.teamId, status: 'PENDING' },
      data: { status: 'REVOKED', respondedAt: new Date() },
    })
    if (!revoked.count) throw notFound()
  })
}

export type InvitationView =
  | { state: 'unavailable' }
  | { state: 'pending' | 'accepted'; invitationId: string; teamId: string; teamName: string; email: string; role: TeamRole;
      inviterName: string | null; expiresAt: Date }

/** Read an invitation by its bearer token for the join page. Expired, revoked,
 * declined and malformed tokens are indistinguishable to the caller. */
export async function loadInvitationByToken(token: string, now = new Date()): Promise<InvitationView> {
  if (!invitationTokenShape(token)) return { state: 'unavailable' }
  const invitation = await prisma.teamInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) },
    select: { id: true, teamId: true, email: true, role: true, status: true, expiresAt: true,
      team: { select: { name: true, owner: { select: { lifecycleStatus: true } } } },
      invitedBy: { select: { name: true, email: true } } },
  })
  if (!invitation || invitation.team.owner.lifecycleStatus !== 'ACTIVE') return { state: 'unavailable' }
  const base = { invitationId: invitation.id, teamId: invitation.teamId, teamName: invitation.team.name,
    email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt,
    inviterName: invitation.invitedBy ? invitation.invitedBy.name?.trim() || invitation.invitedBy.email : null }
  if (invitation.status === 'ACCEPTED') return { state: 'accepted', ...base }
  if (invitation.status !== 'PENDING' || invitation.expiresAt <= now) return { state: 'unavailable' }
  return { state: 'pending', ...base }
}

/**
 * Accept with the signed-in account. The account must be active and its verified
 * email must equal the invited address; possession of the link alone is not enough.
 */
export async function acceptInvitation(input: { token: string; userId: string; now?: Date }) {
  if (!invitationTokenShape(input.token)) throw notFound()
  const tokenHash = hashInvitationToken(input.token)
  const now = input.now ?? new Date()
  return transaction(async tx => {
    const user = await lockActiveUser(tx, input.userId)
    const rows = await tx.$queryRaw<Array<{ id: string; teamId: string; email: string; role: TeamRole; status: string;
      expiresAt: Date; invitedByUserId: string | null }>>`
      SELECT "id", "teamId", "email", "role"::text AS "role", "status"::text AS "status", "expiresAt", "invitedByUserId"
      FROM "team_invitations" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`
    const invitation = rows[0]
    if (!invitation) throw notFound()
    const team = await tx.team.findFirst({ where: { id: invitation.teamId, owner: { lifecycleStatus: 'ACTIVE' } },
      select: { id: true, name: true, ownerUserId: true } })
    if (!team) throw notFound()
    if (user.email.trim().toLowerCase() !== invitation.email) throw new TeamError(TEAM_ERRORS.notFound, 403, 'WRONG_ACCOUNT')
    if (!user.emailVerified) throw new TeamError(TEAM_ERRORS.notFound, 403, 'EMAIL_NOT_VERIFIED')
    if (team.ownerUserId === user.id) throw new TeamError(TEAM_ERRORS.selfInvite, 409, 'OWNER_EMAIL')
    const existing = await tx.teamMembership.findUnique({ where: { teamId_userId: { teamId: team.id, userId: user.id } }, select: { id: true } })
    if (invitation.status === 'ACCEPTED' && existing) return { teamId: team.id, teamName: team.name, alreadyMember: true }
    if (invitation.status !== 'PENDING' || invitation.expiresAt <= now) throw notFound()
    await tx.teamInvitation.update({ where: { id: invitation.id },
      data: { status: 'ACCEPTED', respondedAt: now, acceptedByUserId: user.id } })
    if (!existing) {
      await tx.teamMembership.create({ data: { teamId: team.id, userId: user.id, role: invitation.role as TeamRole,
        invitedByUserId: invitation.invitedByUserId } })
    }
    return { teamId: team.id, teamName: team.name, alreadyMember: Boolean(existing) }
  })
}

/** Declining needs only the bearer link: it can never grant access. */
export async function declineInvitation(input: { token: string; now?: Date }) {
  if (!invitationTokenShape(input.token)) throw notFound()
  const declined = await prisma.teamInvitation.updateMany({
    where: { tokenHash: hashInvitationToken(input.token), status: 'PENDING', expiresAt: { gt: input.now ?? new Date() } },
    data: { status: 'DECLINED', respondedAt: input.now ?? new Date() },
  })
  if (!declined.count) throw notFound()
}

/** Remove someone (owner or admin), or leave a team yourself. */
export async function removeMembership(input: { actorUserId: string; membershipId: string }) {
  return transaction(async tx => {
    await lockActiveUser(tx, input.actorUserId)
    const membership = await tx.teamMembership.findUnique({ where: { id: input.membershipId }, select: { teamId: true, userId: true } })
    if (!membership) throw notFound()
    if (membership.userId !== input.actorUserId) await lockManagedTeam(tx, membership.teamId, input.actorUserId)
    const removed = await tx.teamMembership.deleteMany({ where: { id: input.membershipId, teamId: membership.teamId } })
    if (!removed.count) throw notFound()
    return { teamId: membership.teamId, left: membership.userId === input.actorUserId }
  })
}

export async function changeMemberRole(input: { actorUserId: string; membershipId: string; role: TeamRole }) {
  const role = teamRoleSchema.safeParse(input.role)
  if (!role.success) throw new TeamError(TEAM_ERRORS.invalidRole, 400, 'INVALID_ROLE')
  return transaction(async tx => {
    await lockActiveUser(tx, input.actorUserId)
    const membership = await tx.teamMembership.findUnique({ where: { id: input.membershipId }, select: { teamId: true } })
    if (!membership) throw notFound()
    await lockManagedTeam(tx, membership.teamId, input.actorUserId)
    return tx.teamMembership.update({ where: { id: input.membershipId }, data: { role: role.data }, select: { id: true, role: true } })
  })
}

export type TeamPanel = {
  teamId: string | null
  name: string
  viewerRole: TeamRole | 'OWNER'
  /** The viewer's own membership on a team they do not own, for leaving it. */
  viewerMembershipId: string | null
  canManage: boolean
  owner: { userId: string; name: string; email: string }
  members: Array<{ membershipId: string; userId: string; name: string; email: string; role: TeamRole; joinedAt: string }>
  invitations: Array<{ invitationId: string; email: string; role: TeamRole; invitedAt: string; expired: boolean; emailSent: boolean }>
}

export type TeamSettings = {
  /** The viewer's own team (possibly not created yet), then teams they can manage. */
  managed: TeamPanel[]
  /** Teams the viewer belongs to without management permission. */
  memberOf: Array<{ membershipId: string; teamId: string; name: string; ownerName: string; role: TeamRole }>
}

function displayName(user: { name: string | null; email: string }) {
  return user.name?.trim() || user.email
}

export async function loadTeamSettings(userId: string, now = new Date()): Promise<TeamSettings> {
  const viewer = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, lifecycleStatus: true } })
  if (!viewer || viewer.lifecycleStatus !== 'ACTIVE') return { managed: [], memberOf: [] }
  const teamSelect = {
    id: true, name: true, ownerUserId: true,
    owner: { select: { id: true, name: true, email: true, lifecycleStatus: true } },
    memberships: { orderBy: { createdAt: 'asc' as const }, select: { id: true, role: true, createdAt: true,
      user: { select: { id: true, name: true, email: true } } } },
    invitations: { where: { status: 'PENDING' as const }, orderBy: { createdAt: 'desc' as const },
      select: { id: true, email: true, role: true, createdAt: true, updatedAt: true, expiresAt: true, emailSentAt: true } },
  }
  const [owned, memberships] = await Promise.all([
    prisma.team.findUnique({ where: { ownerUserId: userId }, select: teamSelect }),
    prisma.teamMembership.findMany({ where: { userId, team: { owner: { lifecycleStatus: 'ACTIVE' } } },
      orderBy: { createdAt: 'asc' }, select: { id: true, role: true, team: { select: teamSelect } } }),
  ])
  const panel = (team: NonNullable<typeof owned>, viewerRole: TeamRole | 'OWNER', viewerMembershipId: string | null = null): TeamPanel => ({
    teamId: team.id, name: team.name, viewerRole, viewerMembershipId, canManage: teamRoleCanManage(viewerRole),
    owner: { userId: team.owner.id, name: displayName(team.owner), email: team.owner.email },
    members: team.memberships.map(row => ({ membershipId: row.id, userId: row.user.id, name: displayName(row.user),
      email: row.user.email, role: row.role, joinedAt: row.createdAt.toISOString() })),
    invitations: team.invitations.map(row => ({ invitationId: row.id, email: row.email, role: row.role,
      invitedAt: row.updatedAt.toISOString(), expired: row.expiresAt <= now, emailSent: Boolean(row.emailSentAt) })),
  })
  const ownPanel: TeamPanel = owned ? panel(owned, 'OWNER') : {
    teamId: null, name: TEAM_SETTINGS.defaultName(viewer.name?.trim() || viewer.email.split('@')[0]),
    viewerRole: 'OWNER', viewerMembershipId: null, canManage: true, owner: { userId: viewer.id, name: displayName(viewer), email: viewer.email },
    members: [], invitations: [],
  }
  return {
    managed: [ownPanel, ...memberships.filter(row => teamRoleCanManage(row.role)).map(row => panel(row.team, row.role, row.id))],
    memberOf: memberships.filter(row => !teamRoleCanManage(row.role)).map(row => ({ membershipId: row.id, teamId: row.team.id,
      name: row.team.name, ownerName: displayName(row.team.owner), role: row.role })),
  }
}
