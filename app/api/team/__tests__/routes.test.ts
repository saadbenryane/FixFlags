import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ session: vi.fn(), accept: vi.fn(), decline: vi.fn(), invite: vi.fn(), send: vi.fn(), limit: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mocks.session } } }))
vi.mock('@/lib/security/rate-limit', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/security/rate-limit')>(), enforceRateLimit: mocks.limit, requestClientId: () => 'client' }))
vi.mock('@/lib/teams/service', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/teams/service')>(), acceptInvitation: mocks.accept, declineInvitation: mocks.decline, inviteToTeam: mocks.invite }))
vi.mock('@/lib/teams/invitation-email', () => ({ sendTeamInvitationEmail: mocks.send, invitationUrl: (token: string) => `https://app.test/join/${token}` }))

import { POST as join } from '../join/route'
import { POST as invite } from '../invitations/route'
import { TeamError } from '@/lib/teams/service'

const post = (body: unknown) => new Request('http://localhost/api/team', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const token = 'a'.repeat(43)

describe('team routes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.limit.mockResolvedValue(undefined)
  })

  it('lets a signed-out visitor decline but never accept', async () => {
    mocks.session.mockResolvedValue(null)
    expect((await join(post({ token, action: 'decline' }))).status).toBe(200)
    expect(mocks.decline).toHaveBeenCalledWith({ token })
    expect((await join(post({ token, action: 'accept' }))).status).toBe(401)
    expect(mocks.accept).not.toHaveBeenCalled()
  })

  it('accepts only for the signed-in account and keeps responses private', async () => {
    mocks.session.mockResolvedValue({ user: { id: 'member' } })
    mocks.accept.mockResolvedValue({ teamId: 'team', teamName: 'Agency', alreadyMember: false })
    const response = await join(post({ token, action: 'accept' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(mocks.accept).toHaveBeenCalledWith({ token, userId: 'member' })
    mocks.accept.mockRejectedValue(new TeamError('This team or person is no longer available.', 403, 'WRONG_ACCOUNT'))
    expect((await join(post({ token, action: 'accept' }))).status).toBe(403)
  })

  it('requires a session to invite and returns the link once', async () => {
    mocks.session.mockResolvedValue(null)
    expect((await invite(post({ email: 'new@agency.com' }))).status).toBe(401)
    expect(mocks.invite).not.toHaveBeenCalled()
    mocks.session.mockResolvedValue({ user: { id: 'owner' } })
    mocks.invite.mockResolvedValue({ invitationId: 'inv', teamId: 'team', email: 'new@agency.com', role: 'MEMBER', token, expiresAt: new Date(0) })
    mocks.send.mockResolvedValue({ sent: false, reason: 'Email delivery is not configured' })
    const response = await invite(post({ email: 'new@agency.com' }))
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ emailSent: false, link: `https://app.test/join/${token}` })
    expect(mocks.limit).toHaveBeenCalledWith(expect.objectContaining({ scope: 'team-invite', identifier: 'owner', onRedisDown: 'reject' }))
  })
})
