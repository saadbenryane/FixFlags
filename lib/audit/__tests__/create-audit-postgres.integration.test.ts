import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const queueAdd = vi.hoisted(() => vi.fn(async () => ({ id: 'queued' })))
const projectState = vi.hoisted(() => ({ id: '' }))

vi.mock('@/lib/audit/url', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/audit/url')>()
  return { ...actual, assertPublicNavigationUrl: vi.fn(actual.assertPublicNavigationUrl) }
})
vi.mock('@/lib/queue/client', () => ({
  getAuditQueue: () => ({ add: queueAdd }),
}))
vi.mock('@/lib/audit/ai-report-entitlement', () => ({
  resolveIncludeAiForNewAudit: vi.fn(async () => false),
}))
vi.mock('@/lib/billing/deep-review-limit', () => ({
  wouldBlockDeepReview: vi.fn(() => false),
}))
vi.mock('@/lib/billing/credits', () => ({
  wouldBlockNewCheckWithCredits: vi.fn(async () => ({ allowed: true })),
}))
vi.mock('@/lib/audit/ensure-product-project', () => ({
  ensureProductProject: vi.fn(async () => ({ id: projectState.id })),
}))
const trackAnonymousAuditId = vi.hoisted(() => vi.fn())
const checkAnonymousAuditAllowed = vi.hoisted(() => vi.fn<() => Promise<{
  allowed: boolean
  code?: 'AUTH_REQUIRED'
}>>(async () => ({ allowed: true })))
vi.mock('@/lib/audit/usage', () => ({
  checkAnonymousAuditAllowed,
  enforceAnonymousIpSoftCeiling: vi.fn(),
  trackAnonymousAuditId,
}))

import { createAndEnqueueAudit } from '@/lib/audit/create-audit'
import { assertPublicNavigationUrl, AuditUrlError } from '@/lib/audit/url'
import { prisma } from '@/lib/db'

const runPostgres =
  process.env.REVIEW_CONCURRENCY_DB_REQUIRED === 'true' ? describe : describe.skip

