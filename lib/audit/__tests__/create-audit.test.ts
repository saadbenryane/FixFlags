import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AuditLimitError,
  createAndEnqueueAudit,
} from '@/lib/audit/create-audit'
import { PIPELINE_PROGRESS } from '@/lib/audit/progress'
import { RateLimitError, RateLimitUnavailableError } from '@/lib/security/rate-limit'
import { ANONYMOUS_CHECK_LIMIT_COPY } from '@/lib/marketing/copy/auth'
import {
  decryptScanAccess,
  encryptScanAccess,
} from '@/lib/audit/scan-access'

const betaPolicy = vi.hoisted(() => ({ enabled: false }))

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  runRequest: { updateMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  runRequestKey: { findUnique: vi.fn() },
  outcomeFixture: { updateMany: vi.fn() },
  siteOutcome: { findFirst: vi.fn(async () => null) },
  improvementAttempt: { findFirst: vi.fn(), update: vi.fn() },
  flag: { findMany: vi.fn() },
  audit: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  },
  project: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    upsert: vi.fn(),
  },
  // Anonymous scan reuse is scoped to the visitor's own board, so the create
  // path resolves this model before deciding to reuse.
  provisionalSite: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  user: {
    findUnique: vi.fn(),
  },
  siteLifecycleEvent: {
    create: vi.fn(),
  },
}))

const queueAdd = vi.hoisted(() => vi.fn())
const checkAnonymousAuditAllowed = vi.hoisted(() => vi.fn())
const enforceAnonymousIpSoftCeiling = vi.hoisted(() => vi.fn())
const trackAnonymousAuditId = vi.hoisted(() => vi.fn())
const resolveIncludeAiForNewAudit = vi.hoisted(() => vi.fn())
const wouldBlockNewCheckWithCredits = vi.hoisted(() => vi.fn())
const assertPublicNavigationUrl = vi.hoisted(() => vi.fn())
const ensureProductProject = vi.hoisted(() => vi.fn())
const ensureSiteForAudit = vi.hoisted(() => vi.fn())
const refreshUserUsagePeriod = vi.hoisted(() => vi.fn())
const rollUserUsagePeriod = vi.hoisted(() => vi.fn())
const resolveVisitorKey = vi.hoisted(() => vi.fn(async () => 'anon-v1:testvisitor0000000'))
const rotateVisitorKey = vi.hoisted(() => vi.fn(async () => 'anon-v1:freshvisitor000000'))

vi.mock('@/lib/db', () => ({ prisma: prismaMock }))
vi.mock('@/lib/queue/client', () => ({ getAuditQueue: () => ({ add: queueAdd }) }))
vi.mock('@/lib/audit/usage', () => ({
  checkAnonymousAuditAllowed,
  enforceAnonymousIpSoftCeiling,
  trackAnonymousAuditId,
}))
vi.mock('@/lib/audit/ai-report-entitlement', () => ({
  resolveIncludeAiForNewAudit,
}))
vi.mock('@/lib/billing/credits', () => ({ wouldBlockNewCheckWithCredits }))
vi.mock('@/lib/audit/url', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/audit/url')>(), assertPublicNavigationUrl,
}))
vi.mock('@/lib/audit/ensure-product-project', () => ({ ensureProductProject }))
vi.mock('@/lib/sites/application/default-monitoring', () => ({ ensureDefaultMonitoring: vi.fn(async () => true) }))
vi.mock('@/lib/sites/ensure-site', () => ({ ensureSiteForAudit }))
vi.mock('@/lib/sites/visitor-identity', () => ({ resolveVisitorKey, rotateVisitorKey }))
vi.mock('@/lib/billing/usage-period', () => ({
  refreshUserUsagePeriod,
  rollUserUsagePeriod,
}))

const AUDIT_URL = 'https://example.com/'

function signedInUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    lifecycleStatus:'ACTIVE',entitlementGrants:[],licensedSiteQuantity:0,
    email: 'user@example.com',
    plan: 'FREE',
    role: 'USER',
    auditsLimit: 3,
    auditsUsed: 0,
    subscriptionStatus: 'NONE',
    deepReviewsUsed: 0,
    deepReviewsLimit: 0,
    ...overrides,
  }
}

describe('AuditLimitError contract', () => {
  it('maps codes to default actions and messages', () => {
    expect(new AuditLimitError('AUTH_REQUIRED')).toMatchObject({
      name: 'AuditLimitError',
      code: 'AUTH_REQUIRED',
      action: 'signup',
    })
    expect(new AuditLimitError('UPGRADE_REQUIRED')).toMatchObject({
      code: 'UPGRADE_REQUIRED',
      action: 'upgrade',
    })
    expect(new AuditLimitError('TOKEN_LIMIT')).toMatchObject({
      code: 'TOKEN_LIMIT',
      action: 'buy_credits',
    })
  })
})

