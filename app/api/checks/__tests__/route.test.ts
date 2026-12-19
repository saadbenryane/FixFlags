import { describe, it, vi, expect, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/queue/execution-readiness', () => ({ requireExecutionReady: vi.fn().mockResolvedValue(undefined) }))

/**
 * Route-level billing gating on POST /api/checks (core scan endpoint).
 * Re-checks use a separate route and are never gated on quota.
 * Anon teaser gate lives inside the shared checkAndPlan task service.
 */

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
}))
const getSession = vi.hoisted(() => vi.fn())
const checkAndPlan = vi.hoisted(() => vi.fn())
const readVisitorKey = vi.hoisted(() => vi.fn())
const resolveVisitorKey = vi.hoisted(() => vi.fn())

vi.mock('@/lib/db', () => ({ prisma: prismaMock }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession } } }))
vi.mock('@/lib/sites/visitor-identity', () => ({ readVisitorKey, resolveVisitorKey }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/audit/create-audit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/audit/create-audit')>()
  return {
    ...actual,
  }
})
vi.mock('@/lib/audit/task-contracts', () => ({ checkAndPlan }))
vi.mock('@/lib/security/rate-limit', () => ({
  enforceRateLimit: vi.fn(),
  recordRateLimit: vi.fn().mockResolvedValue({ exceeded: false, retryAfterSeconds: 0 }),
  requestClientId: () => 'test-client',
  RateLimitError: class RateLimitError extends Error {
    retryAfter = 1
  },
}))
vi.mock('@/lib/queue/estimate', () => ({
  getWorkerQueueEstimate: vi.fn().mockResolvedValue({ waitingJobs: 0, queued: false }),
  computeEnqueueDelay: vi.fn().mockReturnValue({
    delayMs: 0,
    queued: false,
    queueReason: undefined,
    queue: {
      state: 'starting',
      jobsAhead: 0,
      estimatedWaitSeconds: 0,
      scheduledStartAt: null,
      workerAvailable: true,
    },
  }),
}))

import { PreviewCapacityError } from '@/lib/audit/preview-capacity'
import { POST } from '@/app/api/checks/route'
import { AuditLimitError } from '@/lib/audit/create-audit'
import { SITE_URL } from '@/lib/marketing/copy/brand'
import { ANALYTICS_CONSENT_COOKIE } from '@/lib/analytics/consent'
import { enforceRateLimit, recordRateLimit } from '@/lib/security/rate-limit'
import { AuditUrlError } from '@/lib/audit/url'

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    role: 'user',
    plan: 'FREE',
    subscriptionStatus: 'ACTIVE',
    ...overrides,
  }
}

function postReq(body: Record<string, unknown> = { url: 'https://example.com' }, requestHeaders?: HeadersInit) {
  return {
    json: async () => body,
    headers: new Headers(requestHeaders),
    nextUrl: new URL('http://localhost/api/checks'),
  } as unknown as NextRequest
}