runPostgres('manual Review creation PostgreSQL boundary', () => {
  const suffix = randomUUID()
  const userId = `review-concurrency-user-${suffix}`
  const projectId = `review-concurrency-project-${suffix}`
  const url = 'https://example.com/'

  beforeEach(async () => {
    const databaseUrl = process.env.DATABASE_URL
    if (!databaseUrl) throw new Error('DATABASE_URL is required')
    const hostname = new URL(databaseUrl).hostname
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      throw new Error('Review concurrency integration tests require a local PostgreSQL database')
    }

    queueAdd.mockClear()
    projectState.id = projectId
    await prisma.user.create({
      data: {
        id: userId,
        email: `${userId}@example.com`,
        preferredTools: [],
        auditsLimit: 100,
      },
    })
    await prisma.project.create({
      data: {
        id: projectId,
        userId,
        name: 'Concurrency fixture',
        url,
        canonicalHost: new URL(url).hostname,
      },
    })
  })

  afterEach(async () => {
    await prisma.audit.deleteMany({ where: { userId } })
    await prisma.project.deleteMany({ where: { userId } })
    await prisma.user.deleteMany({ where: { id: userId } })
  })

  async function completedParent(id: string) {
    return prisma.audit.create({
      data: {
        id,
        userId,
        projectId,
        url,
        status: 'COMPLETED',
        completedAt: new Date(),
        includeAi: false,
      },
    })
  }

  it('creates one countable first Review for two concurrent manual starts', async () => {
    const results = await Promise.all([
      createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    userId }),
      createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    userId }),
    ])

    expect(new Set(results.map((result) => result.auditId)).size).toBe(1)
    expect(results.filter((result) => result.reused)).toHaveLength(1)
    expect(results.every((result) => result.parentId === null)).toBe(true)
    expect(await prisma.audit.count({ where: { userId, skipUsageCount: false } })).toBe(1)
    expect((await prisma.audit.findUniqueOrThrow({ where: { id: results[0]!.auditId } })).isPublic).toBe(false)
    expect(queueAdd).toHaveBeenCalledTimes(1)
  })

  it('creates one child for two concurrent update Review starts', async () => {
    const parent = await completedParent(`review-parent-${suffix}`)

    const results = await Promise.all([
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: parent.id, allowance: 'metered' },
    url,
    userId }),
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: parent.id, allowance: 'metered' },
    url,
    userId }),
    ])

    expect(new Set(results.map((result) => result.auditId)).size).toBe(1)
    expect(results.filter((result) => result.reused)).toHaveLength(1)
    expect(results.every((result) => result.parentId === parent.id)).toBe(true)
    expect(await prisma.audit.count({ where: { parentId: parent.id } })).toBe(1)
    expect(queueAdd).toHaveBeenCalledTimes(1)
  })

  it('returns the active Review and its real parent for a conflicting request', async () => {
    const firstParent = await completedParent(`review-parent-a-${suffix}`)
    const secondParent = await completedParent(`review-parent-b-${suffix}`)
    const active = await createAndEnqueueAudit({ admission: { kind: 'update', parentId: firstParent.id, allowance: 'metered' },
    url,
    userId })

    const resumed = await createAndEnqueueAudit({ admission: { kind: 'update', parentId: secondParent.id, allowance: 'metered' },
    url,
    userId })

    expect(resumed).toMatchObject({
      auditId: active.auditId,
      reused: true,
      parentId: firstParent.id,
    })
    expect(await prisma.audit.count({ where: { projectId, status: 'QUEUED' } })).toBe(1)
    expect(queueAdd).toHaveBeenCalledTimes(1)
  })

  it('refuses recurring Watch work on a free account before enqueue', async () => {
    const parent = await completedParent(`free-watch-${suffix}`)
    await expect(createAndEnqueueAudit({
      admission: { kind: 'update', parentId: parent.id, trigger: 'WATCH', allowance: 'included' },
      url, userId,
    })).rejects.toMatchObject({ status: 403 })
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it('allows one Watch observation alongside one manual Review', async () => {
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const parent = await completedParent(`review-parent-watch-${suffix}`)

    const [manual, watch] = await Promise.all([
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: parent.id, allowance: 'metered' },
    url,
    userId }),
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: parent.id, trigger: 'WATCH', allowance: (true) ? 'included' : 'metered' },
    url,
    userId }),
    ])

    expect(manual.reused).toBe(false)
    expect(watch.reused).toBe(false)
    expect(manual.auditId).not.toBe(watch.auditId)
    await expect(
      prisma.audit.groupBy({
        by: ['recheckTrigger'],
        where: { parentId: parent.id },
        _count: { _all: true },
      })
    ).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recheckTrigger: 'MANUAL', _count: { _all: 1 } }),
        expect.objectContaining({ recheckTrigger: 'WATCH', _count: { _all: 1 } }),
      ])
    )
    expect(queueAdd).toHaveBeenCalledTimes(2)
  })
})

