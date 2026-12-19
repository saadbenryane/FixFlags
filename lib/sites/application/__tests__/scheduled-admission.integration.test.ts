import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import * as transactions from '@/lib/billing/product-transaction'
import { requestScheduledSiteRun } from '../scheduled-runs'
import { setProjectWatch } from '../monitoring-settings'
import { processDueProjectWatches } from '@/lib/audit/project-watch'
import { initializeDefaultMonitoring } from '../default-monitoring'
import { requestSiteRun } from '../run-requests'
import { commitScheduledRun, reconcileScheduledCompletions, settleIdleScheduledCare } from '../scheduled-completion'
import * as scheduledCompletion from '../scheduled-completion'
import { updateOwnedSiteIdentity } from '../settings-commands'
import { dispatchAudit } from '@/lib/audit/dispatch'
import { expireUnownedExecution } from '@/lib/audit/execution-ownership'
import { reconcileOutcomeRunsForAudit } from '../run-reconciliation'
import { fixedClock } from '@/lib/time/clock'
import { calcWatchNextRun } from '@/lib/audit/watch-interval'
import { saveOwnedReportProductContract } from '@/lib/audit/save-product-contract'
import { buildUserProductContract } from '@/lib/audit/product-contract'
import { PATCH as patchSiteSettings } from '@/app/api/sites/[siteId]/settings/route'
import { GET as readSite } from '@/app/api/sites/[siteId]/route'
import { JOURNEY_FOCUS_OBSERVATION } from '@/lib/audit/flow/journey-focus-observation'
import { SITE_NAME_OBSERVATION } from '@/lib/audit/checks/site-name-observation'
import { JOURNEY_FOCUS_ADMISSION } from '../observed-site-context'

const queue = vi.hoisted(() => ({ add: vi.fn(async () => ({ id: 'queued' })) }))
const session = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', async () => (await import('@/lib/audit/__tests__/dns-fixture')).dnsFixture({
  resolve4: async hostname => hostname === 'example.com' || hostname === 'example.org' || hostname.endsWith('.example.com') ? ['203.0.114.1'] : [],
  resolve6: async () => [],
}))
vi.mock('@/lib/queue/client', () => ({ getAuditQueue: () => queue }))
vi.mock('@/lib/audit/ai-report-entitlement', () => ({ resolveIncludeAiForNewAudit: async () => false }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: session } } }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }))

