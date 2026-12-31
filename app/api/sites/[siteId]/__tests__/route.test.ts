import { beforeEach, expect, it, vi } from 'vitest'
import { siteViewFixture } from '@/lib/sites/__tests__/site-view-fixture'
import { SITE_PREVIEW_VERSION, SITE_PREVIEW_VERSION_HEADER } from '@/lib/sites/results-gate-contract'

const mocks = vi.hoisted(() => ({ access: vi.fn(), home: vi.fn(), owner: vi.fn(), gate: vi.fn() }))
vi.mock('@/lib/sites/request-access', () => ({ requireSiteAccess: mocks.access }))
vi.mock('@/lib/sites/application/queries', () => ({ loadSiteHome: mocks.home }))
vi.mock('@/lib/sites/application/results-gate', () => ({ loadSiteResultsGate: mocks.gate }))
vi.mock('@/lib/db', () => ({ prisma: { project: { findFirst: mocks.owner } } }))
vi.mock('@/lib/sites/application/settings-commands', () => ({ removeSite: vi.fn(), siteRemovalSchema: { safeParse: vi.fn() } }))
import { GET } from '../route'

const context = { params: Promise.resolve({ siteId: 'request-alias' }) }
const request = (query = '?scope=identity') => new Request(`http://localhost/api/sites/request-alias${query}`)
beforeEach(() => {
  vi.clearAllMocks()
  const site = { ...siteViewFixture().site, url: 'https://www.example.com/private/path?token=excluded' }
  mocks.access.mockResolvedValue({ ok: true, decision: { site, role: 'owner', authenticated: true } })
  mocks.owner.mockResolvedValue({ id: site.projectId })
  mocks.home.mockResolvedValue({ marker: 'full-view' })
})

it('returns only authorized identity without loading the Site board or exposing its URL, evidence, or settings', async () => {
  const response = await GET(request(), context)
  expect(await response.json()).toEqual({ siteId: 'request-alias', hostname: 'example.com' })
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(mocks.home).not.toHaveBeenCalled()
  expect(mocks.owner).toHaveBeenCalledTimes(2)
})

it('retains signed provisional access without requiring an owned project or creating one', async () => {
  mocks.access.mockResolvedValue({ ok: true, decision: { role: 'provisional_session', site: {
    ...siteViewFixture().site, kind: 'provisional', projectId: null, userId: null, url: 'https://preview.example/path',
  } } })
  const response = await GET(request(), context)
  expect(await response.json()).toEqual({ siteId: 'request-alias', hostname: 'preview.example' })
  expect(mocks.owner).not.toHaveBeenCalled()
  expect(mocks.home).not.toHaveBeenCalled()
})

it.each(['', '?scope=preview'])('gives the starting visitor progress through the authorized read (%s)', async query => {
  const site = { ...siteViewFixture().site, kind: 'provisional', projectId: null, userId: null, url: 'https://preview.example/path' }
  mocks.access.mockResolvedValue({ ok: true, decision: { role: 'provisional_session', authenticated: false, site } })
  mocks.gate.mockResolvedValue({ kind: 'results_gate', siteId: 'request-alias', host: 'preview.example', state: 'ready', stage: 3, continuation: 'sign_in' })
  const response = await GET(request(query), context)
  expect(await response.json()).toEqual({ kind: 'results_gate', siteId: 'request-alias', host: 'preview.example', state: 'ready', stage: 3, continuation: 'sign_in' })
  expect(mocks.gate).toHaveBeenCalledWith(site, false)
  expect(mocks.home).not.toHaveBeenCalled()
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
})

it('uses the requested alias and returns only an ownership signal on the preview poll', async () => {
  const response = await GET(request('?scope=preview'), context)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await response.json()).toEqual({ kind: 'site_owned', siteId: 'request-alias' })
  expect(mocks.owner).toHaveBeenCalledTimes(2)
  expect(mocks.home).not.toHaveBeenCalled()
})

it('offers completed page rechecks to current preview clients while keeping older poll responses readable', async () => {
  const site = { ...siteViewFixture().site, kind: 'provisional', projectId: null, userId: null }
  mocks.access.mockResolvedValue({ ok: true, decision: { role: 'provisional_session', authenticated: false, site } })
  const view = { kind: 'results_gate', state: 'ready', retryAuditId: 'first-check' }
  mocks.gate.mockResolvedValue(view)
  const legacy = await GET(request('?scope=preview'), context)
  const current = await GET(new Request(request('?scope=preview'), { headers: { [SITE_PREVIEW_VERSION_HEADER]: SITE_PREVIEW_VERSION } }), context)
  expect(await legacy.json()).toEqual({ kind: 'results_gate', state: 'ready' })
  expect(await current.json()).toEqual(view)
  expect(current.headers.get('Cache-Control')).toBe('private, no-store')
})

