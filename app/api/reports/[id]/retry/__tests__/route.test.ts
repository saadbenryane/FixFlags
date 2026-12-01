import { describe, it, vi, expect, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

const prismaMock = vi.hoisted(() => ({
  audit: { findUnique: vi.fn() },
}))
const resolveSessionUser = vi.hoisted(() => vi.fn())
const canManageAudit = vi.hoisted(() => vi.fn())
const canRetryAnonymousAudit = vi.hoisted(() => vi.fn())
const retryAudit = vi.hoisted(() => vi.fn())
const readClaimedAnonymousIds = vi.hoisted(() => vi.fn())

vi.mock('@/lib/db', () => ({ prisma: prismaMock }))
vi.mock('@/lib/audit/fetch-audit', () => ({ resolveSessionUser }))
vi.mock('@/lib/audit/access', async original => ({ ...await original<typeof import('@/lib/audit/access')>(), canManageAudit, canRetryAnonymousAudit }))
vi.mock('@/lib/audit/retry-audit', () => ({ retryAudit }))
vi.mock('@/lib/sites/visitor-identity', () => ({ peekVisitorKey: async () => 'visitor-own' }))
vi.mock('@/lib/audit/usage', () => ({
  ANON_AUDIT_IDS_COOKIE: 'ff_anon_report_ids',
  readClaimedAnonymousIds,
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => ({ value: '["anon-1"]' }),
  }),
}))
vi.mock('@/lib/security/rate-limit', () => ({
  enforceRateLimit: vi.fn().mockResolvedValue(undefined),
  requestClientId: () => 'test-client',
  RateLimitError: class RateLimitError extends Error { retryAfter = 60 },
}))

import { POST } from '@/app/api/reports/[id]/retry/route'
import { ParentAuditError } from '@/lib/audit/create-audit'

function postReq() {
  return { json: async () => ({}) } as unknown as NextRequest
}

function baseAudit(overrides = {}) {
  return {
    userId: 'u1',
    isPublic: false,
    status: 'FAILED',
    triageAt: null,
    failureCode: 'BROWSER_CRASH',
    ...overrides,
  }
}

