import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ session: vi.fn(), resolve: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mocks.session } } }))
vi.mock('@/lib/audit/usage', () => ({ readClaimedAnonymousIds: async () => [] }))
vi.mock('@/lib/sites/visitor-identity', () => ({ peekVisitorKey: async () => '' }))
vi.mock('@/lib/sites/access', () => ({ resolveSiteAccess: mocks.resolve, siteAccessHttpStatus: () => 404 }))

import { requireSiteCapability, requireSiteOwner } from '@/lib/sites/request-access'

const site = { siteId: 'site', kind: 'project', projectId: 'project', userId: 'owner' }

describe('team members at the Site request boundary', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.session.mockResolvedValue({ user: { id: 'member' } })
    mocks.resolve.mockResolvedValue({ ok: true, site, role: 'member', authenticated: true, team: { teamId: 'team', teamRole: 'ADMIN' } })
  })

  it('keeps owner-only routes closed to every member, including team admins', async () => {
    await expect(requireSiteOwner('site')).resolves.toMatchObject({ ok: false, status: 403 })
    await expect(requireSiteCapability('site', 'manage_site')).resolves.toMatchObject({ ok: false, status: 403 })
  })

  it('opens member capabilities under the Site owner’s authority', async () => {
    await expect(requireSiteCapability('site', 'read_results')).resolves.toMatchObject({
      ok: true, projectId: 'project', actingUserId: 'owner', actorUserId: 'member', decision: { role: 'member' } })
    await expect(requireSiteCapability('site', 'run_checks')).resolves.toMatchObject({ ok: true, actingUserId: 'owner' })
  })

  it('does not reveal a Site to a non-member', async () => {
    mocks.resolve.mockResolvedValue({ ok: false, reason: 'denied' })
    await expect(requireSiteCapability('site', 'read_results')).resolves.toMatchObject({ ok: false, status: 404 })
  })
})
