import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/server'
import type { User } from '@prisma/client'
import { prisma } from '@/lib/db'
import { resolveSiteAccess } from '@/lib/sites/access'
import { siteCapabilityGrant } from '@/lib/teams/permissions'
import { resolveTeamSiteGrant, siteOwnerIdsForViewer } from '@/lib/teams/access'
import {
  acceptInvitation, changeMemberRole, declineInvitation, inviteToTeam, loadInvitationByToken,
  loadTeamSettings, removeMembership, revokeInvitation, TeamError,
} from '@/lib/teams/service'
import { registerSiteOutcomeTools } from '@/lib/mcp/tools/sites'

/**
 * Tenant isolation for teams in a disposable PostgreSQL database:
 *   TEAM_DB_REQUIRED=true DATABASE_URL=postgres://.../fixflags_team_test_<32 hex> npx vitest run lib/teams
 */
const run = process.env.TEAM_DB_REQUIRED === 'true' ? describe : describe.skip

run('team Site access in disposable PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8)
  const ids = { agency: `agency-${tag}`, client: `client-${tag}`, member: `member-${tag}`, admin: `admin-${tag}`, stranger: `stranger-${tag}` }
  const email = (id: string) => `${id}@team-fixture.test`
  let agencySite: string, clientSite: string

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^\/fixflags_team_test_[a-f0-9]{32}$/.test(url.pathname))
      throw new Error('Use a disposable fixflags_team_test_<hex> database')
    await prisma.user.createMany({ data: Object.values(ids).map(id => ({ id, email: email(id), name: id, emailVerified: true })) })
    agencySite = (await prisma.project.create({ data: { userId: ids.agency, name: 'Agency', url: 'https://agency.test/', canonicalHost: 'agency.test' } })).id
    clientSite = (await prisma.project.create({ data: { userId: ids.client, name: 'Client', url: 'https://client.test/', canonicalHost: 'client.test' } })).id
  })

  beforeEach(async () => {
    await prisma.team.deleteMany({ where: { ownerUserId: { in: Object.values(ids) } } })
    await prisma.user.updateMany({ where: { id: { in: Object.values(ids) } }, data: { lifecycleStatus: 'ACTIVE', emailVerified: true } })
    await prisma.project.update({ where: { id: agencySite }, data: { userId: ids.agency } })
  })

  afterAll(async () => {
    await prisma.project.deleteMany({ where: { id: { in: [agencySite, clientSite] } } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } })
    await prisma.$disconnect()
  })

  async function join(userId: string, role: 'ADMIN' | 'MEMBER' = 'MEMBER', inviter = ids.agency) {
    const invitation = await inviteToTeam({ actorUserId: inviter, email: email(userId), role })
    await acceptInvitation({ token: invitation.token, userId })
    return invitation
  }
  const access = (siteId: string, userId: string) => resolveSiteAccess(siteId, { userId })

  it('denies non-members every Site read before and after another team forms', async () => {
    expect(await access(agencySite, ids.stranger)).toEqual({ ok: false, reason: 'denied' })
    await join(ids.member)
    expect(await access(agencySite, ids.stranger)).toEqual({ ok: false, reason: 'denied' })
    // Membership in the agency's team never opens another owner's Site.
    expect(await access(clientSite, ids.member)).toEqual({ ok: false, reason: 'denied' })
    expect(await siteOwnerIdsForViewer(ids.stranger)).toEqual([ids.stranger])
  })

  it('grants a member bounded work on the owner’s Sites, executed under the owner', async () => {
    await join(ids.member)
    const decision = await access(agencySite, ids.member)
    expect(decision).toMatchObject({ ok: true, role: 'member', team: { teamRole: 'MEMBER' } })
    if (!decision.ok) throw new Error('expected access')
    expect(siteCapabilityGrant(decision, 'read_results', ids.member)).toMatchObject({ ok: true, actingUserId: ids.agency, actorUserId: ids.member })
    expect(siteCapabilityGrant(decision, 'run_checks', ids.member)).toMatchObject({ ok: true, actingUserId: ids.agency })
    expect(siteCapabilityGrant(decision, 'manage_site', ids.member)).toEqual({ ok: false, status: 403, reason: 'owner_only' })
    expect(await siteOwnerIdsForViewer(ids.member)).toEqual([ids.member, ids.agency])
  })

  it('requires the invited, verified address to accept', async () => {
    const invitation = await inviteToTeam({ actorUserId: ids.agency, email: email(ids.member).toUpperCase(), role: 'MEMBER' })
    expect(invitation.email).toBe(email(ids.member))
    await expect(acceptInvitation({ token: invitation.token, userId: ids.stranger })).rejects.toMatchObject({ code: 'WRONG_ACCOUNT' })
    await prisma.user.update({ where: { id: ids.member }, data: { emailVerified: false } })
    await expect(acceptInvitation({ token: invitation.token, userId: ids.member })).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' })
    await expect(acceptInvitation({ token: 'x'.repeat(43), userId: ids.member })).rejects.toBeInstanceOf(TeamError)
    expect(await access(agencySite, ids.member)).toEqual({ ok: false, reason: 'denied' })
    await prisma.user.update({ where: { id: ids.member }, data: { emailVerified: true } })
    await expect(acceptInvitation({ token: invitation.token, userId: ids.member })).resolves.toMatchObject({ alreadyMember: false })
    // A repeated accept is idempotent rather than a second membership.
    await expect(acceptInvitation({ token: invitation.token, userId: ids.member })).resolves.toMatchObject({ alreadyMember: true })
    expect(await prisma.teamMembership.count({ where: { userId: ids.member } })).toBe(1)
  })

  it('makes revoked, declined, expired and rotated links unusable', async () => {
    const revoked = await inviteToTeam({ actorUserId: ids.agency, email: email(ids.member), role: 'MEMBER' })
    await revokeInvitation({ actorUserId: ids.agency, invitationId: revoked.invitationId })
    expect(await loadInvitationByToken(revoked.token)).toEqual({ state: 'unavailable' })
    await expect(acceptInvitation({ token: revoked.token, userId: ids.member })).rejects.toMatchObject({ status: 404 })

    const first = await inviteToTeam({ actorUserId: ids.agency, email: email(ids.member), role: 'MEMBER' })
    const rotated = await inviteToTeam({ actorUserId: ids.agency, email: email(ids.member), role: 'ADMIN' })
    expect(rotated.invitationId).toBe(first.invitationId)
    expect(await loadInvitationByToken(first.token)).toEqual({ state: 'unavailable' })
    await declineInvitation({ token: rotated.token })
    await expect(acceptInvitation({ token: rotated.token, userId: ids.member })).rejects.toMatchObject({ status: 404 })

    const expired = await inviteToTeam({ actorUserId: ids.agency, email: email(ids.member), role: 'MEMBER', now: new Date(Date.now() - 8 * 86400_000) })
    expect(await loadInvitationByToken(expired.token)).toEqual({ state: 'unavailable' })
    await expect(acceptInvitation({ token: expired.token, userId: ids.member })).rejects.toMatchObject({ status: 404 })
    expect(await access(agencySite, ids.member)).toEqual({ ok: false, reason: 'denied' })
  })

  it('lets only the owner or an admin manage people', async () => {
    await join(ids.member)
    await join(ids.admin, 'ADMIN')
    const team = await prisma.team.findUniqueOrThrow({ where: { ownerUserId: ids.agency } })
    await expect(inviteToTeam({ actorUserId: ids.member, teamId: team.id, email: email(ids.stranger), role: 'ADMIN' })).rejects.toMatchObject({ status: 403 })
    await expect(inviteToTeam({ actorUserId: ids.stranger, teamId: team.id, email: email(ids.stranger), role: 'ADMIN' })).rejects.toMatchObject({ status: 404 })
    const pending = await inviteToTeam({ actorUserId: ids.admin, teamId: team.id, email: email(ids.stranger), role: 'MEMBER' })
    await expect(revokeInvitation({ actorUserId: ids.member, invitationId: pending.invitationId })).rejects.toMatchObject({ status: 403 })
    const member = await prisma.teamMembership.findFirstOrThrow({ where: { userId: ids.member, teamId: team.id } })
    await expect(changeMemberRole({ actorUserId: ids.member, membershipId: member.id, role: 'ADMIN' })).rejects.toMatchObject({ status: 403 })
    await expect(inviteToTeam({ actorUserId: ids.agency, email: email(ids.member), role: 'MEMBER' })).rejects.toMatchObject({ code: 'ALREADY_MEMBER' })
    await expect(inviteToTeam({ actorUserId: ids.admin, teamId: team.id, email: email(ids.agency), role: 'MEMBER' })).rejects.toMatchObject({ code: 'OWNER_EMAIL' })
    const settings = await loadTeamSettings(ids.admin)
    expect(settings.managed.map(panel => panel.viewerRole)).toEqual(['OWNER', 'ADMIN'])
    expect((await loadTeamSettings(ids.member)).memberOf).toHaveLength(1)
  })

  it('removes access immediately on removal, leaving, suspension and Site transfer', async () => {
    await join(ids.member)
    const membership = await prisma.teamMembership.findFirstOrThrow({ where: { userId: ids.member } })
    await expect(removeMembership({ actorUserId: ids.stranger, membershipId: membership.id })).rejects.toMatchObject({ status: 404 })
    await removeMembership({ actorUserId: ids.agency, membershipId: membership.id })
    expect(await access(agencySite, ids.member)).toEqual({ ok: false, reason: 'denied' })

    await join(ids.member)
    const again = await prisma.teamMembership.findFirstOrThrow({ where: { userId: ids.member } })
    await expect(removeMembership({ actorUserId: ids.member, membershipId: again.id })).resolves.toMatchObject({ left: true })
    expect(await access(agencySite, ids.member)).toEqual({ ok: false, reason: 'denied' })

    await join(ids.member)
    await prisma.user.update({ where: { id: ids.agency }, data: { lifecycleStatus: 'SUSPENDED' } })
    expect(await resolveTeamSiteGrant(ids.member, ids.agency)).toBeNull()
    expect(await access(agencySite, ids.member)).toEqual({ ok: false, reason: 'denied' })
    await prisma.user.update({ where: { id: ids.agency }, data: { lifecycleStatus: 'ACTIVE' } })
    expect(await access(agencySite, ids.member)).toMatchObject({ ok: true, role: 'member' })

    // The grant follows the current Site owner, so a transferred Site leaves the team.
    await prisma.project.update({ where: { id: agencySite }, data: { userId: ids.client } })
    expect(await access(agencySite, ids.member)).toEqual({ ok: false, reason: 'denied' })
  })

  it('keeps MCP tools inside the member’s teams', async () => {
    await join(ids.member)
    const handlers = new Map<string, (input: Record<string, unknown>) => Promise<{ structuredContent?: unknown; isError?: boolean }>>()
    const server = { registerTool: (name: string, _definition: unknown, handler: (input: Record<string, unknown>) => Promise<never>) => {
      handlers.set(name, handler)
    } } as unknown as McpServer
    const user = await prisma.user.findUniqueOrThrow({ where: { id: ids.member } }) as User
    registerSiteOutcomeTools(server, user)
    const call = (name: string, input: Record<string, unknown>) => {
      const handler = [...handlers].find(([registered]) => registered.endsWith(name))?.[1]
      if (!handler) throw new Error(`missing ${name}`)
      return handler(input)
    }
    const listed = await call('list_sites', {}) as { structuredContent: { sites: Array<{ siteId: string }> } }
    expect(listed.structuredContent.sites.map(site => site.siteId)).toEqual([agencySite])
    const foreignRun = await call('run', { siteId: clientSite, scope: 'site', idempotencyKey: 'team-isolation' })
    expect(foreignRun.isError).toBe(true)
    expect(await prisma.runRequest.count({ where: { projectId: clientSite } })).toBe(0)
    const foreignFlags = await call('list_flags', { siteId: clientSite })
    expect(foreignFlags.isError).toBe(true)
  })
})