describe('createAndEnqueueAudit', () => {
  beforeEach(() => {
    betaPolicy.enabled = false
    process.env.TOKEN_ENCRYPTION_KEY = '0'.repeat(64)
    vi.clearAllMocks()
    prismaMock.audit.findUnique.mockReset().mockResolvedValue(null)
    prismaMock.improvementAttempt.findFirst.mockReset().mockResolvedValue(null)
    prismaMock.project.findUnique.mockReset().mockResolvedValue(null)
    prismaMock.$queryRaw.mockImplementation(async query => query.sql?.includes('RETURNING a.id, a."dispatchLeaseUntil"')
      ? [{ id: 'audit-1', dispatchLeaseUntil: new Date(), dispatchAttempts: 1, createdAt: new Date(), recoveryUntil: null }]
      : [{ id: 'project-1', url: AUDIT_URL, canonicalHost: 'example.com' }])
    prismaMock.$executeRaw.mockResolvedValue(1)
    prismaMock.flag.findMany.mockReset().mockResolvedValue([])

    prismaMock.$transaction.mockImplementation(async (op: (tx: typeof prismaMock) => Promise<{ id: string }>) => {
      return op(prismaMock)
    })
    prismaMock.runRequest.findUnique.mockResolvedValue(null)
    prismaMock.runRequestKey.findUnique.mockResolvedValue(null)
    prismaMock.runRequest.create.mockResolvedValue({ id: 'setup-run' })
    prismaMock.outcomeFixture.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.audit.create.mockResolvedValue({ id: 'audit-1', parentId: null })
    prismaMock.audit.findFirst.mockResolvedValue(null)
    prismaMock.audit.count.mockResolvedValue(0)
    prismaMock.audit.update.mockResolvedValue({})
    prismaMock.audit.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.audit.findUniqueOrThrow.mockResolvedValue({ dispatchAttempts: 1, createdAt: new Date() })
    prismaMock.provisionalSite.findUnique.mockResolvedValue(null)
    prismaMock.provisionalSite.findMany.mockResolvedValue([])
    prismaMock.user.findUnique.mockResolvedValue(signedInUser())
    prismaMock.siteLifecycleEvent.create.mockResolvedValue({ id: 'event-1' })
    queueAdd.mockResolvedValue({ id: 'job-1' })
    checkAnonymousAuditAllowed.mockResolvedValue({ allowed: true })
    resolveIncludeAiForNewAudit.mockResolvedValue(false)
    wouldBlockNewCheckWithCredits.mockResolvedValue({ allowed: true })
    ensureProductProject.mockResolvedValue({ id: 'project-1', productIntelligence: null })
    prismaMock.project.findFirst.mockResolvedValue({ id: 'project-1', userId: 'user-1', url: AUDIT_URL, deletedAt: null, scanAccessEncrypted: null })
    ensureSiteForAudit.mockResolvedValue({
      siteId: 'project-1',
      kind: 'project',
      url: AUDIT_URL,
      canonicalHost: 'example.com',
      name: 'example.com',
      projectId: 'project-1',
      provisionalSiteId: null,
      primaryAuditId: 'audit-1',
      watchInterval: null,
      watchNextRunAt: null,
      watchLastRunAt: null,
      watchLastError: null,
      watchConsecutiveFailures: 0,
      userId: 'user-1',
    })
    assertPublicNavigationUrl.mockResolvedValue(new URL(AUDIT_URL))
    refreshUserUsagePeriod.mockResolvedValue(signedInUser())
    rollUserUsagePeriod.mockResolvedValue(signedInUser())
  })

  it('admits a beta analysis past the old quota at full depth', async () => {
    betaPolicy.enabled = true
    rollUserUsagePeriod.mockResolvedValue(signedInUser({ auditsUsed: 1000 }))
    wouldBlockNewCheckWithCredits.mockResolvedValue({ allowed: false, code: 'UPGRADE_REQUIRED' })
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(wouldBlockNewCheckWithCredits).not.toHaveBeenCalled()
    expect(prismaMock.audit.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ reviewDepth: 3 }) }))
  })

  it('refuses using an owned parent to attach a different website', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: 'user-1', status: 'COMPLETED', projectId: 'other-project', scanAccessEncrypted: null })
    await expect(createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })).rejects.toThrow('same Site')
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
  })

  it('clears old fixture approval and creates its private setup Audit and request inside one admission transaction', async () => {
    const executionSpec = { version: 1 as const, engine: 'progressive-v1' as const, targetUrl: AUDIT_URL, environment: 'production',
      scope: 'FIXTURE_SETUP' as const, fixtureSetup: { id: 'fixture', version: 2 }, checks: {}, outcomes: [], verificationTarget: null }
    await createAndEnqueueAudit({ admission: { kind: 'site-run', request: { id: 'setup-run', projectId: 'project-1', requestedByUserId: 'user-1', source: 'WEB', idempotencyKey: 'setup' }, executionSpec: executionSpec },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.outcomeFixture.updateMany).toHaveBeenCalledWith({ where: { id: 'fixture', projectId: 'project-1', version: 2, enabled: true },
      data: { authorizedAt: null, lastDryRunVersion: null, lastDryRunAt: null, lastDryRunResult: Prisma.DbNull } })
    expect(prismaMock.audit.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ isPublic: false, skipUsageCount: true }) }))
    expect(prismaMock.runRequest.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ auditId: 'audit-1', executionSpec: expect.objectContaining({ fixtureSetup: { id: 'fixture', version: 2 } }) }) }))
    expect(ensureProductProject).not.toHaveBeenCalled()
  })

  it.each(['original-owner', null])('admits an owned Site source without replacing its original creator: %s', async creator => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: creator, projectId: 'project-1', status: 'COMPLETED' })
    await createAndEnqueueAudit({ userId: 'user-1', url: AUDIT_URL, admission: { kind: 'site-run', parentId: 'parent-1',
      request: { id: 'retained-run', projectId: 'project-1', requestedByUserId: 'user-1', source: 'WEB', idempotencyKey: 'retained-source' },
      executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: AUDIT_URL, environment: 'production', scope: 'SITE',
        checks: {}, outcomes: [], verificationTarget: null } } })
    expect(prismaMock.audit.findUnique).toHaveBeenCalledWith({ where: { id: 'parent-1', projectId: 'project-1',
      project: { userId: 'user-1', deletedAt: null, user: { lifecycleStatus: 'ACTIVE' } } },
    select: { id: true, userId: true, projectId: true, status: true, reviewDepth: true, isPublic: true } })
    expect(prismaMock.audit.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      userId: 'user-1', projectId: 'project-1', parentId: 'parent-1',
    }) }))
  })

  it('refuses attaching a Site command to a parent from another Site', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: 'user-1', projectId: 'other-project', status: 'COMPLETED' })
    await expect(createAndEnqueueAudit({ admission: { kind: 'site-run', parentId: 'parent-1', request: { id: 'run', projectId: 'project-1', requestedByUserId: 'user-1', source: 'WEB', idempotencyKey: 'parent' }, executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: AUDIT_URL, environment: 'production', scope: 'SITE', checks: {}, outcomes: [], verificationTarget: null } },
    url: AUDIT_URL,
    userId: 'user-1' })).rejects.toThrow('same Site')
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it.each(['missing', 'changed'] as const)('refuses an early repair with %s original comparison facts before dispatch', async scenario => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: 'user-1', projectId: 'project-1', status: 'CHECKING' })
    const original = { version: 1 as const, flags: [{ id: 'flag-1', auditId: 'parent-1', source: 'DETERMINISTIC' as const,
      checkId: 'viewport-missing', fingerprint: 'check:viewport-missing', pageUrl: AUDIT_URL, affectedPaths: null,
      attentionPolicy: null, verificationRule: null, evidenceTargets: null, supportingObservations: null }] }
    if (scenario === 'changed') prismaMock.improvementAttempt.findFirst.mockResolvedValue({ id: 'attempt-1', sourceFlagIds: [],
      sourceObservations: { ...original, flags: original.flags.map(flag => ({ ...flag, pageUrl: 'https://example.com/other' })) } })
    await expect(createAndEnqueueAudit({ userId: 'user-1', url: AUDIT_URL, admission: {
      kind: 'site-run', parentId: 'parent-1', request: { id: 'run', projectId: 'project-1', requestedByUserId: 'user-1', source: 'WEB', idempotencyKey: 'early-repair' },
      executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: AUDIT_URL, environment: 'production', scope: 'DIAGNOSTIC',
        checks: { 'viewport-missing': 1 }, outcomes: [], verificationTarget: { kind: 'DIAGNOSTIC', attemptId: 'attempt-1',
          parentAuditId: 'parent-1', pageUrl: AUDIT_URL, checkId: 'viewport-missing' }, verificationSourceFlagIds: ['flag-1'], verificationSources: original },
    } })).rejects.toMatchObject({ status: scenario === 'missing' ? 404 : 409 })
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(prismaMock.runRequest.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it('refuses a changed fixture before creating its durable RunRequest or dispatching work', async () => {
    prismaMock.outcomeFixture.updateMany.mockResolvedValue({ count: 0 })
    await expect(createAndEnqueueAudit({ admission: { kind: 'site-run', request: { id: 'setup-run', projectId: 'project-1', requestedByUserId: 'user-1', source: 'WEB', idempotencyKey: 'setup' }, executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: AUDIT_URL, environment: 'production', scope: 'FIXTURE_SETUP',
        fixtureSetup: { id: 'fixture', version: 2 }, checks: {}, outcomes: [], verificationTarget: null } },
    url: AUDIT_URL,
    userId: 'user-1' })).rejects.toMatchObject({ status: 409 })
    expect(prismaMock.runRequest.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it('creates a reduced single-page teaser for anonymous visitors and tracks the cookie', async () => {
    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL })

    expect(result).toEqual({
      auditId: 'audit-1',
      status: 'QUEUED',
      reused: false,
      parentId: null,
      siteId: 'project-1',
    })
    expect(prismaMock.$transaction).toHaveBeenCalled()
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        url: AUDIT_URL,
        userId: null,
        projectId: null,
        scanAccessEncrypted: null,
        parentId: null,
        recheckTrigger: null,
        auditMode: 'SINGLE',
        skipUsageCount: false,
        status: 'QUEUED',
        progress: PIPELINE_PROGRESS.QUEUED,
        includeAi: false,
        journeyReviewIncluded: false,
        watchNotificationStatus: 'NOT_APPLICABLE',
        reviewDepth: 1,
      }),
      select: { id: true, parentId: true },
    })
    expect(trackAnonymousAuditId).toHaveBeenCalledWith('audit-1')
    // Reuse candidates are resolved from the visitor's own board first, so an
    // unscoped "any recent public scan of this URL" lookup is never issued.
    expect(prismaMock.provisionalSite.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sessionKey_canonicalHost: {
            sessionKey: 'anon-v1:testvisitor0000000',
            canonicalHost: 'example.com',
          },
        },
      })
    )
    expect(queueAdd).toHaveBeenCalledWith(
      'audit',
      { auditId: 'audit-1' },
      expect.objectContaining({ jobId: 'audit-1', attempts: 1 })
    )
  })

  it('blocks an anonymous visitor who already used the teaser scan', async () => {
    checkAnonymousAuditAllowed.mockResolvedValueOnce({
      allowed: false,
      code: 'AUTH_REQUIRED',
      action: 'signup',
      error:
        'You’ve used your free scan. Create a free account for fix prompts and more checks.',
    })

    await expect(createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL })).rejects.toMatchObject({
      name: 'AuditLimitError',
      code: 'AUTH_REQUIRED',
      action: 'signup',
      anonymousLimit: 'visitor',
    })
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it('reuses the visitor’s own completed scan of the same URL without enqueueing again', async () => {
    // The visitor already owns a board for this host from a recent scan.
    prismaMock.provisionalSite.findUnique.mockResolvedValueOnce({
      id: 'existing-visitor-site',
      primaryAuditId: 'recent-public',
    })
    prismaMock.audit.findFirst.mockResolvedValueOnce({
      id: 'recent-public',
      status: 'COMPLETED',
      parentId: null,
    })

    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    clientId: 'ip-1' })

    expect(result).toEqual({
      auditId: 'recent-public',
      status: 'COMPLETED',
      reused: true,
      parentId: null,
      siteId: 'p_existing-visitor-site',
    })
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
    expect(checkAnonymousAuditAllowed).not.toHaveBeenCalled()
    expect(enforceAnonymousIpSoftCeiling).not.toHaveBeenCalled()
    // The reused scan is still this visitor’s to claim. The old code skipped the
    // claim cookie on reuse, so a returning visitor signed up to an account that
    // did not contain their Site.
    expect(trackAnonymousAuditId).toHaveBeenCalledWith('recent-public')
    expect(prismaMock.audit.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'recent-public', userId: null }),
    }))
    expect(assertPublicNavigationUrl).not.toHaveBeenCalled()
    expect(ensureSiteForAudit).not.toHaveBeenCalled()
  })

  it('reuses the visitor’s own in-progress scan of the same URL', async () => {
    prismaMock.provisionalSite.findUnique.mockResolvedValueOnce({
      id: 'existing-visitor-site',
      primaryAuditId: 'live-public',
    })
    prismaMock.audit.findFirst.mockResolvedValueOnce({
      id: 'live-public',
      status: 'CHECKING',
      parentId: null,
    })

    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL })

    expect(result).toEqual({
      auditId: 'live-public',
      status: 'CHECKING',
      reused: true,
      parentId: null,
      siteId: 'p_existing-visitor-site',
    })
    expect(queueAdd).not.toHaveBeenCalled()
    expect(trackAnonymousAuditId).toHaveBeenCalledWith('live-public')
  })

  it('starts a new board when this browser’s site for the website was already claimed', async () => {
    prismaMock.provisionalSite.findUnique.mockResolvedValue({
      id: 'claimed-visitor-site',
      primaryAuditId: 'claimed-scan',
      claimedProjectId: 'someone-elses-project',
    })
    ensureSiteForAudit.mockResolvedValueOnce({
      siteId: 'p_fresh',
      kind: 'provisional',
      url: AUDIT_URL,
      canonicalHost: 'example.com',
      name: 'example.com',
      projectId: null,
      provisionalSiteId: 'fresh',
      primaryAuditId: 'audit-1',
      watchInterval: null,
      watchNextRunAt: null,
      watchLastRunAt: null,
      watchLastError: null,
      watchConsecutiveFailures: 0,
      userId: null,
    })

    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    clientId: 'ip-2' })

    expect(rotateVisitorKey).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ auditId: 'audit-1', reused: false, siteId: 'p_fresh' })
    expect(prismaMock.audit.create).toHaveBeenCalled()
    expect(ensureSiteForAudit).toHaveBeenCalledWith(
      expect.objectContaining({ sessionKey: 'anon-v1:freshvisitor000000' }),
      prismaMock
    )
  })

  it('does not reuse another visitor’s scan of the same URL', async () => {
    // This visitor has no board for the host, so a recent public scan belonging
    // to someone else must not be handed over. `provisionalSite.findUnique`
    // resolving null is exactly that state.
    prismaMock.provisionalSite.findUnique.mockResolvedValueOnce(null)

    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    clientId: 'ip-2' })

    expect(result.reused).toBe(false)
    expect(result.auditId).toBe('audit-1')
    expect(prismaMock.audit.create).toHaveBeenCalled()
    // Reuse is resolved through the visitor’s own board, never a bare URL match.
    expect(prismaMock.provisionalSite.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sessionKey_canonicalHost: {
            sessionKey: 'anon-v1:testvisitor0000000',
            canonicalHost: 'example.com',
          },
        },
      })
    )
  })

  it('enforces the IP soft ceiling for anonymous creates with a client id', async () => {
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    clientId: 'ip-1' })

    expect(enforceAnonymousIpSoftCeiling).toHaveBeenCalledWith('ip-1')
  })

  it('offers normal signup when the anonymous IP allowance is used without admitting another scan', async () => {
    enforceAnonymousIpSoftCeiling.mockRejectedValueOnce(new RateLimitError(604800))

    await expect(createAndEnqueueAudit({ admission: { kind: 'new-check' }, url: AUDIT_URL, clientId: 'ip-1' }))
      .rejects.toMatchObject({ name: 'AuditLimitError', code: 'AUTH_REQUIRED', action: 'signup',
        message: ANONYMOUS_CHECK_LIMIT_COPY.network, anonymousLimit: 'network' })
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
    expect(trackAnonymousAuditId).not.toHaveBeenCalled()
  })

  it.each([new RateLimitUnavailableError(30), new Error('Admission unavailable')])(
    'preserves an anonymous allowance infrastructure failure without treating it as a signup decision: %s', async error => {
      enforceAnonymousIpSoftCeiling.mockRejectedValueOnce(error)

      await expect(createAndEnqueueAudit({ admission: { kind: 'new-check' }, url: AUDIT_URL, clientId: 'ip-1' }))
        .rejects.toBe(error)
      expect(prismaMock.audit.create).not.toHaveBeenCalled()
      expect(queueAdd).not.toHaveBeenCalled()
    })

  it('runs the full pipeline for signed-in checks and ensures the product project', async () => {
    resolveIncludeAiForNewAudit.mockResolvedValue(true)
    prismaMock.user.findUnique.mockResolvedValueOnce(
      signedInUser({ plan: 'BUILDER', deepReviewsLimit: 3, deepReviewsUsed: 0 })
    )

    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(result).toEqual({
      auditId: 'audit-1',
      status: 'QUEUED',
      reused: false,
      parentId: null,
      siteId: 'project-1',
    })
    expect(ensureProductProject).toHaveBeenCalledWith('user-1', AUDIT_URL, prismaMock)
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-1',
          projectId: 'project-1',
          parentId: null,
          recheckTrigger: null,
          auditMode: 'CRITICAL_PATH',
          skipUsageCount: false,
          status: 'QUEUED',
          includeAi: true,
          journeyReviewIncluded: true,
          watchNotificationStatus: 'NOT_APPLICABLE',
          progress: PIPELINE_PROGRESS.QUEUED,
          scanAccessEncrypted: null,
          url: AUDIT_URL,
        }),
      select: { id: true, parentId: true },
    })
    expect(prismaMock.$executeRaw.mock.calls.filter(([query]) =>
      Array.isArray(query) && query.join('').includes('pg_advisory_xact_lock'))).toHaveLength(1)
    expect(trackAnonymousAuditId).not.toHaveBeenCalled()
  })

  it('resumes the active manual Product Review without charging or enqueueing again', async () => {
    prismaMock.audit.findFirst.mockResolvedValueOnce({
      id: 'active-review',
      status: 'CHECKING',
      parentId: 'actual-parent',
    })

    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(result).toEqual({
      auditId: 'active-review',
      status: 'CHECKING',
      reused: true,
      parentId: 'actual-parent',
      siteId: 'project-1',
    })
    expect(prismaMock.audit.findFirst).toHaveBeenCalledWith({
      where: {
        projectId: 'project-1',
        status: { notIn: ['COMPLETED', 'FAILED'] },
        OR: [{ recheckTrigger: null }, { recheckTrigger: 'MANUAL' }],
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, parentId: true },
    })
    expect(wouldBlockNewCheckWithCredits).not.toHaveBeenCalled()
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it('includes path review even when legacy deep-review counters are exhausted', async () => {
    prismaMock.user.findUnique.mockResolvedValue(
      signedInUser({ plan: 'BUILDER', deepReviewsUsed: 3, deepReviewsLimit: 3 })
    )
    rollUserUsagePeriod.mockResolvedValue(
      signedInUser({ plan: 'BUILDER', deepReviewsUsed: 3, deepReviewsLimit: 3 })
    )
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ journeyReviewIncluded: true }),
      select: { id: true, parentId: true },
    })
  })

  it('rejects a signed-in user at their check limit', async () => {
    prismaMock.user.findUnique.mockResolvedValue(signedInUser({ auditsUsed: 3 }))
    prismaMock.audit.count.mockResolvedValueOnce(0)
    wouldBlockNewCheckWithCredits.mockResolvedValueOnce({
      allowed: false,
      code: 'UPGRADE_REQUIRED',
      action: 'upgrade',
      error: 'New URL check limit reached. Upgrade to continue.',
    })

    await expect(createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })).rejects.toMatchObject(
      {
        name: 'AuditLimitError',
        code: 'UPGRADE_REQUIRED',
        action: 'upgrade',
      }
    )
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it('treats revoked paid subscriptions as FREE for the hard gate', async () => {
    prismaMock.user.findUnique.mockResolvedValue(
      signedInUser({ plan: 'BUILDER', auditsUsed: 25, auditsLimit: 25, subscriptionStatus: 'CANCELED' })
    )
    prismaMock.audit.count.mockResolvedValueOnce(0)

    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(wouldBlockNewCheckWithCredits).toHaveBeenCalledWith(
      expect.objectContaining({ plan: 'FREE' }),
      0
    )
  })

  it('keeps non-Watch skipUsageCount retries inside the manual Review lock', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: 'user-1', status: 'FAILED', projectId: 'project-1' })
    await createAndEnqueueAudit({ admission: { kind: 'retry', parentId: 'parent-1' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
    expect(wouldBlockNewCheckWithCredits).not.toHaveBeenCalled()
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'user-1', skipUsageCount: true }),
      select: { id: true, parentId: true },
    })
  })

  it('meters Watch creation inside the usage admission transaction', async () => {
    prismaMock.user.findUnique.mockResolvedValue(signedInUser({ plan: 'BUILDER', subscriptionStatus: 'ACTIVE' }))
    prismaMock.audit.findUnique
      .mockResolvedValueOnce({
        id: 'parent-1',
        userId: 'user-1',
        status: 'COMPLETED',
      })
      .mockResolvedValueOnce({
        projectId: 'project-1',
        scanAccessEncrypted: null,
      })
    await createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', trigger: 'WATCH', allowance: (false) ? 'included' : 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ recheckTrigger: 'WATCH', skipUsageCount: false }),
      select: { id: true, parentId: true },
    })
  })

  it('requires sign-in to continue from an existing report', async () => {
    prismaMock.audit.findUnique.mockResolvedValueOnce({ id: 'parent-1', userId: 'user-1', status: 'COMPLETED' })
    await expect(
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL })
    ).rejects.toMatchObject({ name: 'ParentAuditError', status: 401 })
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
  })

  it('admits a fresh linked anonymous retry, retains privacy and identity, and never reuses the failed parent', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: null, status: 'FAILED', reviewDepth: 1, isPublic: false })
    prismaMock.provisionalSite.findUnique.mockResolvedValue({ primaryAuditId: 'parent-1' })
    prismaMock.audit.findFirst.mockResolvedValueOnce({ id: 'parent-1' }).mockResolvedValueOnce(null)
    ensureSiteForAudit.mockResolvedValue({ siteId: 'p_existing', kind: 'provisional', projectId: null, userId: null })
    await createAndEnqueueAudit({ admission: { kind: 'retry', parentId: 'parent-1' },
    url: AUDIT_URL,
    visitorKey: 'original-private-visitor',
    auditMode: 'SINGLE' })
    expect(prismaMock.audit.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      parentId: 'parent-1', isPublic: false, skipUsageCount: true, auditMode: 'SINGLE', reviewDepth: 1,
      executionSpec: expect.objectContaining({ publicPreviewRetry: 'v1' }),
    }) }))
    expect(prismaMock.audit.findFirst).toHaveBeenCalledTimes(2)
    expect(ensureSiteForAudit).toHaveBeenCalledWith(expect.objectContaining({ sessionKey: 'original-private-visitor' }), prismaMock)
    expect(trackAnonymousAuditId).toHaveBeenCalledWith('audit-1')
    expect(checkAnonymousAuditAllowed).not.toHaveBeenCalled()
    expect(enforceAnonymousIpSoftCeiling).not.toHaveBeenCalled()
  })

  it('does not permit a failed parent on an ordinary recheck', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: 'user-1', status: 'FAILED', reviewDepth: 1, isPublic: false })
    await expect(createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })).rejects.toMatchObject({ status: 400 })
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
  })

  it('rejects re-checks on missing, foreign, or incomplete parents', async () => {
    prismaMock.audit.findUnique.mockResolvedValueOnce(null)
    await expect(
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })
    ).rejects.toMatchObject({ name: 'ParentAuditError', status: 404 })

    prismaMock.audit.findUnique.mockResolvedValueOnce({
      id: 'parent-1',
      userId: 'other-user',
      status: 'COMPLETED',
    })
    await expect(
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })
    ).rejects.toMatchObject({ name: 'ParentAuditError', status: 403 })

    prismaMock.audit.findUnique.mockResolvedValueOnce({
      id: 'parent-1',
      userId: 'user-1',
      status: 'CHECKING',
    })
    await expect(
      createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })
    ).rejects.toMatchObject({ name: 'ParentAuditError', status: 400 })

    expect(prismaMock.audit.create).not.toHaveBeenCalled()
  })

  it('inherits the parent project and runs a full monitoring re-check', async () => {
    prismaMock.user.findUnique.mockResolvedValue(signedInUser({ plan: 'BUILDER', subscriptionStatus: 'ACTIVE' }))
    prismaMock.audit.findUnique.mockResolvedValue({
      id: 'parent-1',
      userId: 'user-1',
      status: 'COMPLETED',
      projectId: 'project-1',
      scanAccessEncrypted: null,
    })

    await createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', trigger: 'WATCH', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(ensureProductProject).toHaveBeenCalledWith('user-1', AUDIT_URL, prismaMock)
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        projectId: 'project-1',
        parentId: 'parent-1',
        recheckTrigger: 'WATCH',
        watchNotificationStatus: 'PENDING',
        monitoringMode: 'FULL',
        auditMode: 'CRITICAL_PATH',
      }),
      select: { id: true, parentId: true },
    })
  })

  it('defaults parented re-checks to a MANUAL trigger', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({
      id: 'parent-1',
      userId: 'user-1',
      status: 'COMPLETED',
      projectId: 'project-1',
      scanAccessEncrypted: null,
    })

    await createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        parentId: 'parent-1',
        recheckTrigger: 'MANUAL',
        watchNotificationStatus: 'NOT_APPLICABLE',
      }),
      select: { id: true, parentId: true },
    })
  })

  it('creates an owned Site request and its execution atomically before enqueue', async () => {
    await createAndEnqueueAudit({ admission: { kind: 'site-run', request: { id: 'run-1', projectId: 'project-1', requestedByUserId: 'user-1', source: 'WEB', idempotencyKey: 'private-site' },
      executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: AUDIT_URL, environment: 'production', scope: 'SITE', checks: {}, outcomes: [], verificationTarget: null } },
      url: AUDIT_URL, userId: 'user-1' })
    expect(prismaMock.audit.create.mock.calls[0][0].data.isPublic).toBe(false)
    expect(prismaMock.runRequest.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ id: 'run-1', auditId: 'audit-1' }) }))
    expect(prismaMock.runRequest.updateMany).not.toHaveBeenCalled()
  })

  it('creates the first signed-in analysis privately before a Site request exists', async () => {
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.audit.create.mock.calls[0][0].data.isPublic).toBe(false)
  })

  it('keeps an ordinary owned recheck private when its historical parent is public', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: 'user-1', status: 'COMPLETED',
      projectId: 'project-1', scanAccessEncrypted: null, isPublic: true })
    await createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.audit.create.mock.calls[0][0].data.isPublic).toBe(false)
  })

  it('preserves public evidence visibility for an explicit retry of a public failed report', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ id: 'parent-1', userId: 'user-1', status: 'FAILED',
      projectId: 'project-1', scanAccessEncrypted: null, reviewDepth: 1, isPublic: true })
    await createAndEnqueueAudit({ admission: { kind: 'retry', parentId: 'parent-1' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.audit.create.mock.calls[0][0].data.isPublic).toBe(true)
  })

  it('creates the anonymous first analysis privately and tracks its creator claim', async () => {
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    visitorKey: 'private-visitor' })
    expect(prismaMock.audit.create.mock.calls[0][0].data.isPublic).toBe(false)
    expect(trackAnonymousAuditId).toHaveBeenCalledWith('audit-1')
  })

  it('uses current Site access instead of credentials retained on the parent', async () => {
    const config = { httpBasic: { username: 'preview', password: 'new-secret' } }
    const encrypted = encryptScanAccess({ httpBasic: { username: 'preview', password: 'old-secret' } })
    prismaMock.project.findFirst.mockResolvedValue({ id: 'project-1', userId: 'user-1', scanAccessAuthorizedByUserId: 'user-1', url: AUDIT_URL, deletedAt: null, scanAccessEncrypted: encryptScanAccess(config) })
    prismaMock.audit.findUnique.mockResolvedValue({
      id: 'parent-1',
      userId: 'user-1',
      status: 'COMPLETED',
      projectId: 'project-1',
      scanAccessEncrypted: encrypted,
    })

    await createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })

    const created = prismaMock.audit.create.mock.calls[0][0].data
    expect(decryptScanAccess(created.scanAccessEncrypted)).toEqual(config)
    expect(created.isPublic).toBe(false)
  })

  it.each([{ scanAccess: null }, { useProjectScanAccess: false }])('seals a public access decision despite configured Site credentials: %s', async options => {
    prismaMock.project.findFirst.mockResolvedValue({ id: 'project-1', userId: 'user-1', url: AUDIT_URL, deletedAt: null,
      scanAccessEncrypted: encryptScanAccess({ headers: { Authorization: 'SECRET' } }) })
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1',
    ...options })
    expect(prismaMock.audit.create.mock.calls[0][0].data).toMatchObject({ scanAccessEncrypted: null,
      executionSpec: { scanAccess: { kind: 'public', origin: 'https://example.com' } } })
  })

  it('respects explicit scan access over project inheritance', async () => {
    const inheritedConfig = { httpBasic: { username: 'inherited', password: 'old' } }
    const explicitConfig = { httpBasic: { username: 'explicit', password: 'new' } }
    prismaMock.project.findUnique.mockResolvedValue({
      scanAccessEncrypted: encryptScanAccess(inheritedConfig),
    })

    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1',
    scanAccess: explicitConfig })

    const created = prismaMock.audit.create.mock.calls[0][0].data
    expect(decryptScanAccess(created.scanAccessEncrypted)).toEqual(explicitConfig)
  })

  it('carries attribution fields onto the audit row', async () => {
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1',
    attribution: {
        normalizedDomain: 'example.com',
        source: 'HOMEPAGE',
        referrer: null,
        utmSource: 'ads',
        utmMedium: 'cpc',
        utmCampaign: null,
        gclid: null,
        fbclid: null,
      } })

    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        normalizedDomain: 'example.com',
        source: 'HOMEPAGE',
        referrer: null,
        utmSource: 'ads',
        utmMedium: 'cpc',
        utmCampaign: null,
        gclid: null,
        fbclid: null,
      }),
      select: { id: true, parentId: true },
    })
  })

  it('retains admitted work for scheduler dispatch when the queue is unavailable', async () => {
    const queueError = new Error('queue down')
    queueAdd.mockRejectedValueOnce(queueError)

    await expect(createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL })).resolves.toMatchObject({ auditId: 'audit-1', status: 'QUEUED' })
    expect(prismaMock.$executeRaw).toHaveBeenCalledWith(expect.objectContaining({
      sql: expect.stringContaining(`"dispatchError" = 'Queue admission is temporarily unavailable.', "dispatchNextAt" = ?`),
    }))
    expect(prismaMock.audit.update).not.toHaveBeenCalled()
  })

  it('retries transient serializable conflicts before creating', async () => {
    let calls = 0
    prismaMock.$transaction.mockImplementation(async (op: (tx: typeof prismaMock) => Promise<{ id: string }>) => {
      calls += 1
      if (calls <= 2) {
        throw new Prisma.PrismaClientKnownRequestError('serializable conflict', {
          code: 'P2034',
          clientVersion: '6.0.0',
        })
      }
      return op(prismaMock)
    })

    const result = await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })

    expect(result).toEqual({
      auditId: 'audit-1',
      status: 'QUEUED',
      reused: false,
      parentId: null,
      siteId: 'project-1',
    })
    expect(calls).toBe(3)
  })

  it('does not retry non-conflict transaction errors', async () => {
    prismaMock.$transaction.mockRejectedValueOnce(new Error('db unreachable'))

    await expect(
      createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })
    ).rejects.toThrow('db unreachable')
  })

  it('rejects invalid URLs', async () => {
    assertPublicNavigationUrl.mockRejectedValueOnce(
      new Error('Enter a valid URL like https://yoursite.com')
    )

    await expect(createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: 'not-a-url' })).rejects.toThrow(
      'Enter a valid URL'
    )
    expect(prismaMock.audit.create).not.toHaveBeenCalled()
    expect(queueAdd).not.toHaveBeenCalled()
  })

  it('stores reviewDepth 1 for anonymous teasers and Free accounts', async () => {
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL })
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reviewDepth: 1 }),
      select: { id: true, parentId: true },
    })

    prismaMock.audit.create.mockClear()
    prismaMock.user.findUnique.mockResolvedValue(signedInUser({ plan: 'FREE' }))
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reviewDepth: 1 }),
      select: { id: true, parentId: true },
    })
  })

  it('attaches the consented journey key and guide label only to lifecycle telemetry', async () => {
    const journeyId = `ffj_${'d'.repeat(32)}`
    const guideEntry = 'website-online-but-not-working'
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    attribution: {
        normalizedDomain: 'example.com',
        source: 'HOMEPAGE',
        referrer: null,
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
        gclid: null,
        fbclid: null,
        journeyId,
        guideEntry,
      } })

    expect(prismaMock.siteLifecycleEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        idempotencyKey: 'analyze_started:audit-1',
        properties: expect.objectContaining({
          anonymous: true,
          journeyId,
          guideEntry,
        }),
      }),
    })
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.not.objectContaining({ journeyId }),
      select: { id: true, parentId: true },
    })
    expect(prismaMock.audit.create.mock.calls[0][0].data).not.toHaveProperty('guideEntry')
  })

  it('stores reviewDepth from the owner plan for Pro and Studio', async () => {
    prismaMock.user.findUnique.mockResolvedValue(signedInUser({ plan: 'BUILDER' }))
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reviewDepth: 2 }),
      select: { id: true, parentId: true },
    })

    prismaMock.audit.create.mockClear()
    prismaMock.user.findUnique.mockResolvedValue(signedInUser({ plan: 'TEAM' }))
    await createAndEnqueueAudit({ admission: { kind: 'new-check' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reviewDepth: 3 }),
      select: { id: true, parentId: true },
    })
  })

  it('copies stored reviewDepth onto update reviews and Watch', async () => {
    prismaMock.user.findUnique.mockResolvedValue(signedInUser({ plan: 'BUILDER', subscriptionStatus: 'ACTIVE' }))
    prismaMock.audit.findUnique.mockResolvedValue({
      id: 'parent-1',
      userId: 'user-1',
      status: 'COMPLETED',
      projectId: 'project-1',
      scanAccessEncrypted: null,
      reviewDepth: 3,
    })
    await createAndEnqueueAudit({ admission: { kind: 'update', parentId: 'parent-1', trigger: 'WATCH', allowance: 'metered' },
    url: AUDIT_URL,
    userId: 'user-1' })
    expect(prismaMock.audit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reviewDepth: 3, parentId: 'parent-1' }),
      select: { id: true, parentId: true },
    })
  })
})

// Exercise historical allowances and beta access independently.
vi.mock('@/lib/billing/beta-policy', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/billing/beta-policy')>(),
  get OPEN_BETA_ACCESS() { return betaPolicy.enabled },
  hasOpenBetaAccess: (account: unknown) => betaPolicy.enabled && account != null,
}))