describe('POST /api/checks - billing gating enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getSession.mockResolvedValue(null)
    readVisitorKey.mockResolvedValue(null)
    resolveVisitorKey.mockResolvedValue('anon-v1:0123456789abcdef')
    checkAndPlan.mockResolvedValue({
      reportId: 'audit-1',
      siteId: 'project-1',
      siteUrl: 'https://fixflags.com/sites/project-1',
      status: 'QUEUED',
      reused: false,
    })
  })

  it('prepares the private visitor before counting or admitting the first browser check', async () => {
    const request = () => postReq(undefined, { 'x-fixflags-check-visitor': '1' })
    const prepared = await POST(request())
    expect(prepared.status).toBe(409)
    expect(prepared.headers.get('cache-control')).toBe('private, no-store')
    expect(await prepared.json()).toMatchObject({ code: 'CHECK_VISITOR_PREPARED' })
    expect(resolveVisitorKey).toHaveBeenCalledOnce()
    expect(enforceRateLimit).not.toHaveBeenCalled()
    expect(recordRateLimit).not.toHaveBeenCalled()
    expect(checkAndPlan).not.toHaveBeenCalled()

    const visitorKey = 'anon-v1:0123456789abcdef'
    readVisitorKey.mockResolvedValue(visitorKey)
    expect((await POST(request())).status).toBe(201)
    expect(resolveVisitorKey).toHaveBeenCalledOnce()
    expect(checkAndPlan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ visitorKey }))
    expect(enforceRateLimit).toHaveBeenCalledTimes(2)
  })

  it('admits a signed-in browser check without preparing a visitor cookie', async () => {
    getSession.mockResolvedValue({ user: makeUser() })
    const response = await POST(postReq(undefined, { 'x-fixflags-check-visitor': '1' }))
    expect(response.status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: 'user-1' }))
    expect(readVisitorKey).not.toHaveBeenCalled()
    expect(resolveVisitorKey).not.toHaveBeenCalled()
  })

  it.each(['not a URL', 'ftp://example.com', 'https://user:password@example.com', 'https://example.internal'])
  ('identifies an invalid URL before admission: %s', async url => {
    const response = await POST(postReq({ url }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'INVALID_URL', message: expect.any(String) })
    expect(getSession).not.toHaveBeenCalled()
    expect(checkAndPlan).not.toHaveBeenCalled()
  })

  it('does not classify an unrelated request validation error as an invalid URL', async () => {
    const response = await POST(postReq({ url: 'https://example.com', mode: 'unknown' }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'HTTP_400' })
    expect(checkAndPlan).not.toHaveBeenCalled()
  })

  it('reports preview storage pressure as retryable without asking for payment', async () => {
    checkAndPlan.mockRejectedValueOnce(new PreviewCapacityError())
    const response = await POST(postReq())
    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('300')
    expect(await response.json()).toMatchObject({ code: 'PREVIEW_BUSY', action: 'retry' })
  })

  it('reports a temporary DNS lookup outage as a retryable service interruption', async () => {
    const message = 'Domain lookup is temporarily unavailable. Try again shortly.'
    checkAndPlan.mockRejectedValueOnce(new AuditUrlError(message, 'DNS_UNAVAILABLE'))
    const response = await POST(postReq())
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'DNS_UNAVAILABLE', action: 'retry', message })
  })

  it('passes the supplied browser route into shared admission without replacing it with its document', async () => {
    const url = 'https://example.com/app/#/pricing'
    expect((await POST(postReq({ url }))).status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalledWith(expect.objectContaining({ url }))
  })

  it.each(['visitor', 'network'] as const)('returns the %s scope without changing the anonymous signup code', async anonymousLimit => {
    checkAndPlan.mockRejectedValue(
      new AuditLimitError('AUTH_REQUIRED', {
        action: 'signup',
        anonymousLimit,
      })
    )

    const res = await POST(postReq())

    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body.code).toBe('AUTH_REQUIRED')
    expect(body.action).toBe('signup')
    expect(body.anonymousLimit).toBe(anonymousLimit)
  })

  it('returns 201 for unauthenticated critical_path mode (now free for all)', async () => {
    const res = await POST(postReq({ url: 'https://example.com', mode: 'critical_path' }))

    expect(res.status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalled()
    expect(checkAndPlan.mock.calls[0][0].clientId).toBe('test-client')
    const body = await res.json()
    expect(body.reused).toBe(false)
  })

  it('passes only a well-formed consented journey key into audit attribution', async () => {
    const journeyId = `ffj_${'b'.repeat(32)}`

    const req = postReq({ url: 'https://example.com', journeyId })
    Object.defineProperty(req, 'cookies', { value: { get: () => ({ value: 'granted' }) } })
    const accepted = await POST(req)
    expect(accepted.status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        attribution: expect.objectContaining({ journeyId }),
      }),
    )

    vi.clearAllMocks()
    const rejected = await POST(
      postReq({ url: 'https://example.com', journeyId: 'customer@example.com' }),
    )
    expect(rejected.status).toBe(400)
    expect(checkAndPlan).not.toHaveBeenCalled()
  })

  it.each(['granted', 'denied'])('keeps only bounded campaign data with a grant (%s)', async consent => {
    const request = postReq({
      url: 'https://example.com', utmSource: 'example-source', utmMedium: 'cpc',
      utmCampaign: 'https://customer.example/private', gclid: 'valid-click', fbclid: 'person@example.com',
    })
    request.headers.set('referer', 'http://localhost/new?value=private-data')
    Object.defineProperty(request, 'cookies', { value: { get: () => ({ value: consent }) } })
    expect((await POST(request)).status).toBe(201)
    expect(checkAndPlan.mock.calls[0][0].attribution).toMatchObject({
      referrer: 'http://localhost/new',
      utmSource: consent === 'granted' ? 'example-source' : null,
      utmMedium: consent === 'granted' ? 'cpc' : null,
      gclid: consent === 'granted' ? 'valid-click' : null,
      utmCampaign: null, fbclid: null,
    })
  })

  it.each([undefined, 'denied'])('withholds an unconsented journey key and strips referrer measurement markers (%s)', async consent => {
    const journeyId = `ffj_${'a'.repeat(32)}`
    const req = new NextRequest('http://localhost/api/checks', {
      method: 'POST',
      headers: { 'content-type': 'application/json',
        referer: `http://localhost/other?ff_guide=guides-index&journey_id=${journeyId}&utm_campaign=original`,
        ...(consent && { cookie: `${ANALYTICS_CONSENT_COOKIE}=${consent}` }) },
      body: JSON.stringify({ url: 'https://example.com', source: 'homepage', journeyId }),
    })
    expect((await POST(req)).status).toBe(201)
    const { attribution } = checkAndPlan.mock.calls[0][0]
    expect(attribution).toMatchObject({ journeyId: null, referrer: 'http://localhost/other' })
    expect(attribution.guideEntry).toBeUndefined()
  })

  it.each([
    ['granted', '/new', 'website-online-but-not-working', undefined, false, true],
    ['denied', '/new', 'website-online-but-not-working', undefined, false, false],
    ['granted', '/', 'website-online-but-not-working', undefined, false, false],
    ['granted', '/new', 'https://customer.example/private', undefined, false, false],
    ['granted', '/new', 'website-online-but-not-working', 'another-check', false, false],
    ['granted', '/new', 'website-online-but-not-working', undefined, true, false],
  ] as const)('qualifies guide metadata without changing scan admission (%s, %s, %s, parent %s, signed in %s)', async (consent, path, guideEntry, parentId, signedIn, accepted) => {
    if (signedIn) getSession.mockResolvedValue({ user: { id: 'user-1' } })
    const req = postReq({ url: 'https://example.com', source: 'homepage', parentId, journeyId: `ffj_${'b'.repeat(32)}` })
    const referer = new URL(path, req.nextUrl.origin)
    referer.searchParams.set('ff_guide', guideEntry)
    referer.searchParams.set('utm_campaign', 'original')
    req.headers.set('referer', referer.href)
    Object.defineProperty(req, 'cookies', { value: { get: () => ({ value: consent }) } })
    expect((await POST(req)).status).toBe(201)
    const { attribution } = checkAndPlan.mock.calls[0][0]
    expect(attribution.source).toBe('HOMEPAGE')
    expect(attribution.guideEntry).toBe(accepted ? guideEntry : undefined)
    expect(attribution.journeyId).toBe(consent === 'granted' ? `ffj_${'b'.repeat(32)}` : null)
    expect(attribution.utmSource).toBeNull()
    if (path === '/new') expect(attribution.referrer).toBe(`${req.nextUrl.origin}/new`)
  })

  it('accepts the configured public guide origin when the request URL uses the proxy origin', async () => {
    const publicNewUrl = new URL('/new', SITE_URL).href
    const req = new NextRequest('http://localhost/api/checks', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        referer: `${publicNewUrl}?ff_guide=guides-index`,
        cookie: `${ANALYTICS_CONSENT_COOKIE}=granted`,
      },
      body: JSON.stringify({ url: 'https://example.com', source: 'homepage', journeyId: `ffj_${'b'.repeat(32)}` }),
    })
    expect((await POST(req)).status).toBe(201)
    expect(checkAndPlan.mock.calls[0][0].attribution).toMatchObject({ guideEntry: 'guides-index', referrer: publicNewUrl })
  })

  it.each([
    ['http://localhost/new?ff_guide=guides-index&ff_guide=checking-after-publishing', true],
    ['https://unrelated.example/new?ff_guide=guides-index', true],
    ['http://localhost/new?ff_guide=guides-index', false],
  ])('withholds ambiguous, foreign or unlinked guide referrals %s', async (referer, hasJourney) => {
    const req = postReq({ url: 'https://example.com', source: 'homepage', journeyId: hasJourney ? `ffj_${'b'.repeat(32)}` : undefined })
    req.headers.set('referer', referer)
    Object.defineProperty(req, 'cookies', { value: { get: () => ({ value: 'granted' }) } })
    expect((await POST(req)).status).toBe(201)
    const { attribution } = checkAndPlan.mock.calls[0][0]
    expect(attribution.guideEntry).toBeUndefined()
    expect(attribution.referrer).not.toContain('ff_guide')
  })

  it('returns reused true when an anonymous check resumes a last-hour public report', async () => {
    checkAndPlan.mockResolvedValue({
      reportId: 'recent-public',
      siteId: 'project-1',
      siteUrl: 'https://fixflags.com/sites/project-1',
      status: 'COMPLETED',
      reused: true,
    })

    const res = await POST(postReq({ url: 'https://example.com' }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body).toMatchObject({
      reportId: 'recent-public',
      status: 'COMPLETED',
      reused: true,
    })
  })

  it('returns 201 for FREE user on critical_path mode (now free for all)', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } })
    prismaMock.user.findUnique.mockResolvedValue(makeUser({ plan: 'FREE' }))

    const res = await POST(postReq({ url: 'https://example.com', mode: 'critical_path' }))

    expect(res.status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalled()
    expect(checkAndPlan.mock.calls[0][0].clientId).toBeUndefined()
  })

  it('returns 402 when createAndEnqueueAudit throws AuditLimitError', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } })
    checkAndPlan.mockRejectedValue(new AuditLimitError('UPGRADE_REQUIRED'))

    const res = await POST(postReq())

    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body.code).toBe('UPGRADE_REQUIRED')
    expect(body.action).toBe('upgrade')
  })

  it('returns 402 with buy_credits for paid TOKEN_LIMIT', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } })
    checkAndPlan.mockRejectedValue(
      new AuditLimitError('TOKEN_LIMIT', {
        action: 'buy_credits',
        message: 'New URL check limit reached. Buy credits or upgrade your plan to continue.',
      })
    )

    const res = await POST(postReq())

    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body.code).toBe('TOKEN_LIMIT')
    expect(body.action).toBe('buy_credits')
    expect(body.message).toMatch(/buy credits/i)
  })

  it('returns 403 when parentId belongs to another user', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } })
    const { ParentAuditError } = await import('@/lib/audit/create-audit')
    checkAndPlan.mockRejectedValue(
      new ParentAuditError('You can only continue from your own reports', 403)
    )

    const res = await POST(postReq({ url: 'https://example.com', parentId: 'parent-1' }))

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('PARENT_AUDIT_INVALID')
    expect(checkAndPlan).toHaveBeenCalled()
  })

  it('returns 401 when anonymous caller passes parentId', async () => {
    const { ParentAuditError } = await import('@/lib/audit/create-audit')
    checkAndPlan.mockRejectedValue(
      new ParentAuditError('Sign in to continue from an existing report', 401)
    )

    const res = await POST(postReq({ url: 'https://example.com', parentId: 'parent-1' }))

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.code).toBe('AUTH_REQUIRED')
  })

  it('returns 201 for anonymous user within limit', async () => {
    const res = await POST(postReq())

    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.reportId).toBe('audit-1')
    expect(body.queued).toBe(false)
    expect(body.queue).toEqual({
      state: 'starting',
      jobsAhead: 0,
      estimatedWaitSeconds: 0,
      scheduledStartAt: null,
      workerAvailable: true,
    })
    expect(checkAndPlan).toHaveBeenCalledTimes(1)
    expect(checkAndPlan.mock.calls[0][0].clientId).toBe('test-client')
  })

  it('returns 201 for authenticated BUILDER user on critical_path', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } })
    prismaMock.user.findUnique.mockResolvedValue(makeUser({ plan: 'BUILDER' }))

    const res = await POST(postReq({ url: 'https://example.com', mode: 'critical_path' }))

    expect(res.status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalledTimes(1)
  })

  it('returns 401 when scanAccess is sent without a session', async () => {
    const res = await POST(
      postReq({
        url: 'https://preview.example.com',
        scanAccess: { httpBasic: { username: 'user', password: 'pass' } },
      })
    )

    expect(res.status).toBe(401)
    expect(checkAndPlan).not.toHaveBeenCalled()
  })

  it('accepts authenticated beta scanAccess independently of repository scanning', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } })
    prismaMock.user.findUnique.mockResolvedValue(makeUser({ plan: 'BUILDER' }))

    const res = await POST(
      postReq({
        url: 'https://preview.example.com',
        scanAccess: { httpBasic: { username: 'user', password: 'pass' } },
      })
    )

    expect(res.status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalledWith(expect.objectContaining({ scanAccess: { httpBasic: { username: 'user', password: 'pass' } } }))
  })

  it('passes scanAccess to checkAndPlan for Studio users', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } })
    prismaMock.user.findUnique.mockResolvedValue(makeUser({ plan: 'TEAM' }))
    const scanAccess = { httpBasic: { username: 'user', password: 'pass' } }

    const res = await POST(postReq({ url: 'https://preview.example.com', scanAccess }))

    expect(res.status).toBe(201)
    expect(checkAndPlan).toHaveBeenCalledWith(
      expect.objectContaining({ scanAccess })
    )
  })
})