runPostgres('visitor-owned anonymous reuse PostgreSQL boundary', () => {
  const suffix = randomUUID()
  const url = `https://example.com/anon-reuse-${suffix}`
  const landingUrl = `${url}/landing?campaign=summer`
  const visitorKey = `anonymous-reuse-${suffix}`

  beforeEach(() => {
    queueAdd.mockClear()
    trackAnonymousAuditId.mockClear()
    checkAnonymousAuditAllowed.mockReset().mockResolvedValue({ allowed: true })
  })
  afterEach(async () => {
    const audits = await prisma.audit.findMany({ where: { url: { in: [url, landingUrl] } }, select: { id: true } })
    await prisma.siteLifecycleEvent.deleteMany({
      where: { idempotencyKey: { in: audits.map(({ id }) => `analyze_started:${id}`) } },
    })
    await prisma.audit.deleteMany({ where: { url: { in: [url, landingUrl] } } })
    await prisma.provisionalSite.deleteMany({ where: { sessionKey: { startsWith: visitorKey } } })
  })

  it('preserves a prior preview while refusing new work before consuming an allowance under storage pressure', async () => {
    const input = { admission: { kind: 'new-check' } as const, url, visitorKey }
    const first = await createAndEnqueueAudit(input)
    vi.stubEnv('DATABASE_STORAGE_CAP_BYTES', '1000000')
    try {
      expect(await createAndEnqueueAudit(input)).toMatchObject({ auditId: first.auditId, reused: true })
      await expect(createAndEnqueueAudit({ ...input, visitorKey: visitorKey + '-second' }))
        .rejects.toThrow('Anonymous preview storage reserve reached')
      expect(await prisma.audit.count({ where: { url } })).toBe(1)
      expect(queueAdd).toHaveBeenCalledTimes(1)
    } finally { vi.unstubAllEnvs() }
  })

  it('keeps one start receipt and resumes the same pending check for a returning browser after interruption', async () => {
    const input = { admission: { kind: 'new-check' } as const, url, visitorKey }
    const interruption = new Error('Response interrupted while saving browser access')
    trackAnonymousAuditId.mockRejectedValueOnce(interruption)
    await expect(createAndEnqueueAudit(input)).rejects.toBe(interruption)

    const audit = await prisma.audit.findFirstOrThrow({ where: { url }, select: { id: true, status: true, dispatchState: true } })
    const key = `analyze_started:${audit.id}`
    expect(audit).toMatchObject({ status: 'QUEUED', dispatchState: 'PENDING' })
    expect(await prisma.siteLifecycleEvent.findUnique({ where: { idempotencyKey: key } })).toMatchObject({
      name: 'analyze_started', userId: null, projectId: null,
      properties: { anonymous: true, publicPreviewVersion: 1, firstCheck: true, trigger: 'manual' },
    })
    const site = await prisma.provisionalSite.findUniqueOrThrow({ where: { sessionKey_canonicalHost: { sessionKey: visitorKey, canonicalHost: 'example.com' } } })
    expect(site.primaryAuditId).toBe(audit.id)
    expect(queueAdd).not.toHaveBeenCalled()

    const recovered = await createAndEnqueueAudit(input)
    expect(recovered).toMatchObject({ auditId: audit.id, siteId: `p_${site.id}`, reused: true })
    expect(await createAndEnqueueAudit(input)).toEqual(recovered)
    expect(queueAdd).toHaveBeenCalledOnce()
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id }, select: { dispatchState: true } }))
      .toEqual({ dispatchState: 'SENT' })
    expect(trackAnonymousAuditId.mock.calls).toEqual([[audit.id], [audit.id], [audit.id]])
    expect(await prisma.audit.count({ where: { url } })).toBe(1)
    expect(await prisma.siteLifecycleEvent.count({ where: { idempotencyKey: key } })).toBe(1)
  })

  it('opens only the same browser’s retained check while destination lookup is unavailable', async () => {
    const command = { admission: { kind: 'new-check' } as const, url, visitorKey }
    const first = await createAndEnqueueAudit(command)
    await prisma.audit.update({ where: { id: first.auditId }, data: { status: 'COMPLETED', completedAt: new Date() } })
    const lookup = vi.mocked(assertPublicNavigationUrl)
    const unavailable = new AuditUrlError('Domain lookup is temporarily unavailable. Try again shortly.', 'DNS_UNAVAILABLE')
    lookup.mockClear()
    lookup.mockRejectedValueOnce(unavailable).mockRejectedValueOnce(unavailable)
    try {
      const replay = await createAndEnqueueAudit(command)
      expect(replay).toEqual({ ...first, status: 'COMPLETED', reused: true })
      expect(lookup).not.toHaveBeenCalled()
      await expect(createAndEnqueueAudit({ ...command, url: landingUrl })).rejects.toBe(unavailable)
      await expect(createAndEnqueueAudit({ ...command, visitorKey: visitorKey + '-other' })).rejects.toBe(unavailable)
      expect(queueAdd).toHaveBeenCalledOnce()
      expect(await prisma.audit.count({ where: { url: { in: [url, landingUrl] } } })).toBe(1)
    } finally {
      lookup.mockReset()
    }
  })

  it.each(['COMPLETED', 'CHECKING'] as const)('reuses the same visitor’s %s scan and refreshes claim access', async status => {
    const admitted = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey })
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId } }))
      .toMatchObject({ userId: null, isPublic: false })
    await prisma.audit.update({ where: { id: admitted.auditId }, data: { status, ...(status === 'COMPLETED' ? { completedAt: new Date() } : {}) } })
    queueAdd.mockClear(); trackAnonymousAuditId.mockClear()
    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey })
    expect(result).toEqual({ auditId: admitted.auditId, status, reused: true, parentId: null, siteId: admitted.siteId })
    expect(queueAdd).not.toHaveBeenCalled()
    expect(trackAnonymousAuditId).toHaveBeenCalledWith(admitted.auditId)
  })

  it('checks a different landing page on the same private Site when admission allows it', async () => {
    const first = await createAndEnqueueAudit({ admission: { kind: 'new-check' }, url, visitorKey })
    await prisma.audit.update({ where: { id: first.auditId }, data: { status: 'COMPLETED', completedAt: new Date() } })
    const next = await createAndEnqueueAudit({ admission: { kind: 'new-check' }, url: landingUrl, visitorKey })

    expect(next).toMatchObject({ reused: false, siteId: first.siteId })
    expect(next.auditId).not.toBe(first.auditId)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: next.auditId } })).toMatchObject({
      url: landingUrl, userId: null, isPublic: false,
    })
    expect(await prisma.provisionalSite.findUniqueOrThrow({
      where: { sessionKey_canonicalHost: { sessionKey: visitorKey, canonicalHost: 'example.com' } },
    })).toMatchObject({ primaryAuditId: next.auditId })
    expect(trackAnonymousAuditId.mock.calls).toEqual([[first.auditId], [next.auditId]])
    expect(queueAdd).toHaveBeenCalledTimes(2)
  })

  it('returns the normal admission refusal for a different page after the free allowance is used', async () => {
    const first = await createAndEnqueueAudit({ admission: { kind: 'new-check' }, url, visitorKey })
    checkAnonymousAuditAllowed.mockResolvedValueOnce({ allowed: false, code: 'AUTH_REQUIRED' })

    await expect(createAndEnqueueAudit({ admission: { kind: 'new-check' }, url: landingUrl, visitorKey }))
      .rejects.toMatchObject({ code: 'AUTH_REQUIRED', action: 'signup' })

    expect(await prisma.provisionalSite.findUniqueOrThrow({
      where: { sessionKey_canonicalHost: { sessionKey: visitorKey, canonicalHost: 'example.com' } },
    })).toMatchObject({ primaryAuditId: first.auditId })
    expect(await prisma.audit.count({ where: { url: landingUrl } })).toBe(0)
    expect(trackAnonymousAuditId.mock.calls).toEqual([[first.auditId]])
    expect(queueAdd).toHaveBeenCalledOnce()
  })

  it('creates an independent board for a different visitor at the exact same URL', async () => {
    const first = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey })
    const other = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey: visitorKey + '-other' })
    expect(other.reused).toBe(false)
    expect(other.auditId).not.toBe(first.auditId)
    expect(other.siteId).not.toBe(first.siteId)
    expect(queueAdd).toHaveBeenCalledTimes(2)
  })

  it('does not turn a retained board reference into anonymous access to an owned audit', async () => {
    const admitted = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey })
    const ownerId = 'anonymous-reuse-owner-' + randomUUID()
    await prisma.user.create({ data: { id: ownerId, email: ownerId + '@example.test' } })
    try {
      await prisma.audit.update({ where: { id: admitted.auditId }, data: {
        userId: ownerId, isPublic: false, status: 'COMPLETED', completedAt: new Date(),
      } })
      trackAnonymousAuditId.mockClear()
      const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey })
      expect(result.reused).toBe(false)
      expect(result.auditId).not.toBe(admitted.auditId)
      expect(trackAnonymousAuditId).toHaveBeenCalledWith(result.auditId)
      expect(trackAnonymousAuditId).not.toHaveBeenCalledWith(admitted.auditId)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId } }))
        .toMatchObject({ userId: ownerId, isPublic: false })
    } finally {
      await prisma.user.delete({ where: { id: ownerId } })
    }
  })

  it('creates a new teaser on the same board when its own completed scan is older than one hour', async () => {
    const admitted = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey })
    await prisma.audit.update({ where: { id: admitted.auditId }, data: { status: 'COMPLETED',
      completedAt: new Date(Date.now() - 61 * 60 * 1000), createdAt: new Date(Date.now() - 62 * 60 * 1000) } })
    queueAdd.mockClear(); trackAnonymousAuditId.mockClear()
    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url,
    visitorKey })
    expect(result.reused).toBe(false)
    expect(result.auditId).not.toBe(admitted.auditId)
    expect(result.siteId).toBe(admitted.siteId)
    expect(queueAdd).toHaveBeenCalledOnce()
    expect(trackAnonymousAuditId).toHaveBeenCalledWith(result.auditId)
  })
})