describe('POST /api/reports/[id]/retry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resolveSessionUser.mockResolvedValue({ user: { id: 'u1' } })
    canManageAudit.mockReturnValue(true)
    canRetryAnonymousAudit.mockReturnValue(false)
    readClaimedAnonymousIds.mockResolvedValue(['anon-1'])
  })

  it('returns 404 when the report does not exist', async () => {
    prismaMock.audit.findUnique.mockResolvedValue(null)
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'missing' }) })
    expect(res.status).toBe(404)
  })

  it('returns 403 when the viewer cannot manage the report', async () => {
    canManageAudit.mockReturnValue(false)
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit())
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'a1' }) })
    expect(res.status).toBe(403)
  })

  it('allows an anonymous visitor to retry their own failed teaser (cookie-gated)', async () => {
    resolveSessionUser.mockResolvedValue(null)
    canManageAudit.mockReturnValue(false)
    canRetryAnonymousAudit.mockReturnValue(true)
    retryAudit.mockResolvedValue({ status: 'QUEUED' })
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ userId: null, isPublic: false }))
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'anon-1' }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res.json()
    expect(body.status).toBe('QUEUED')
    expect(canRetryAnonymousAudit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: null, isPublic: false }),
      'anon-1',
      ['anon-1']
    )
    expect(retryAudit).toHaveBeenCalledWith('anon-1', { userId: null, anonymousAuditIds: ['anon-1'], visitorKey: 'visitor-own', clientId: 'test-client' })
  })

  it('returns a private conflict when the browser’s retry scope has changed', async () => {
    resolveSessionUser.mockResolvedValue(null)
    canManageAudit.mockReturnValue(false)
    canRetryAnonymousAudit.mockReturnValue(true)
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ userId: null, isPublic: false }))
    retryAudit.mockRejectedValueOnce(new ParentAuditError('This website has a newer check. Refresh to see it.', 409))
    const response = await POST(postReq(), { params: Promise.resolve({ id: 'anon-1' }) })
    expect(response.status).toBe(409)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await response.json()).toMatchObject({ message: 'This website has a newer check. Refresh to see it.' })
  })

  it('returns 403 for an anonymous teaser not present in the anon cookie', async () => {
    resolveSessionUser.mockResolvedValue(null)
    canManageAudit.mockReturnValue(false)
    canRetryAnonymousAudit.mockReturnValue(false)
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ userId: null, isPublic: false }))
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'other-audit' }) })
    expect(res.status).toBe(403)
  })

  it('never allows retry of a public marketing sample through the anon path', async () => {
    resolveSessionUser.mockResolvedValue(null)
    canManageAudit.mockReturnValue(false)
    canRetryAnonymousAudit.mockReturnValue(false)
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ userId: null, isPublic: true }))
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'sample-1' }) })
    expect(res.status).toBe(403)
  })

  it('returns 403 for a signed-in user who cannot manage an anonymous audit', async () => {
    resolveSessionUser.mockResolvedValue({ user: { id: 'u2' } })
    canManageAudit.mockReturnValue(false)
    canRetryAnonymousAudit.mockReturnValue(false)
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ userId: null }))
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'a1' }) })
    expect(res.status).toBe(403)
  })

  it('returns 400 when the report is not failed or degraded', async () => {
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ status: 'COMPLETED', triageAt: new Date() }))
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'a1' }) })
    expect(res.status).toBe(400)
  })

  it('delegates a signed provisional page recheck to evidence-aware admission', async () => {
    resolveSessionUser.mockResolvedValue(null)
    canManageAudit.mockReturnValue(false)
    canRetryAnonymousAudit.mockReturnValue(true)
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ userId: null, projectId: null, status: 'COMPLETED', failureCode: null }))
    retryAudit.mockRejectedValueOnce(new ParentAuditError('This check has no recorded page failure to recheck.', 409))
    const refused = await POST(postReq(), { params: Promise.resolve({ id: 'anon-1' }) })
    expect(refused.status).toBe(409)
    retryAudit.mockResolvedValueOnce({ status: 'QUEUED', auditId: 'another-check', siteId: 'same-site' })
    const allowed = await POST(postReq(), { params: Promise.resolve({ id: 'anon-1' }) })
    expect(await allowed.json()).toMatchObject({ auditId: 'another-check', siteId: 'same-site' })
    expect(allowed.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('returns 200 and enqueues retry when audit is FAILED', async () => {
    retryAudit.mockResolvedValue({ status: 'QUEUED' })
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ status: 'FAILED' }))
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'a1' }) })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('QUEUED')
    expect(retryAudit).toHaveBeenCalledWith('a1', { userId: 'u1', anonymousAuditIds: ['anon-1'], visitorKey: 'visitor-own', clientId: 'test-client' })
  })
  it('uses the shared retry boundary for an owned Site instead of requesting broad care', async () => {
    retryAudit.mockResolvedValue({ status: 'CHECKING', auditId: 'retry-audit', runId: 'retry-run', siteId: 'site-1', reused: true })
    prismaMock.audit.findUnique.mockResolvedValue(baseAudit({ projectId: 'site-1' }))
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'category-audit' }) })
    expect(await res.json()).toMatchObject({ status: 'CHECKING', auditId: 'retry-audit', runId: 'retry-run', reused: true })
    expect(retryAudit).toHaveBeenCalledWith('category-audit', expect.objectContaining({ userId: 'u1' }))
  })

  it('returns 200 and enqueues retry when audit is AI-degraded (completed without triage)', async () => {
    retryAudit.mockResolvedValue({ status: 'QUEUED' })
    prismaMock.audit.findUnique.mockResolvedValue(
      baseAudit({ status: 'COMPLETED', triageAt: null, failureCode: 'AI_FAILURE' })
    )
    const res = await POST(postReq(), { params: Promise.resolve({ id: 'a1' }) })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('QUEUED')
  })
})
