import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ session: vi.fn(), access: vi.fn(), run: vi.fn(), read: vi.fn(), save: vi.fn(), remove: vi.fn(),
  command: vi.fn(), flag: vi.fn(), home: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mocks.session } } }))
vi.mock('@/lib/sites/request-access', () => ({ requireSiteAccess: mocks.access }))
vi.mock('@/lib/sites/application/run-requests', () => ({ requestSiteRun: mocks.run, getOwnedRun: mocks.read }))
vi.mock('@/lib/sites/application/settings-commands', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/sites/application/settings-commands')>(), saveSiteSettings: mocks.save, removeSite: mocks.remove }))
vi.mock('@/lib/sites/application/commands', () => ({ executeSiteCommand: mocks.command }))
vi.mock('@/lib/sites/application/queries', () => ({ loadSiteBoardFlag: mocks.flag, loadSiteHome: mocks.home }))

import { POST as startRun } from '../runs/route'
import { GET as readRun } from '../runs/[runId]/route'
import { PATCH as saveSettings } from '../settings/route'
import { DELETE as removeSiteRoute } from '../route'
import { POST as verifyFlag } from '../flags/[flagId]/verify/route'

const site = { siteId: 'site', kind: 'project', projectId: 'project', userId: 'owner' }
const json = (method: string, body: unknown, headers: Record<string, string> = {}) => new NextRequest('http://localhost/api/sites/site', {
  method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

describe('team members on Site routes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.session.mockResolvedValue({ user: { id: 'member' } })
    mocks.access.mockResolvedValue({ ok: true, decision: { role: 'member', authenticated: true, site, team: { teamId: 'team', teamRole: 'ADMIN' } } })
    mocks.run.mockResolvedValue({ runId: 'run', auditId: 'audit', outcomeIds: [], reused: false })
    mocks.read.mockResolvedValue({ id: 'run' })
    mocks.flag.mockResolvedValue({ flag: { id: 'flag' } })
    mocks.command.mockResolvedValue({ ok: true, runId: 'run' })
  })

  it('starts a check under the owner’s authority with a retry key scoped to the member', async () => {
    const response = await startRun(json('POST', { scope: 'site' }, { 'idempotency-key': 'member-key-1' }), { params: Promise.resolve({ siteId: 'site' }) })
    expect(response.status).toBe(202)
    expect(mocks.run).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project', userId: 'owner',
      idempotencyKey: expect.stringMatching(/^team-[a-f0-9]{16}-member-key-1$/) }))
  })

  it('reads run status and verifies a fix through the owner', async () => {
    expect((await readRun(new Request('http://localhost'), { params: Promise.resolve({ siteId: 'site', runId: 'run' }) })).status).toBe(200)
    expect(mocks.read).toHaveBeenCalledWith('owner', 'run', 'project')
    expect((await verifyFlag(json('POST', {}), { params: Promise.resolve({ siteId: 'site', flagId: 'flag' }) })).status).toBe(202)
    expect(mocks.command).toHaveBeenCalledWith(expect.objectContaining({ type: 'VERIFY_FLAG', userId: 'owner' }))
  })

  it('keeps settings and removal owner-only, even for a team admin', async () => {
    expect((await saveSettings(json('PATCH', { notificationLevel: 'ALL' }), { params: Promise.resolve({ siteId: 'site' }) })).status).toBe(403)
    expect((await removeSiteRoute(json('DELETE', {}), { params: Promise.resolve({ siteId: 'site' }) })).status).toBe(403)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.remove).not.toHaveBeenCalled()
  })

  it('reveals nothing and starts nothing for a non-member', async () => {
    mocks.access.mockResolvedValue({ ok: false, status: 404, message: 'Site not found' })
    expect((await startRun(json('POST', { scope: 'site' }, { 'idempotency-key': 'stranger-key' }), { params: Promise.resolve({ siteId: 'site' }) })).status).toBe(404)
    expect((await readRun(new Request('http://localhost'), { params: Promise.resolve({ siteId: 'site', runId: 'run' }) })).status).toBe(404)
    expect((await verifyFlag(json('POST', {}), { params: Promise.resolve({ siteId: 'site', flagId: 'flag' }) })).status).toBe(404)
    expect(mocks.run).not.toHaveBeenCalled()
    expect(mocks.read).not.toHaveBeenCalled()
    expect(mocks.command).not.toHaveBeenCalled()
  })
})