it('withholds the ownership signal if owner authority changes before publication', async () => {
  mocks.owner.mockResolvedValueOnce({ id: 'project' }).mockResolvedValueOnce(null)
  const response = await GET(request('?scope=preview'), context)
  expect(response.status).toBe(404)
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await response.json()).not.toHaveProperty('kind')
})

it('withholds identity for an inaccessible Site without exposing whether it exists', async () => {
  mocks.access.mockResolvedValue({ ok: false, status: 404, message: 'Site not found' })
  const response = await GET(request(), context)
  expect(response.status).toBe(404)
  expect(await response.json()).not.toHaveProperty('hostname')
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(mocks.owner).not.toHaveBeenCalled()
  expect(mocks.home).not.toHaveBeenCalled()
})

it.each(['before', 'after'])('rechecks admitted owner authority %s reading identity', async stage => {
  if (stage === 'before') mocks.owner.mockResolvedValue(null)
  else mocks.owner.mockResolvedValueOnce({ id: 'project' }).mockResolvedValueOnce(null)
  const response = await GET(request(), context)
  expect(response.status).toBe(404)
  expect(await response.json()).not.toHaveProperty('hostname')
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
})

it.each(['', '?scope=settings'])('preserves the existing composed view read: %s', async query => {
  const response = await GET(request(query), context)
  expect(await response.json()).toEqual({ marker: 'full-view' })
  expect(mocks.home).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ readScope: query ? 'settings' : 'overview', ownerEvidence: true }))
})

it('only includes the prior page failure in the comparison-capable preview response', async () => {
  const site = { ...siteViewFixture().site, kind: 'provisional', projectId: null, userId: null }
  mocks.access.mockResolvedValue({ ok: true, decision: { role: 'provisional_session', authenticated: false, site } })
  const view = { kind: 'results_gate', state: 'failed', previousPage: { startedAt: '2026-12-19T09:00:00Z', response: { kind: 'redirect_loop' } } }
  mocks.gate.mockResolvedValue(view)
  const read = (version: string) => GET(new Request(request('?scope=preview'), { headers: { [SITE_PREVIEW_VERSION_HEADER]: version } }), context)
  expect(await (await read('2')).json()).not.toHaveProperty('previousPage')
  expect(await (await read(SITE_PREVIEW_VERSION)).json()).toEqual(view)
  const observations = [{ check: 'title-presence', result: 'passed' }]
  const link = { check: 'link-failure', result: 'attention', linkFailure: { action: 'Pricing', response: { kind: 'redirect_loop' } } }
  const security = { check: 'tls-certificate', result: 'passed' }
  mocks.gate.mockResolvedValue({ ...view, observations: [...observations, link, security] })
  expect((await (await read('4')).json()).observations).toEqual([...observations, link])
  expect(await (await read('3')).json()).toEqual({ ...view, observations })
  expect(await (await read('2')).json()).toEqual({ kind: view.kind, state: view.state, observations })
  expect((await (await read(SITE_PREVIEW_VERSION)).json()).observations).toEqual([...observations, link, security])
  mocks.gate.mockResolvedValue({ kind: 'results_gate', state: 'ready', retryAuditId: 'first-check' })
  expect(await (await read('2')).json()).toHaveProperty('retryAuditId', 'first-check')
})

it('keeps the account save decision on current clients and signed proof on the server', async () => {
  const site = { ...siteViewFixture().site, kind: 'provisional', projectId: null, userId: null }
  const previewViewer = { userId: 'private-account', anonAuditIds: ['private-id'] }
  mocks.access.mockResolvedValue({ ok: true, decision: { role: 'provisional_session', authenticated: true, site }, previewViewer })
  const view = { kind: 'results_gate', state: 'ready', continuation: 'at_capacity', observations: [{ check: 'tls-certificate', result: 'passed' }] }
  mocks.gate.mockResolvedValue(view)
  const read = (version: string) => GET(new Request(request('?scope=preview'), { headers: { [SITE_PREVIEW_VERSION_HEADER]: version } }), context)
  expect(await (await read(SITE_PREVIEW_VERSION)).json()).toEqual(view)
  expect(mocks.gate).toHaveBeenCalledWith(site, previewViewer)
  expect(await (await read('5')).json()).toEqual({ ...view, continuation: 'claim' })
  expect(await (await read('4')).json()).toEqual({ ...view, continuation: 'claim', observations: [] })
})