const run = process.env.DEFAULT_MONITORING_DB_REQUIRED === 'true' ? describe : describe.skip
run('scheduled admission against the current monitoring claim', () => {
  let userId: string, projectId: string, now: Date, scheduledAt: Date, leaseUntil: Date
  beforeEach(async () => {
    const target = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(target.pathname))
      throw new Error('Use the disposable execution verifier')
    queue.add.mockReset().mockResolvedValue({ id: 'queued' })
    now = new Date(); scheduledAt = new Date(now.getTime() - 60_000); leaseUntil = new Date(now.getTime() + 600_000)
    userId = 'scheduled-admission-' + randomUUID()
    session.mockReset().mockResolvedValue({ user: { id: userId } })
    await prisma.user.create({ data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE', id: userId, email: userId + '@example.test' } })
    const project = await prisma.project.create({ data: { userId, name: 'Scheduled admission', url: 'https://example.com/',
      canonicalHost: 'example.com', watchInterval: 'WEEKLY', watchNextRunAt: scheduledAt,
      watchLastAttemptAt: now, watchLeaseUntil: leaseUntil, accountChecksEnabled: false, notificationLevel: 'OFF' } })
    projectId = project.id
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await prisma.user.deleteMany({ where: { id: userId } })
  })

  const input = () => ({ projectId, userId, interval: 'weekly' as const, scheduledAt, now,
    claim: { attemptedAt: now, leaseUntil } })

  async function idleSource() {
    return prisma.audit.create({ data: { projectId, userId, url: 'https://example.com/', status: 'COMPLETED',
      createdAt: new Date(now.getTime() - 3600_000), completedAt: new Date(now.getTime() - 3599_000),
      pages: { create: { url: 'https://example.com/', normalizedUrl: 'https://example.com/', position: 0, role: 'primary', status: 'COMPLETED' } },
      executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: 'https://example.com/',
        environment: 'production', checks: {}, outcomes: [], verificationTarget: null } } })
  }
  const idleInput = () => ({ projectId, userId, targetUrl: 'https://example.com/', interval: 'weekly' as const,
    everyMinutes: null, admittedAt: now, claim: { ...input().claim, targetUrl: 'https://example.com/', interval: 'weekly' as const,
      everyMinutes: null, scheduledAt } })

  it('carries an explicit private Settings choice into Watch and returns to automatic ordering when cleared', async () => {
    const originalContext = {
      purpose: 'Help visitors find a service', firstValueJourney: 'Compare pricing and pick a plan.',
      criticalOutcomes: ['Reach the right destination'], source: 'user', updatedAt: now.toISOString(),
    }
    await prisma.project.update({ where: { id: projectId }, data: { productIntelligence: originalContext } })
    const endpoint = `https://fixflags.test/api/sites/${projectId}`
    const context = { params: Promise.resolve({ siteId: projectId }) }
    const save = (journeyFocus: string | null) => patchSiteSettings(new Request(endpoint + '/settings', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ journeyFocus }),
    }), context)

    const stranger = await prisma.user.create({ data: { email: randomUUID() + '@example.test' } })
    try {
      session.mockResolvedValue({ user: { id: stranger.id } })
      expect((await save('CONTACT')).status).toBe(404)
      expect((await readSite(new Request(endpoint + '?scope=settings'), context)).status).toBe(404)
    } finally {
      await prisma.user.delete({ where: { id: stranger.id } })
      session.mockResolvedValue({ user: { id: userId } })
    }

    expect((await save('UNSUPPORTED')).status).toBe(400)
    const settings = await save('CONTACT')
    expect(settings.status).toBe(200)
    expect(settings.headers.get('cache-control')).toBe('private, no-store')
    expect(await settings.json()).toEqual({ ok: true, journeyFocus: 'CONTACT' })
    expect(await (await readSite(new Request(endpoint + '?scope=settings'), context)).json())
      .toMatchObject({ settings: { journeyFocus: 'CONTACT' } })
    expect((await (await readSite(new Request(endpoint), context)).json()).settings).not.toHaveProperty('journeyFocus')

    const scheduled = await requestScheduledSiteRun(input())
    const priority = (id: string) => prisma.audit.findUniqueOrThrow({ where: { id }, select: { journeyPriority: true } })
    expect(await priority(scheduled.auditId!)).toEqual({ journeyPriority: ['contact-support'] })
    expect(await (await save(null)).json()).toEqual({ ok: true, journeyFocus: null })
    expect(await priority(scheduled.auditId!)).toEqual({ journeyPriority: ['contact-support'] })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { productIntelligence: true, accountChecksEnabled: true } }))
      .toEqual({ productIntelligence: originalContext, accountChecksEnabled: false })

    await prisma.audit.update({ where: { id: scheduled.auditId! }, data: { status: 'COMPLETED', completedAt: new Date() } })
    await prisma.runRequest.update({ where: { id: scheduled.runId! }, data: { status: 'COMPLETED', completedAt: new Date(), leaseUntil: null } })
    const next = await requestSiteRun({ projectId, userId, scope: 'SITE', source: 'WEB', outcomeIds: [] })
    expect(await priority(next.auditId!)).toEqual({ journeyPriority: ['pricing-evaluation'] })
  })

  it('uses an owned observed journey when automatic, then retires it when the next review lacks comparable evidence', async () => {
    const source = await idleSource()
    const observedAt = new Date(source.completedAt!.getTime() - 1_000).toISOString()
    const task = await prisma.auditExecutionTask.create({ data: { auditId: source.id, targetKey: 'task:p0:flow',
      pageUrl: source.url, source: 'EXECUTION', status: 'COMPLETED', workState: 'COMPLETED', workKind: 'flow' } })
    const receipt = await prisma.auditVerificationReceipt.create({ data: {
      auditId: source.id, taskId: task.id, targetKey: JOURNEY_FOCUS_OBSERVATION, scopeKey: 'CONTACT',
      pageUrl: source.url, source: 'EXECUTION', status: 'COMPLETED', detail: { version: 1, focus: 'CONTACT', observedAt },
    } })
    const endpoint = `https://fixflags.test/api/sites/${projectId}`
    const context = { params: Promise.resolve({ siteId: projectId }) }
    const settings = async () => (await readSite(new Request(endpoint + '?scope=settings'), context)).json()
    expect(await settings()).toMatchObject({ settings: { journeyFocus: null, observedJourneyFocus: { focus: 'CONTACT', observedAt } } })
    expect((await (await readSite(new Request(endpoint), context)).json()).settings).not.toHaveProperty('observedJourneyFocus')

    const check = () => requestSiteRun({ projectId, userId, source: 'WEB', scope: 'SITE', outcomeIds: [] })
    const observed = await check()
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: observed.auditId! } })).toMatchObject({ journeyPriority: ['contact-support'] })
    expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: observed.auditId!, targetKey: JOURNEY_FOCUS_ADMISSION } }))
      .toMatchObject({ detail: { focus: 'CONTACT', observedAt, sourceAuditId: source.id, sourceReceiptId: receipt.id } })
    await prisma.audit.update({ where: { id: observed.auditId! }, data: { status: 'COMPLETED', completedAt: new Date() } })
    await prisma.runRequest.update({ where: { id: observed.runId }, data: { status: 'COMPLETED', completedAt: new Date(), leaseUntil: null } })
    expect((await settings()).settings).not.toHaveProperty('observedJourneyFocus')
    const next = await check()
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: next.auditId! } })).toMatchObject({ journeyPriority: [] })
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: observed.auditId! } })).toMatchObject({ journeyPriority: ['contact-support'] })
  })

  it('keeps a homepage name suggestion private and changes the workspace name only on owner confirmation', async () => {
    const source = await idleSource()
    const observedAt = source.createdAt.toISOString()
    const task = await prisma.auditExecutionTask.create({ data: { auditId: source.id, targetKey: 'task:p0:browser',
      pageUrl: source.url, source: 'EXECUTION', status: 'COMPLETED', workState: 'COMPLETED', workKind: 'browser' } })
    await prisma.auditVerificationReceipt.create({ data: { auditId: source.id, taskId: task.id,
      pageUrl: source.url, targetKey: SITE_NAME_OBSERVATION, scopeKey: 'product', source: 'EXECUTION', status: 'COMPLETED',
      detail: { version: 1, name: 'Northside Bookkeeping', observedAt } } })
    const endpoint = `https://fixflags.test/api/sites/${projectId}`
    const context = { params: Promise.resolve({ siteId: projectId }) }
    const read = (scope = '') => readSite(new Request(endpoint + scope), context)
    const save = (siteName: string) => patchSiteSettings(new Request(endpoint + '/settings', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ siteName }),
    }), context)

    const stranger = await prisma.user.create({ data: { email: randomUUID() + '@example.test' } })
    try {
      session.mockResolvedValue({ user: { id: stranger.id } })
      expect((await save('Foreign name')).status).toBe(404)
      expect((await read('?scope=settings')).status).toBe(404)
    } finally {
      await prisma.user.delete({ where: { id: stranger.id } })
      session.mockResolvedValue({ user: { id: userId } })
    }

    expect(await (await read('?scope=settings')).json()).toMatchObject({ site: { name: 'Scheduled admission' },
      settings: { observedSiteName: { name: 'Northside Bookkeeping', observedAt } } })
    expect((await (await read()).json()).settings).not.toHaveProperty('observedSiteName')
    expect((await save('\u202eMisleading name')).status).toBe(400)

    const monitoring = () => prisma.project.findUniqueOrThrow({ where: { id: projectId },
      select: { url: true, watchTargetRevision: true, watchNextRunAt: true, watchLeaseUntil: true } })
    const schedule = await monitoring()
    const response = await save(' Northside Bookkeeping ')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.json()).toEqual({ ok: true, siteName: 'Northside Bookkeeping' })
    expect(await monitoring()).toEqual(schedule)
    const current = await (await read('?scope=settings')).json()
    expect(current.site.name).toBe('Northside Bookkeeping')
    expect(current.settings).not.toHaveProperty('observedSiteName')
  })

  it('uses saved owner context in a scheduled review and preserves that order after a later correction', async () => {
    const report = await idleSource()
    const priorWeek = new Date(now.getTime() - 8 * 86_400_000)
    await prisma.audit.update({ where: { id: report.id }, data: { createdAt: priorWeek, completedAt: priorWeek } })
    const save = (firstValueJourney: string) => saveOwnedReportProductContract(report.id, userId, buildUserProductContract({
      purpose: 'Help visitors find a service',
      firstValueJourney,
      criticalOutcomes: ['Reach the right destination'],
    }))
    await save('Contact the team for a private quote.')
    const scheduled = await requestScheduledSiteRun(input())
    expect(scheduled).toMatchObject({ reused: false, runId: expect.any(String), auditId: expect.any(String) })
    const read = (id: string) => prisma.audit.findUniqueOrThrow({ where: { id }, select: { executionSpec: true, journeyPriority: true } })
    const original = await read(scheduled.auditId!)
    expect(original).toMatchObject({ executionSpec: { scope: 'SITE' }, journeyPriority: ['contact-support'] })
    expect(JSON.stringify(original)).not.toContain('private quote')
    expect((await prisma.runRequest.findUniqueOrThrow({ where: { id: scheduled.runId! } })).executionSpec).toEqual(original.executionSpec)

    await save('Sign up for a trial.')
    expect(await read(scheduled.auditId!)).toEqual(original)
    expect(await requestScheduledSiteRun({ ...input(), claim: undefined })).toMatchObject({
      runId: scheduled.runId, auditId: scheduled.auditId, reused: true,
    })
    await prisma.audit.update({ where: { id: scheduled.auditId! }, data: { status: 'COMPLETED', completedAt: new Date() } })
    await prisma.runRequest.update({ where: { id: scheduled.runId! }, data: { status: 'COMPLETED', completedAt: new Date(), leaseUntil: null } })
    const current = await requestSiteRun({ projectId, userId, scope: 'SITE', source: 'WEB', outcomeIds: [] })

    expect(await read(current.auditId!)).toMatchObject({ executionSpec: { scope: 'SITE' }, journeyPriority: ['signup'] })
    expect(await read(scheduled.auditId!)).toEqual(original)
  })

  it('ignores inferred context at admission even when it names a supported journey', async () => {
    await prisma.project.update({ where: { id: projectId }, data: { productIntelligence: {
      purpose: 'Help visitors find a service',
      firstValueJourney: 'Sign up for a trial',
      criticalOutcomes: ['Reach the right destination'],
      source: 'heuristic',
      updatedAt: now.toISOString(),
    } } })
    const started = await requestSiteRun({ projectId, userId, scope: 'SITE', source: 'WEB', outcomeIds: [] })
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: started.auditId! }, select: { journeyPriority: true } }))
      .toEqual({ journeyPriority: [] })
  })

  it('records a fresh attempt marker while advancing cadence from the real admission time', async () => {
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    const scope = { clock: fixedClock(now), onlyProjectId: projectId }
    const attemptedAt = new Date(now.getTime() + 1), next = calcWatchNextRun('weekly', now)
    expect(await processDueProjectWatches(1, scope)).toEqual({ processed: 1, enqueued: 1, errors: 0 })
    expect(await prisma.runRequest.findFirstOrThrow({ where: { projectId, source: 'WATCH' } })).toMatchObject({
      status: 'QUEUED', context: { scheduled: { attemptedAt: attemptedAt.getTime(), scheduledAt: scheduledAt.getTime(), nextRunAt: next.getTime() } },
    })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({
      watchLastAttemptAt: attemptedAt, watchNextRunAt: next, watchLeaseUntil: null,
    })
    expect(await processDueProjectWatches(1, scope)).toEqual({ processed: 0, enqueued: 0, errors: 0 })
    expect(queue.add).toHaveBeenCalledOnce()
  })

  it.each([false, true])('admits fresh work when an edited origin shares an earlier due slot (returned to original: %s)', async returned => {
    const tick = { projectId, userId, interval: 'weekly' as const, scheduledAt, now }
    const original = await requestScheduledSiteRun(tick)
    await prisma.audit.update({ where: { id: original.auditId! }, data: { status: 'COMPLETED',
      createdAt: new Date(now.getTime() - 5000), completedAt: new Date(now.getTime() - 4000) } })
    await prisma.runRequest.update({ where: { id: original.runId! }, data: { status: 'COMPLETED', completedAt: new Date(), leaseUntil: null } })
    await updateOwnedSiteIdentity({ projectId, userId }, { url: 'http://example.com:8080' })
    if (returned) await updateOwnedSiteIdentity({ projectId, userId }, { url: 'https://example.com' })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({
      watchTargetRevision: returned ? 3 : 2, watchLeaseUntil: null, watchNextRunAt: expect.any(Date),
    })
    const current = await requestScheduledSiteRun(tick)
    expect(current).toMatchObject({ reused: false })
    expect(current.auditId).not.toBe(original.auditId)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: current.auditId! } })).toMatchObject({
      url: returned ? 'https://example.com/' : 'http://example.com:8080/', executionSpec: { scope: 'SITE' },
    })
    expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: current.runId! } })).toMatchObject({
      context: { watchTargetRevision: returned ? 3 : 2 },
    })
    expect(await requestScheduledSiteRun(tick)).toMatchObject({ runId: current.runId, reused: true })
    expect(queue.add).toHaveBeenCalledTimes(2)
  })

  it('refuses to commit an earlier origin receipt against a new claim', async () => {
    const original = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt, now })
    const targetUrl = 'http://example.com:8080'
    // Model a retained edit before origin revisions were recorded.
    await prisma.project.update({ where: { id: projectId }, data: { url: targetUrl } })
    const saved = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    await expect(commitScheduledRun({ projectId, userId, runId: original.runId!, admittedAt: now, claim: {
      ...input().claim, targetUrl, interval: 'weekly', everyMinutes: null, scheduledAt,
    } })).rejects.toMatchObject({ code: 'WATCH_CLAIM_CHANGED' })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toEqual(saved)
    expect((await prisma.runRequest.findUniqueOrThrow({ where: { id: original.runId! } })).context).not.toHaveProperty('scheduled')
  })

  it('runs the newly due origin and keeps a late failure from changing its clock', async () => {
    const prior = await requestScheduledSiteRun(input())
    const target = 'http://example.com:8080'
    await updateOwnedSiteIdentity({ projectId, userId }, { url: target })
    const due = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    expect(due).toMatchObject({ watchTargetRevision: 2, watchLeaseUntil: null, watchConsecutiveFailures: 0 })
    expect(due.watchNextRunAt!.getTime()).toBeLessThanOrEqual(Date.now())
    await prisma.audit.update({ where: { id: prior.auditId! }, data: { status: 'FAILED', completedAt: new Date() } })
    await prisma.runRequest.update({ where: { id: prior.runId! }, data: { status: 'FAILED', completedAt: new Date(), leaseUntil: null } })
    expect(await reconcileScheduledCompletions(1, undefined, { projectId, runId: prior.runId! })).toBe(0)
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toEqual(due)

    expect(await processDueProjectWatches(1, { onlyProjectId: projectId })).toMatchObject({ enqueued: 1, errors: 0 })
    const current = await prisma.runRequest.findFirstOrThrow({ where: { projectId, id: { not: prior.runId! } }, include: { audit: true } })
    expect(current).toMatchObject({ audit: { url: target + '/' }, context: { watchTargetRevision: 2,
      scheduled: { targetRevision: 2, scheduledAt: due.watchNextRunAt!.getTime() } } })
    expect(queue.add).toHaveBeenCalledTimes(2)
  })

  it.each(['pause', 'transfer', 'removed', 'suspended', 'cadence', 'target', 'expired-claim'] as const)(
    'does not advance idle care after its current authority changes: %s', async change => {
      await idleSource()
      const foreignId = userId + '-new-owner'
      const command = idleInput()
      try {
        if (change === 'pause') await prisma.project.update({ where: { id: projectId }, data: { watchNextRunAt: null } })
        if (change === 'transfer') {
          await prisma.user.create({ data: { id: foreignId, email: foreignId + '@example.test' } })
          await prisma.project.update({ where: { id: projectId }, data: { userId: foreignId } })
        }
        if (change === 'removed') await prisma.project.update({ where: { id: projectId }, data: { deletedAt: now } })
        if (change === 'suspended') await prisma.user.update({ where: { id: userId }, data: { lifecycleStatus: 'SUSPENDED' } })
        if (change === 'cadence') await prisma.project.update({ where: { id: projectId }, data: { watchInterval: 'DAILY' } })
        if (change === 'target') await prisma.project.update({ where: { id: projectId }, data: { url: 'https://changed.example.com/' } })
        if (change === 'expired-claim') {
          command.claim.leaseUntil = new Date(now.getTime() - 1000)
          await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: command.claim.leaseUntil } })
        }
        const saved = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
        await expect(settleIdleScheduledCare(command)).rejects.toMatchObject({ code: 'WATCH_CLAIM_CHANGED' })
        expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toEqual(saved)
        expect(await prisma.runRequest.count({ where: { projectId } })).toBe(0)
      } finally {
        await prisma.project.update({ where: { id: projectId }, data: { userId } })
        await prisma.user.deleteMany({ where: { id: foreignId } })
      }
    })

  it.each(['binding-enabled', 'source-unavailable'] as const)('rechecks %s inside idle settlement before selecting the actual execution', async change => {
    const source = await idleSource()
    const dormant = await prisma.siteOutcome.create({ data: { projectId, slug: 'dormant', name: 'Dormant availability', kind: 'AVAILABILITY',
      enabled: false, confirmedAt: now, bindings: { create: { key: 'dormant-http', mechanism: 'HTTP_AVAILABILITY',
        config: { startUrl: source.url, expectedSelector: 'body' }, required: true } } } })
    const find = prisma.siteOutcome.findMany.bind(prisma.siteOutcome)
    let changed = false
    const selection = vi.spyOn(prisma.siteOutcome, 'findMany').mockImplementation((async (query?: Prisma.SiteOutcomeFindManyArgs) => {
      const result = await find(query)
      if (!changed && query?.where?.projectId === projectId && query.where?.enabled === true) {
        changed = true
        if (change === 'binding-enabled') await prisma.siteOutcome.update({ where: { id: dormant.id }, data: { enabled: true } })
        else await prisma.audit.update({ where: { id: source.id }, data: { status: 'FAILED' } })
      }
      return result
    }) as typeof prisma.siteOutcome.findMany)
    try {
      const admitted = await requestScheduledSiteRun(input())
      expect(changed).toBe(true)
      expect(admitted.runId).not.toBeNull()
      const run = await prisma.runRequest.findUniqueOrThrow({ where: { id: admitted.runId! } })
      expect(run.executionSpec).toMatchObject({ scope: change === 'binding-enabled' ? 'OUTCOMES' : 'SITE' })
      if (change === 'binding-enabled') expect(run.executionSpec).toMatchObject({ outcomes: [expect.objectContaining({ id: dormant.id })] })
      expect(queue.add).toHaveBeenCalledTimes(1)
    } finally { selection.mockRestore() }
  })

  it('advances an idle tick once while preserving observation time and rejecting its stale replay', async () => {
    await idleSource()
    const command = idleInput()
    expect(await settleIdleScheduledCare(command)).toMatchObject({ scope: 'NONE' })
    const saved = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    expect(saved.watchLastRunAt).toBeNull()
    await expect(settleIdleScheduledCare(command)).rejects.toMatchObject({ code: 'WATCH_CLAIM_CHANGED' })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toEqual(saved)
    expect(await prisma.runRequest.count({ where: { projectId } })).toBe(0)
  })

  it.each(['FAILED', 'COMPLETED'] as const)('replays a shared request key after its physical check becomes %s without creating another execution', async status => {
    await prisma.siteOutcome.create({ data: { projectId, slug: 'page-loads', name: 'This page loads', kind: 'AVAILABILITY',
      confirmedAt: now, bindings: { create: { key: 'default-http', mechanism: 'HTTP_AVAILABILITY', required: true,
        config: { startUrl: 'https://example.com/' } } } } })
    const command = { projectId, userId, scope: 'SITE' as const, source: 'WEB' as const, outcomeIds: [], idempotencyKey: 'original-care' }
    const original = await requestSiteRun(command)
    expect(await requestSiteRun({ ...command, idempotencyKey: 'joined-care' }))
      .toMatchObject({ runId: original.runId, auditId: original.auditId, reused: true })
    const audit = await prisma.audit.findUniqueOrThrow({ where: { id: original.auditId! } })
    if (status === 'FAILED') expect(await expireUnownedExecution(audit, new Date())).toBe(true)
    else {
      // Model the settled boundary without inventing successful collection.
      // With no executions the binding assessment remains unverified.
      await prisma.audit.update({ where: { id: audit.id }, data: { status, completedAt: new Date(), executionLeaseUntil: null } })
      await reconcileOutcomeRunsForAudit(audit.id)
    }
    const settledAudit = await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })
    const settledRequest = await prisma.runRequest.findUniqueOrThrow({ where: { id: original.runId } })
    expect(await requestSiteRun({ ...command, idempotencyKey: 'joined-care' }))
      .toMatchObject({ runId: original.runId, auditId: original.auditId, reused: true })
    expect(await prisma.runRequest.count({ where: { projectId } })).toBe(1)
    expect(await prisma.audit.count({ where: { projectId } })).toBe(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toEqual(settledAudit)
    expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: original.runId } })).toEqual(settledRequest)
  })

  it.each(['page', 'behavior', 'control'] as const)('preserves the live request when a newly recorded %s makes it too narrow for new Site care', async kind => {
    const root = 'https://example.com/', peer = root + 'contact'
    await prisma.siteOutcome.create({ data: { projectId, slug: 'page-loads', name: 'This page loads', kind: 'AVAILABILITY',
      confirmedAt: now, bindings: { create: { key: 'default-http', mechanism: 'HTTP_AVAILABILITY', required: true, config: { startUrl: root } } } } })
    const baseline = { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: root, environment: 'production',
      monitoringPages: kind === 'page' ? [root] : [root, peer], checks: {}, outcomes: [], verificationTarget: null }
    // Recorded inventories model a scope change during the live check. This
    // fixture establishes admission behavior, not another executed analysis.
    await prisma.audit.create({ data: { userId, projectId, url: root, status: 'COMPLETED', completedAt: now, executionSpec: baseline } })
    const command = { projectId, userId, scope: 'SITE' as const, source: 'WEB' as const, outcomeIds: [], idempotencyKey: 'original-live-care' }
    const live = await requestSiteRun(command)
    const original = await prisma.runRequest.findUniqueOrThrow({ where: { id: live.runId } })
    expect(await requestSiteRun({ ...command, idempotencyKey: 'compatible-live-care' }))
      .toMatchObject({ runId: live.runId, auditId: live.auditId, reused: true })
    await prisma.audit.create({ data: { userId, projectId, url: root, status: 'COMPLETED', completedAt: now,
      createdAt: new Date(Date.now() + 1000), executionSpec: { ...baseline, monitoringPages: [root, peer],
        ...(kind !== 'page' ? { monitoringBehaviors: [{ pageUrl: peer, behaviors: kind === 'behavior' ? ['slow-replay'] : [],
          ...(kind === 'control' ? { actionContexts: ['form:' + 'a'.repeat(64)] } : {}) }] } : {}) } } })
    await expect(requestSiteRun({ ...command, idempotencyKey: 'expanded-live-care' }))
      .rejects.toMatchObject({ status: 409, code: 'SITE_RUN_IN_PROGRESS' })
    expect(await requestSiteRun(command)).toMatchObject({ runId: live.runId, auditId: live.auditId, reused: true })
    expect(await requestSiteRun({ ...command, idempotencyKey: 'compatible-live-care' }))
      .toMatchObject({ runId: live.runId, auditId: live.auditId, reused: true })
    expect(await prisma.runRequestKey.count({ where: { projectId, idempotencyKey: 'expanded-live-care' } })).toBe(0)
    expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: live.runId } })).toEqual(original)
    expect(await prisma.runRequest.count({ where: { projectId } })).toBe(1)
    expect(await prisma.audit.count({ where: { projectId } })).toBe(3)
  })

  async function retainLegacyTick(runId: string) {
    const run = await prisma.runRequest.findUniqueOrThrow({ where: { id: runId } })
    const context = { ...(run.context as Prisma.JsonObject) }
    delete context.scheduled
    // Emulate an unadvanced receipt from before atomic schedule commits.
    await prisma.runRequest.update({ where: { id: runId }, data: { context } })
    await prisma.project.update({ where: { id: projectId }, data: { watchNextRunAt: scheduledAt, watchLeaseUntil: null } })
  }

  it('admits only the fifth combined release, preserves replay and resets with the billing window', async () => {
    const { requestDeployCheck } = await import('../deploy-check')
    const { deployUsage } = await import('@/lib/billing/deploy-allowance')
    const { calendarMonthUtc } = await import('@/lib/billing/usage-period')
    const period = calendarMonthUtc(new Date())
    await prisma.user.update({ where: { id: userId }, data: { accountPricedSubscription: true,
      usagePeriodStart: period.start, usagePeriodEnd: period.end } })
    await prisma.runRequest.createMany({ data: Array.from({ length: 4 }, (_, i) => ({
      projectId, requestedByUserId: userId, source: i % 2 ? 'DEPLOYMENT' as const : 'INTEGRATION' as const,
      idempotencyKey: randomUUID(), status: 'COMPLETED' as const,
    })) })
    const send = (deployment: string) => requestDeployCheck({ userId, url: 'https://example.com/', deployment })
    const results = await Promise.allSettled([send('release-a'), send('release-b')])
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    const fifth = results[0].status === 'fulfilled' ? 'release-a' : 'release-b'
    expect(await send(fifth)).toMatchObject({ reused: true })
    expect(await deployUsage(prisma, userId, period.start)).toMatchObject({ used: 5, remaining: 0 })
    await prisma.runRequest.updateMany({ where: { projectId }, data: { status: 'COMPLETED' } })
    await prisma.audit.updateMany({ where: { projectId }, data: { status: 'COMPLETED', completedAt: new Date() } })
    await expect(send('release-six')).rejects.toMatchObject({ status: 429 })
    expect(await deployUsage(prisma, userId, period.end)).toMatchObject({ used: 0, remaining: 5 })
    expect(queue.add).toHaveBeenCalledTimes(1)
  })

  it('checks a signed production release once and stops queued work on disconnect', async () => {
    const { createHmac } = await import('node:crypto')
    const { NextRequest } = await import('next/server')
    const { POST } = await import('@/app/api/webhooks/github/route')
    const { dispatchReleases } = await import('@/lib/integrations/release-worker')
    const { coordinateProgressiveAudit } = await import('@/lib/audit/progressive/runtime')
    for (const key of ['ID', 'CLIENT_ID', 'CLIENT_SECRET', 'PRIVATE_KEY', 'SLUG', 'WEBHOOK_SECRET']) vi.stubEnv('RELEASE_APP_' + key, 'fixture')
    vi.stubEnv('RELEASE_APP_ENABLED', 'true')
    try {
      const binding = await prisma.releaseBinding.create({ data: { projectId, userId, installationId: '12',
        repositoryId: '20', repository: 'shop/store', origin: 'https://example.com', connectedAt: new Date(Date.now() - 60000) } })
      const sha = 'a'.repeat(40)
      const submit = (type: string, data: object) => {
        const body = JSON.stringify({ installation: { id: 12 }, repository: { id: 20, full_name: 'shop/store',
          pushed_at: Math.floor(Date.now() / 1000) }, ...data })
        return POST(new NextRequest('http://localhost/api/webhooks/github', { method: 'POST', body, headers: {
          'x-github-event': type, 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'fixture').update(body).digest('hex'),
        } }))
      }
      await submit('push', { ref: 'refs/heads/main', after: sha, deleted: false })
      expect(await prisma.releaseCheck.count({ where: { bindingId: binding.id } })).toBe(0)
      const live = { deployment: { environment: 'production', id: 13, sha }, deployment_status: {
        environment_url: 'https://example.com', state: 'success', created_at: new Date().toISOString() } }
      await Promise.all([submit('deployment_status', live), submit('deployment_status', live)])
      expect(await prisma.releaseCheck.count({ where: { bindingId: binding.id } })).toBe(1)
      await Promise.all([dispatchReleases(), dispatchReleases()])
      const runs = await prisma.runRequest.findMany({ where: { projectId } })
      expect(runs).toHaveLength(1)
      expect(runs[0].source).toBe('DEPLOYMENT')
      const { observedReleases } = await import('@/lib/integrations/release-observations')
      const receipt = await prisma.releaseCheck.findFirstOrThrow({ where: { bindingId: binding.id } })
      expect((await observedReleases(binding.id, userId, [receipt.id])).size).toBe(0)
      // Simulate losing the worker response and restarting after the admission window.
      await prisma.releaseCheck.update({ where: { id: receipt.id }, data: { status: 'pending', runId: null } })
      await dispatchReleases(new Date(receipt.reportedAt.getTime() + 2 * 3600_000))
      expect(await prisma.releaseCheck.findUnique({ where: { id: receipt.id } })).toMatchObject({ status: 'admitted', runId: runs[0].id })
      expect(await prisma.runRequest.count({ where: { projectId } })).toBe(1)
      const { deployUsage } = await import('@/lib/billing/deploy-allowance')
      expect((await deployUsage(prisma, userId, scheduledAt)).used).toBe(1)
      await submit('installation_repositories', { action: 'removed', repositories_removed: [{ id: 20 }] })
      expect(await prisma.releaseCheck.count({ where: { bindingId: binding.id } })).toBe(0)
      await coordinateProgressiveAudit(runs[0].auditId!)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: runs[0].auditId! } }))
        .toMatchObject({ status: 'FAILED', failureCode: 'MONITORING_ACCESS_ENDED', startedAt: null })
      expect((await deployUsage(prisma, userId, scheduledAt)).used).toBe(0)
    } finally { vi.unstubAllEnvs() }
  })

  it.each(['revoked', 'wrong-site', 'wrong-owner', 'wrong-action', 'expired', 'completed'] as const)(
    'checks the exact operator receipt at worker admission (%s)', async change => {
      const actorId = randomUUID(), sessionId = randomUUID()
      const future = new Date(Date.now() + 300_000)
      await prisma.user.create({ data: { id: actorId, role: 'admin', email: actorId + '@example.test' } })
      await prisma.session.create({ data: { id: sessionId, userId: actorId, token: randomUUID(), expiresAt: future } })
      const operation = await prisma.adminOperation.create({ data: {
        actorId, actorSessionId: sessionId, actorAuthenticatedAt: new Date(), ownerId: userId, targetId: projectId,
        targetType: 'SITE', action: 'SITE_RECONCILE', status: 'RUNNING', executionToken: randomUUID(), leaseUntil: future,
        input: {}, reason: 'Test the queued check', expectedRevision: 'fixture', requestHash: 'fixture',
        idempotencyKey: randomUUID(), intentExpiresAt: future,
      } })
      try {
        const admitted = await requestScheduledSiteRun({ ...input(), operator: {
          kind: 'admin', actorId, operationId: operation.id, executionToken: operation.executionToken!,
        } })
        const auditId = admitted.auditId!
        if (change === 'revoked') await prisma.session.delete({ where: { id: sessionId } })
        else await prisma.adminOperation.update({ where: { id: operation.id }, data:
          change === 'wrong-site' ? { targetId: randomUUID() } :
          change === 'wrong-owner' ? { ownerId: actorId } :
          change === 'wrong-action' ? { action: 'SITE_CHECK' } :
          change === 'expired' ? { leaseUntil: new Date(0) } :
          { status: 'SUCCEEDED', completedAt: new Date(), executionToken: null, leaseUntil: null },
        })
        const { coordinateProgressiveAudit } = await import('@/lib/audit/progressive/runtime')
        await coordinateProgressiveAudit(auditId)
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
        if (change === 'completed') {
          expect(audit.startedAt).toBeInstanceOf(Date)
          expect(audit.failureCode).toBeNull()
        } else {
          expect(audit).toMatchObject({ startedAt: null, failureCode: 'MONITORING_ACCESS_ENDED' })
          expect(await prisma.auditExecutionTask.count({ where: { auditId } })).toBe(0)
        }
      } finally {
        await prisma.adminOperation.delete({ where: { id: operation.id } })
        await prisma.user.delete({ where: { id: actorId } })
      }
    })

  it('refuses deployments and retires queued automatic work when an owner pauses', async () => {
    const admitted = await requestScheduledSiteRun(input())
    await prisma.project.update({ where: { id: projectId }, data: { watchPausedAt: new Date() } })
    await expect(requestSiteRun({ projectId, userId, scope: 'SITE', source: 'DEPLOYMENT', outcomeIds: [] }))
      .rejects.toMatchObject({ status: 403 })
    const { coordinateProgressiveAudit } = await import('@/lib/audit/progressive/runtime')
    await coordinateProgressiveAudit(admitted.auditId!)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } }))
      .toMatchObject({ status: 'FAILED', failureCode: 'MONITORING_ACCESS_ENDED', startedAt: null })
    expect(await prisma.auditExecutionTask.count({ where: { auditId: admitted.auditId! } })).toBe(0)
  })

  it('retires a queued scheduled check before creating any tasks when payment ends', async () => {
    const admitted = await requestScheduledSiteRun(input())
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: 'CANCELED' } })
    const { coordinateProgressiveAudit } = await import('@/lib/audit/progressive/runtime')
    await coordinateProgressiveAudit(admitted.auditId!)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } }))
      .toMatchObject({ status: 'FAILED', failureCode: 'MONITORING_ACCESS_ENDED', startedAt: null })
    expect(await prisma.auditExecutionTask.count({ where: { auditId: admitted.auditId! } })).toBe(0)
    expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: admitted.runId } })).toMatchObject({ status: 'FAILED' })
  })

  it('resumes an entitlement-halted schedule after its saved cadence is permitted again', async () => {
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: 'CANCELED' } })
    await prisma.project.update({ where: { id: projectId }, data: {
      watchInterval: 'DAILY', watchLeaseUntil: null,
    } })
    expect(await processDueProjectWatches(5)).toEqual({ processed: 0, enqueued: 0, errors: 0 })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } }))
      .toMatchObject({ watchInterval: 'DAILY', watchPausedAt: null, watchNextRunAt: scheduledAt })
    await prisma.user.update({ where: { id: userId }, data: { plan: 'TEAM', subscriptionStatus: 'ACTIVE' } })
    await initializeDefaultMonitoring(5)
    expect(await processDueProjectWatches(5)).toEqual({ processed: 1, enqueued: 1, errors: 0 })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } }))
      .toMatchObject({ watchInterval: 'DAILY', watchPausedAt: null, watchNextRunAt: expect.any(Date) })
    expect(await prisma.runRequest.findFirstOrThrow({ where: { projectId } }))
      .toMatchObject({ source: 'WATCH', status: 'QUEUED' })
    expect(queue.add).toHaveBeenCalledOnce()
  })

  it('retries an actually exhausted dispatch receipt without certifying a website result', async () => {
    queue.add.mockRejectedValueOnce(new Error('Controlled queue outage'))
    const admitted = await requestScheduledSiteRun(input())
    await retainLegacyTick(admitted.runId!)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } }))
      .toMatchObject({ status: 'QUEUED', dispatchState: 'PENDING', startedAt: null })
    // End the real dispatch recovery budget locally. No website observation is
    // invented, and the normal dispatcher owns the FAILED transition.
    await prisma.audit.update({ where: { id: admitted.auditId! }, data: { recoveryUntil: new Date(0), dispatchNextAt: new Date(0) } })
    queue.add.mockRejectedValueOnce(new Error('Controlled queue outage persists'))
    expect(await dispatchAudit(admitted.auditId!)).toBe(false)
    const failed = await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })
    expect(failed).toMatchObject({ status: 'FAILED', dispatchState: 'FAILED', failureCode: 'QUEUE_ENQUEUE_FAILED', startedAt: null })
    expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: admitted.runId } }))
      .toMatchObject({ status: 'FAILED', errorCode: 'QUEUE_ENQUEUE_FAILED', leaseUntil: null })
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    expect(await processDueProjectWatches(1, { onlyProjectId: projectId }))
      .toEqual({ processed: 1, enqueued: 0, errors: 1 })
    const due = (await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).watchNextRunAt!
    expect(due.getTime()).toBeLessThan(Date.now() + 16 * 60_000)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(due.getTime() + 1000)
      expect(await processDueProjectWatches(1, { onlyProjectId: projectId }))
        .toEqual({ processed: 1, enqueued: 1, errors: 0 })
    } finally { vi.useRealTimers() }
    const retry = await prisma.runRequest.findFirstOrThrow({ where: { projectId, id: { not: admitted.runId } } })
    expect(retry).toMatchObject({ source: 'WATCH', status: 'QUEUED' })
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: retry.auditId! } }))
      .toMatchObject({ status: 'QUEUED', dispatchState: 'SENT', startedAt: null })
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: failed.id } })).toEqual(failed)
    expect(await prisma.flag.count({ where: { auditId: { in: [failed.id, retry.auditId!] } } })).toBe(0)
    expect(queue.add).toHaveBeenCalledTimes(3)
  })

  it.each(['request-failed', 'audit-failed', 'missing-audit'] as const)(
    'backs off a %s saved receipt instead of advancing care for a week', async failure => {
      const admitted = await requestScheduledSiteRun(input())
      await retainLegacyTick(admitted.runId!)
      const original = await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })
      // This queued admission never visited a website. Model interruption after
      // the failed execution was saved but before the scheduler advanced its tick.
      if (failure === 'audit-failed') await prisma.audit.update({ where: { id: original.id }, data: {
        status: 'FAILED', completedAt: new Date(), failureCode: 'QUEUE_ENQUEUE_FAILED',
      } })
      else await prisma.runRequest.update({ where: { id: admitted.runId }, data: {
        status: 'FAILED', completedAt: new Date(), leaseUntil: null,
        ...(failure === 'missing-audit' ? { auditId: null } : {}),
      } })
      if (failure !== 'audit-failed') await prisma.audit.update({ where: { id: original.id }, data: {
        status: 'FAILED', completedAt: new Date(), failureCode: 'QUEUE_ENQUEUE_FAILED',
      } })
      await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
      const saved = await prisma.runRequest.findUniqueOrThrow({ where: { id: admitted.runId } })
      const savedAudit = await prisma.audit.findUniqueOrThrow({ where: { id: original.id } })
      expect(await processDueProjectWatches(1, { onlyProjectId: projectId }))
        .toEqual({ processed: 1, enqueued: 0, errors: 1 })
      const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
      expect(project).toMatchObject({ watchConsecutiveFailures: 1, watchLeaseUntil: null })
      expect(project.watchNextRunAt!.getTime()).toBeGreaterThan(now.getTime() + 14 * 60_000)
      expect(project.watchNextRunAt!.getTime()).toBeLessThan(Date.now() + 16 * 60_000)
      expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: admitted.runId } })).toEqual(saved)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: original.id } })).toEqual(savedAudit)
      expect(queue.add).toHaveBeenCalledTimes(1)
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        // Controlled cadence, without a wall-clock wait or a real provider call.
        vi.setSystemTime(project.watchNextRunAt!.getTime() + 1000)
        expect(await processDueProjectWatches(1, { onlyProjectId: projectId }))
          .toEqual({ processed: 1, enqueued: 1, errors: 0 })
      } finally { vi.useRealTimers() }
      expect(queue.add).toHaveBeenCalledTimes(2)
      expect(await prisma.runRequest.count({ where: { projectId, auditId: { not: original.id }, status: 'QUEUED' } })).toBe(1)
    })

  it('recovers the saved scheduler receipt while its physical execution is still in flight', async () => {
    const admitted = await requestScheduledSiteRun(input())
    await retainLegacyTick(admitted.runId!)
    const original = await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })
    const request = await prisma.runRequest.findUniqueOrThrow({ where: { id: admitted.runId } })
    expect(queue.add).toHaveBeenCalledTimes(1)
    // Admission committed, but this scheduler died before advancing its Site.
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    expect(await processDueProjectWatches(1, { onlyProjectId: projectId }))
      .toEqual({ processed: 1, enqueued: 1, errors: 0 })
    expect(queue.add).toHaveBeenCalledTimes(1)
    expect(await prisma.audit.findMany({ where: { projectId } })).toEqual([original])
    expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: admitted.runId } })).toMatchObject({ ...request,
      context: { ...(request.context as Prisma.JsonObject), scheduled: expect.any(Object) }, updatedAt: expect.any(Date) })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } }))
      .toMatchObject({ watchLeaseUntil: null, watchConsecutiveFailures: 0 })
    expect((await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).watchNextRunAt!.getTime())
      .toBeGreaterThan(now.getTime() + 6 * 86400_000)
  })

  it.each(['QUEUED', 'COMPLETED'] as const)('retries a failed schedule write using the exact %s receipt', async status => {
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    const scope = { onlyProjectId: projectId }
    vi.spyOn(scheduledCompletion, 'commitScheduledRun').mockRejectedValueOnce(new Error('Controlled schedule write failure'))
    expect(await processDueProjectWatches(1, scope)).toEqual({ processed: 1, enqueued: 0, errors: 1 })

    const saved = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    const run = await prisma.runRequest.findFirstOrThrow({ where: { projectId, source: 'WATCH' } })
    expect(saved).toMatchObject({ watchNextRunAt: scheduledAt, watchLeaseUntil: expect.any(Date), watchConsecutiveFailures: 0 })
    expect(run.context).not.toHaveProperty('scheduled')
    expect(queue.add).toHaveBeenCalledOnce()
    expect(await processDueProjectWatches(1, scope)).toEqual({ processed: 0, enqueued: 0, errors: 0 })
    if (status === 'COMPLETED') {
      // Model the admitted execution settling independently before the lease expires.
      const completedAt = new Date()
      await prisma.audit.update({ where: { id: run.auditId! }, data: { status, completedAt } })
      await prisma.runRequest.update({ where: { id: run.id }, data: { status, completedAt, leaseUntil: null } })
    }

    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(saved.watchLeaseUntil!.getTime() + 1000)
      expect(await processDueProjectWatches(1, scope)).toEqual({ processed: 1, enqueued: 1, errors: 0 })
    } finally { vi.useRealTimers() }
    expect(queue.add).toHaveBeenCalledOnce()
    expect(await prisma.audit.count({ where: { projectId } })).toBe(1)
    expect(await prisma.runRequest.findMany({ where: { projectId } })).toMatchObject([
      { id: run.id, auditId: run.auditId, status, idempotencyKey: run.idempotencyKey, context: { scheduled: { scheduledAt: scheduledAt.getTime() } } },
    ])
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({
      watchLeaseUntil: null, watchConsecutiveFailures: 0, watchLastError: null,
    })
  })

  it.each(['legacy', 'failed-request', 'failed-progressive'] as const)('admits due care past an abandoned %s Audit status without rewriting its history', async previous => {
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    const old = await prisma.audit.create({ data: { projectId, userId, url: 'https://example.com/', status: 'CHECKING',
      recheckTrigger: 'WATCH', createdAt: new Date(now.getTime() - 86400_000), updatedAt: new Date(now.getTime() - 86400_000),
      ...(previous === 'failed-progressive' ? { executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE',
        targetUrl: 'https://example.com/', environment: 'production', checks: {}, outcomes: [], verificationTarget: null },
        recoveryUntil: new Date(now.getTime() - 3600_000) } : {}),
    } })
    const request = previous !== 'legacy' ? await prisma.runRequest.create({ data: { projectId, auditId: old.id, source: 'WATCH',
      status: 'FAILED', environment: 'production', idempotencyKey: 'abandoned-watch', completedAt: new Date(now.getTime() - 3600_000) } }) : null
    expect(await processDueProjectWatches(1, { onlyProjectId: projectId }))
      .toEqual({ processed: 1, enqueued: 1, errors: 0 })
    expect(queue.add).toHaveBeenCalledTimes(1)
    expect(await prisma.runRequest.count({ where: { projectId, status: { in: ['QUEUED', 'RUNNING'] } } })).toBe(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: old.id } })).toEqual(old)
    if (request) expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: request.id } })).toEqual(request)
  })

  it.each(['request-lease', 'request-recovery', 'physical-lease', 'physical-recovery', 'physical-after-failed-request', 'legacy-request-physical'] as const)(
    'preserves live %s ownership and defers due care without reporting a failure', async authority => {
      await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null,
        watchConsecutiveFailures: 3, watchLastError: 'An earlier admission failed' } })
      const spec = { version: 1, engine: 'progressive-v1', targetUrl: 'https://example.com/', environment: 'production',
        scope: 'SITE', checks: {}, outcomes: [], verificationTarget: null }
      const old = await prisma.audit.create({ data: { projectId, userId, url: spec.targetUrl, status: 'CHECKING',
        recheckTrigger: 'WATCH', executionSpec: authority === 'legacy-request-physical' ? Prisma.DbNull : spec, createdAt: new Date(now.getTime() - 3600_000),
        ...(authority.endsWith('recovery') ? { recoveryUntil: new Date(now.getTime() + 600_000) } : {}),
        ...(['physical-lease', 'physical-after-failed-request', 'legacy-request-physical'].includes(authority) ? { executionLeaseUntil: new Date(now.getTime() + 90_000) } : {}),
      } })
      const request = authority.startsWith('request-') || ['physical-after-failed-request', 'legacy-request-physical'].includes(authority) ? await prisma.runRequest.create({ data: { projectId, auditId: old.id,
        status: authority === 'physical-after-failed-request' ? 'FAILED' : 'RUNNING', source: 'WATCH', idempotencyKey: 'owned-watch', executionSpec: authority === 'legacy-request-physical' ? Prisma.DbNull : spec,
        leaseUntil: new Date(now.getTime() + (authority === 'request-lease' ? 600_000 : -60_000)) } }) : null
      expect(await processDueProjectWatches(1, { onlyProjectId: projectId }))
        .toEqual({ processed: 1, enqueued: 0, errors: 0 })
      expect(queue.add).not.toHaveBeenCalled()
      expect(await prisma.audit.findMany({ where: { projectId } })).toEqual([old])
      if (request) expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: request.id } })).toEqual(request)
      const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
      expect(project).toMatchObject({ watchLeaseUntil: null, watchConsecutiveFailures: 3, watchLastError: 'An earlier admission failed' })
      expect(project.watchNextRunAt!.getTime()).toBeGreaterThan(now.getTime() + 14 * 60_000)
      expect(project.watchNextRunAt!.getTime()).toBeLessThan(Date.now() + 16 * 60_000)
    })

  it.each(['pause', 'remove', 'cadence', 'lease', 'attempt', 'target'] as const)('refuses a claim after a committed %s change during preparation', async change => {
    const transact = transactions.productTransaction
    let changed = false
    vi.spyOn(transactions, 'productTransaction').mockImplementation(async operation => {
      if (!changed) {
        changed = true
        if (change === 'pause') expect(await setProjectWatch({ projectId, userId, action: 'pause' })).toMatchObject({ ok: true })
        else await prisma.project.update({ where: { id: projectId }, data: {
          ...(change === 'remove' ? { deletedAt: new Date() } : {}),
          ...(change === 'cadence' ? { watchInterval: 'DAILY' as const } : {}),
          ...(change === 'lease' ? { watchLeaseUntil: new Date(leaseUntil.getTime() + 60_000) } : {}),
          ...(change === 'attempt' ? { watchLastAttemptAt: new Date(now.getTime() + 1000) } : {}),
          ...(change === 'target' ? { url: 'http://example.com:8080/' } : {}),
        } })
      }
      return transact(operation)
    })
    await expect(requestScheduledSiteRun(input())).rejects.toMatchObject({ code: 'WATCH_CLAIM_CHANGED' })
    expect(changed).toBe(true)
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    if (change === 'pause') expect(project).toMatchObject({ watchNextRunAt: null, watchLeaseUntil: null })
    if (change === 'remove') expect(project.deletedAt).not.toBeNull()
    expect(await prisma.audit.count({ where: { userId } })).toBe(0)
    expect(await prisma.runRequest.count({ where: { projectId } })).toBe(0)
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('refuses an expired claim even when every saved claim field still matches', async () => {
    leaseUntil = new Date(Date.now() - 1000)
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: leaseUntil } })
    await expect(requestScheduledSiteRun(input())).rejects.toMatchObject({ code: 'WATCH_CLAIM_CHANGED' })
    expect(await prisma.audit.count({ where: { userId } })).toBe(0)
    expect(await prisma.runRequest.count({ where: { projectId } })).toBe(0)
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('rechecks a pause committed after the admission transaction acquired its snapshot', async () => {
    const transact = transactions.productTransaction
    let changed = false, attempts = 0
    vi.spyOn(transactions, 'productTransaction').mockImplementation(operation => transact(async tx => {
      attempts += 1
      if (!changed) {
        await tx.project.findUniqueOrThrow({ where: { id: projectId } })
        changed = true
        expect(await setProjectWatch({ projectId, userId, action: 'pause' })).toMatchObject({ ok: true })
      }
      return operation(tx)
    }))
    await expect(requestScheduledSiteRun(input())).rejects.toMatchObject({ code: 'WATCH_CLAIM_CHANGED' })
    expect(attempts).toBeGreaterThan(1)
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({ watchNextRunAt: null, watchLeaseUntil: null })
    expect(await prisma.audit.count({ where: { userId } })).toBe(0)
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('admits a current claim through the scheduler and replays its receipt after a pause without new work', async () => {
    const replay = input()
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    expect(await processDueProjectWatches(1, { onlyProjectId: projectId })).toEqual({ processed: 1, enqueued: 1, errors: 0 })
    const receipt = await prisma.runRequest.findFirstOrThrow({ where: { projectId, source: 'WATCH' } })
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: receipt.auditId! } })).toMatchObject({
      projectId, userId, recheckTrigger: 'WATCH', status: 'QUEUED', isPublic: false, skipUsageCount: true })
    expect(await setProjectWatch({ projectId, userId, action: 'pause' })).toMatchObject({ ok: true })
    expect(await requestScheduledSiteRun(replay)).toMatchObject({ runId: receipt.id, auditId: receipt.auditId, reused: true })
    expect(await prisma.runRequest.count({ where: { projectId } })).toBe(1)
    expect(queue.add).toHaveBeenCalledTimes(1)
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({
      watchNextRunAt: null, watchLeaseUntil: null, watchConsecutiveFailures: 0 })
  })

  it('treats a customer pause before scheduled admission as cancellation without a failure or retry', async () => {
    await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    const transact = transactions.productTransaction
    let calls = 0
    vi.spyOn(transactions, 'productTransaction').mockImplementation(async operation => {
      calls += 1
      // Default binding setup precedes the run admission transaction.
      if (calls === 2) expect(await setProjectWatch({ projectId, userId, action: 'pause' })).toMatchObject({ ok: true })
      return transact(operation)
    })
    expect(await processDueProjectWatches(1, { onlyProjectId: projectId })).toEqual({ processed: 1, enqueued: 0, errors: 0 })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({
      watchNextRunAt: null, watchLeaseUntil: null, watchConsecutiveFailures: 0,
      watchLastError: 'Paused. This Site is not on a check schedule.' })
    expect(await prisma.audit.count({ where: { userId } })).toBe(0)
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('keeps a first scheduled run on its selected Site when its executable URL retains www and a port', async () => {
    await prisma.project.update({ where: { id: projectId }, data: { url: 'http://www.example.com:8080/' } })
    const result = await requestScheduledSiteRun(input())
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: result.auditId! } })).toMatchObject({
      projectId, userId, url: 'http://www.example.com:8080/' })
    expect(await prisma.project.count({ where: { userId } })).toBe(1)
    expect(queue.add).toHaveBeenCalledTimes(1)
  })

  it('refuses an interactive Site run removed after selection instead of restoring it from the URL', async () => {
    const transact = transactions.productTransaction
    let removed = false
    vi.spyOn(transactions, 'productTransaction').mockImplementation(async operation => {
      if (!removed) {
        removed = true
        await prisma.project.update({ where: { id: projectId }, data: { deletedAt: new Date() } })
      }
      return transact(operation)
    })
    await expect(requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE',
      idempotencyKey: 'removed-during-selection' })).rejects.toMatchObject({ status: 404 })
    expect((await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).deletedAt).not.toBeNull()
    expect(await prisma.audit.count({ where: { userId } })).toBe(0)
    expect(await prisma.runRequest.count({ where: { projectId } })).toBe(0)
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('refuses a selected Site command targeting another hostname without creating another Site', async () => {
    await expect(requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE',
      url: 'https://example.org/', idempotencyKey: 'different-host' })).rejects.toMatchObject({ status: 400 })
    expect(await prisma.project.count({ where: { userId } })).toBe(1)
    expect(await prisma.audit.count({ where: { userId } })).toBe(0)
    expect(queue.add).not.toHaveBeenCalled()
  })
})
