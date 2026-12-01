import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { OUTCOME_CONFIRMATION } from '@/lib/marketing/copy-barrel'

const mocks = vi.hoisted(() => ({
  requireSiteAccess: vi.fn(),
  executeSiteCommand: vi.fn(),
  watchRecordedPage: vi.fn(),
}))

vi.mock('@/lib/sites/request-access', () => ({ requireSiteAccess: mocks.requireSiteAccess }))
vi.mock('@/lib/sites/application/commands', () => ({ executeSiteCommand: mocks.executeSiteCommand }))
vi.mock('@/lib/db', () => ({ prisma: {} }))
vi.mock('@/lib/sites/application/outcome-commands', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/sites/application/outcome-commands')>(),
  watchRecordedPage: mocks.watchRecordedPage,
}))

import { POST } from '@/app/api/sites/[siteId]/outcomes/route'

const context = { params: Promise.resolve({ siteId: 'site-1' }) }

function request(body: unknown) {
  return new NextRequest('http://localhost/api/sites/site-1/outcomes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/sites/[siteId]/outcomes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireSiteAccess.mockResolvedValue({
      ok: true,
      decision: { role: 'owner', site: { siteId: 'site-1', projectId: 'project-1', userId: 'owner' } },
    })
    mocks.executeSiteCommand.mockResolvedValue({ ok: true, outcome: { id: 'out_1' } })
  })

  it('answers a refused confirmation with the reason, not a missing Outcome', async () => {
    // The customer needs to know FixFlags will not watch this yet, and why.
    // A 404 sends them looking for a row that exists.
    mocks.executeSiteCommand.mockResolvedValue({
      ok: false,
      error: OUTCOME_CONFIRMATION.kindRequired,
      code: 'OUTCOME_KIND_REQUIRED',
    })
    const response = await POST(request({ outcomeId: 'out_1', confirmed: true }), context)
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('OUTCOME_KIND_REQUIRED')
    expect(body.message).toBe(OUTCOME_CONFIRMATION.kindRequired)
  })

  it('answers a kind FixFlags cannot run with 400 and the reason, never 404', async () => {
    // The 404 branch would tell a customer their Outcome is gone. It is not.
    // It is here, and FixFlags cannot watch it, so the answer is a refusal with
    // something to do about it.
    mocks.executeSiteCommand.mockResolvedValue({
      ok: false,
      error: OUTCOME_CONFIRMATION.kindUnwatchable,
      code: 'OUTCOME_KIND_UNWATCHABLE',
    })
    const response = await POST(request({ outcomeId: 'out_1', confirmed: true, kind: 'SIGNUP' }), context)
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('OUTCOME_KIND_UNWATCHABLE')
    expect(body.message).toBe(OUTCOME_CONFIRMATION.kindUnwatchable)
  })

  it.each(['LOGIN', 'PASSWORD_RESET'] as const)('routes %s to the command refusal instead of rejecting the known kind as malformed', async (kind) => {
    mocks.executeSiteCommand.mockResolvedValue({
      ok: false,
      error: OUTCOME_CONFIRMATION.kindUnwatchable,
      code: 'OUTCOME_KIND_UNWATCHABLE',
    })
    const response = await POST(request({ outcomeId: 'out_1', confirmed: true, kind }), context)
    expect(response.status).toBe(400)
    expect(mocks.executeSiteCommand).toHaveBeenCalledWith(expect.objectContaining({ kind }))
  })

  it('routes a rename as a label-only command', async () => {
    const response = await POST(request({
      action: 'rename',
      outcomeId: 'out_1',
      name: 'A customer can check out',
    }), context)

    expect(response.status).toBe(200)
    expect(mocks.executeSiteCommand).toHaveBeenCalledWith({
      type: 'RENAME_OUTCOME',
      userId: 'owner',
      siteId: 'site-1',
      outcomeId: 'out_1',
      name: 'A customer can check out',
    })
  })

  it('answers a known Outcome reclassification with a semantic conflict', async () => {
    mocks.executeSiteCommand.mockResolvedValue({
      ok: false,
      error: OUTCOME_CONFIRMATION.kindMismatch,
      code: 'OUTCOME_KIND_MISMATCH',
    })
    const response = await POST(request({ outcomeId: 'out_1', confirmed: true, kind: 'AVAILABILITY' }), context)
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('OUTCOME_KIND_MISMATCH')
    expect(body.message).toBe(OUTCOME_CONFIRMATION.kindMismatch)
  })

  it('still answers a genuinely missing Outcome with 404', async () => {
    mocks.executeSiteCommand.mockResolvedValue({ ok: false, error: 'Outcome not found' })
    const response = await POST(request({ outcomeId: 'out_x', confirmed: true, kind: 'CHECKOUT' }), context)
    expect(response.status).toBe(404)
  })

  it('confirms a page outcome through the kind that verifies it', async () => {
    const response = await POST(request({ watchPage: true }), context)
    expect(response.status).toBe(200)
    expect(mocks.executeSiteCommand).toHaveBeenCalledWith({ type: 'CONFIRM_PAGE_AVAILABILITY', siteId: 'site-1', userId: 'owner' })
  })

  it('retains the authenticated owner rather than accepting a body-supplied command actor', async () => {
    expect((await POST(request({ watchPage: true, userId: 'another-owner' }), context)).status).toBe(200)
    expect(mocks.executeSiteCommand).toHaveBeenCalledWith({ type: 'CONFIRM_PAGE_AVAILABILITY', siteId: 'site-1', userId: 'owner' })
  })

  it('requires an attributable owner before sending a permission command', async () => {
    mocks.requireSiteAccess.mockResolvedValue({ ok: true, decision: { role: 'owner', site: { siteId: 'site-1', projectId: 'project-1', userId: null } } })
    expect((await POST(request({ watchPage: true }), context)).status).toBe(403)
    expect(mocks.executeSiteCommand).not.toHaveBeenCalled()
  })

  it('refuses access before touching any command', async () => {
    mocks.requireSiteAccess.mockResolvedValue({ ok: false, status: 404, message: 'Site not found' })
    const response = await POST(request({ watchPage: true }), context)
    expect(response.status).toBe(404)
    expect(mocks.executeSiteCommand).not.toHaveBeenCalled()
  })

  it('admits the exact recorded page under the authenticated Site', async () => {
    const pageUrl = 'https://example.com/checkout?lang=fr'
    mocks.watchRecordedPage.mockResolvedValue({ id: 'page-check', enabled: true })
    const response = await POST(request({ action: 'watch-recorded-page', auditId: 'audit-1', pageUrl, userId: 'different' }), context)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await response.json()).toEqual({ ok: true, outcome: { id: 'page-check', enabled: true } })
    expect(mocks.watchRecordedPage).toHaveBeenCalledWith({ site: { siteId: 'site-1', projectId: 'project-1', userId: 'owner' }, auditId: 'audit-1', pageUrl })
  })

  it('refuses a provisional visitor before trying to add a page check', async () => {
    mocks.requireSiteAccess.mockResolvedValue({ ok: true, decision: { role: 'provisional', site: { siteId: 'site-1' } } })
    const response = await POST(request({ action: 'watch-recorded-page', auditId: 'audit-1', pageUrl: 'https://example.com/checkout' }), context)
    expect(response.status).toBe(403)
    expect(mocks.watchRecordedPage).not.toHaveBeenCalled()
  })
})
