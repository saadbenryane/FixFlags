import { fixedClock, systemClock } from '@/lib/time/clock'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as transactions from '@/lib/billing/product-transaction'
import { prisma } from '@/lib/db'
import { ensureProductProject } from '@/lib/audit/ensure-product-project'
import { ensureDefaultMonitoring, initializeDefaultMonitoring, MONITORING_SCHEDULE_UNAVAILABLE } from '../default-monitoring'
import { removeSite, saveSiteSettings, updateOwnedSiteIdentity } from '../settings-commands'
import * as betaPolicy from '@/lib/billing/beta-policy'
import { activateSiteMonitoring, monitoringOptions } from '../monitoring-activation'
import { setProjectWatch } from '../monitoring-settings'
import * as runRequests from '../run-requests'

// Admission uses a controlled public DNS answer. These cases do not execute a
// website request or claim external DNS or provider acceptance.
vi.mock('node:dns/promises', async original => (await import('@/lib/audit/__tests__/dns-fixture')).dnsFixture(({ ...await original<typeof import('node:dns/promises')>(),
  resolve4: async () => ['203.0.114.1'], resolve6: async () => [] })))

const run = process.env.DEFAULT_MONITORING_DB_REQUIRED === 'true' ? describe : describe.skip

run('opt-in monitoring with migrated PostgreSQL', () => {
  const userId = 'monitoring-test-' + randomUUID()
  const now = new Date('2026-10-11T12:00:00Z')

  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL ?? '')
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !target.pathname.includes('test'))
      throw new Error('This test requires a disposable local test database')
    await prisma.user.create({ data: { id: userId, email: userId + '@example.com', preferredTools: [] } })
  })
  beforeEach(async () => {
    await prisma.user.update({ where: { id: userId }, data: { plan: 'FREE', subscriptionStatus: 'NONE' } })
  })
  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } })
    await prisma.$disconnect()
  })

  it('keeps manual checks available without admitting automatic work for free accounts', async () => {
    const owner = userId + '-manual'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test' } })
    try {
      const site = await ensureProductProject(owner, 'https://manual.example.com/')
      expect(await monitoringOptions(owner)).toEqual([])
      expect(await setProjectWatch({ projectId: site.id, userId: owner, interval: 'weekly' })).toMatchObject({ ok: false, code: 'INTERVAL_NOT_ALLOWED' })
      expect(await activateSiteMonitoring({ siteId: site.id, userId: owner, interval: 'weekly' })).toMatchObject({ ok: false, stage: 'schedule' })
      expect(await prisma.uptimeMonitor.count({ where: { projectId: site.id } })).toBe(0)
      expect(await prisma.runRequest.count({ where: { projectId: site.id } })).toBe(0)
    } finally { await prisma.user.delete({ where: { id: owner } }) }
  })

  it('admits one Site and one executable availability Outcome under concurrent URL admissions', async () => {
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const admissions = await Promise.all([
      ensureProductProject(userId, 'http://example.com:8080/pricing'),
      ensureProductProject(userId, 'http://example.com:8080/contact'),
    ])
    expect(admissions[0].id).toBe(admissions[1].id)
    const site = await prisma.project.findUniqueOrThrow({ where: { id: admissions[0].id }, include: {
      siteOutcomes: { include: { bindings: true } }, uptimeMonitor: true,
    } })
    expect(['http://example.com:8080/pricing', 'http://example.com:8080/contact']).toContain(site.url)
    expect(site.watchInterval).toBeNull()
    expect(site.watchNextRunAt).toBeNull()
    expect(site.uptimeMonitor).toBeNull()
    await expect(setProjectWatch({ projectId: site.id, userId, interval: 'weekly' })).resolves.toMatchObject({ ok: true })
    expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id }, include: { uptimeMonitor: true } })).toMatchObject({
      watchInterval: 'WEEKLY', watchNextRunAt: expect.any(Date),
      uptimeMonitor: { enabled: true, targetUrl: site.url, state: 'unknown', version: 1 },
    })
    expect(site.siteOutcomes).toHaveLength(1)
    expect(site.siteOutcomes[0].confirmedAt).toBeInstanceOf(Date)
    expect(site.siteOutcomes[0].bindings).toHaveLength(1)
    expect(site.siteOutcomes[0].bindings[0]).toMatchObject({ mechanism: 'HTTP_AVAILABILITY', required: true, enabled: true,
      config: { startUrl: site.url, expectedSelector: 'body' } })
  })

  it('updates the check address with both monitoring targets and keeps the earlier record in its own generation', async () => {
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const scope = 'https://settings-address.example.com'
    const site = await prisma.project.create({ data: { userId, name: 'Settings fixture', url: scope, canonicalHost: 'settings-address.example.com' } })
    try {
      await transactions.productTransaction(tx => ensureDefaultMonitoring(tx, site.id, userId, now))
      await expect(setProjectWatch({ projectId: site.id, userId, interval: 'weekly' }, { clock: fixedClock(now) })).resolves.toMatchObject({ ok: true })
      const oldMonitor = await prisma.uptimeMonitor.findUniqueOrThrow({ where: { projectId: site.id } })
      const previousProbe = await prisma.uptimeProbe.create({ data: { monitorId: oldMonitor.id, version: oldMonitor.version,
        targetUrl: oldMonitor.targetUrl, scheduledAt: now, observedAt: now, attempt: 1, result: 'OK', reason: 'response_ok',
        statusCode: 200, durationMs: 50, finalUrl: oldMonitor.targetUrl } })
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId: site.id, slug: 'page-loads' }, include: { bindings: true } })
      await prisma.project.update({ where: { id: site.id }, data: { watchLastRunAt: now } })
      const owner = { projectId: site.id, userId }
      await expect(saveSiteSettings({ ...owner, userId: 'another-owner' }, { checkAddress: scope + '/contact' })).rejects.toMatchObject({ status: 404 })
      await expect(saveSiteSettings(owner, { checkAddress: 'https://other.example.com/contact' })).rejects.toMatchObject({ code: 'PROJECT_HOST_MISMATCH' })
      expect(await prisma.uptimeMonitor.findUniqueOrThrow({ where: { projectId: site.id } })).toEqual(oldMonitor)

      const checkAddress = scope + '/contact'
      expect(await saveSiteSettings(owner, { checkAddress })).toEqual({ ok: true, checkAddress })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({
        url: checkAddress, watchTargetRevision: 2, watchLastRunAt: null, watchInterval: 'WEEKLY', watchNextRunAt: expect.any(Date),
      })
      expect(await prisma.uptimeMonitor.findUniqueOrThrow({ where: { projectId: site.id } })).toMatchObject({
        id: oldMonitor.id, targetUrl: checkAddress, version: oldMonitor.version + 1, state: 'unknown', lastCheckedAt: null,
      })
      expect(await prisma.outcomeExecutionBinding.findUniqueOrThrow({ where: { id: outcome.bindings[0].id } })).toMatchObject({
        version: 2, config: { startUrl: checkAddress, expectedSelector: 'body' },
      })
      expect(await prisma.uptimeProbe.findUniqueOrThrow({ where: { id: previousProbe.id } })).toEqual(previousProbe)
      await saveSiteSettings(owner, { checkAddress })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ watchTargetRevision: 2 })
    } finally { await prisma.project.delete({ where: { id: site.id } }) }
  })

  it('preserves existing Outcome identity, custom name, confirmation, binding and schedule on repeated setup', async () => {
    const site = await prisma.project.findFirstOrThrow({ where: { userId } })
    const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId: site.id } })
    const binding = await prisma.outcomeExecutionBinding.findFirstOrThrow({ where: { outcomeId: outcome.id } })
    await prisma.siteOutcome.update({ where: { id: outcome.id }, data: { name: 'Keep my website reachable', inferenceSource: 'user' } })
    await prisma.outcomeExecutionBinding.update({ where: { id: binding.id }, data: { version: 3 } })
    await transactions.productTransaction(tx => ensureDefaultMonitoring(tx, site.id, userId, now))
    const current = await prisma.project.findUniqueOrThrow({ where: { id: site.id } })
    const saved = await prisma.siteOutcome.findUniqueOrThrow({ where: { id: outcome.id }, include: { bindings: true } })
    expect(current.watchNextRunAt).toEqual(site.watchNextRunAt)
    expect(saved.name).toBe('Keep my website reachable')
    expect(saved.confirmedAt).toEqual(outcome.confirmedAt)
    expect(saved.bindings[0]).toMatchObject({ id: binding.id, version: 3 })
    expect(await transactions.productTransaction(tx => ensureDefaultMonitoring(tx, site.id, 'foreign-user', now))).toBe(false)
    try {
      await updateOwnedSiteIdentity({ projectId: site.id, userId }, { url: 'https://example.com' })
      await transactions.productTransaction(tx => ensureDefaultMonitoring(tx, site.id, userId, now))
      expect(await prisma.outcomeExecutionBinding.findUniqueOrThrow({ where: { id: binding.id } }))
        .toMatchObject({ version: 3, config: binding.config })
    } finally {
      await updateOwnedSiteIdentity({ projectId: site.id, userId }, { url: site.url })
    }
  })

  it('rechecks an expiring grant for each Site after delayed setup', async () => {
    const start = new Date('2026-10-16T12:00:00Z')
    const sites = await Promise.all(['earlier-clock', 'later-clock'].map((host, index) => prisma.project.create({ data: {
      userId, name: host, url: 'https://' + host + '.example.com/', canonicalHost: host + '.example.com', createdAt: new Date(100 + index), watchInterval: 'DAILY', watchLastError: MONITORING_SCHEDULE_UNAVAILABLE,
    } })))
    const grant = await prisma.entitlementGrant.create({ data: { userId, operationId: 'clock-grant-' + randomUUID(),
      grantedBy: 'local-fixture-operator', plan: 'TEAM', expiresAt: new Date(start.getTime() + 60_000) } })
    const transact = transactions.productTransaction
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(start)
    const delay = vi.spyOn(transactions, 'productTransaction').mockImplementation(async write => {
      const result = await transact(write)
      vi.setSystemTime(new Date(Date.now() + 2 * 60_000))
      return result
    })
    try {
      await initializeDefaultMonitoring(2, systemClock)
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[0].id } })).toMatchObject({ watchInterval: 'DAILY', watchNextRunAt: start })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[1].id } })).toMatchObject({ watchInterval: 'DAILY', watchNextRunAt: null })
    } finally {
      delay.mockRestore(); vi.useRealTimers()
      await prisma.entitlementGrant.delete({ where: { id: grant.id } })
      await prisma.project.deleteMany({ where: { id: { in: sites.map(site => site.id) } } })
    }
  })

  it('restores a Site for manual checking and retains Outcome identity and history', async () => {
    const restoreOwner = userId + '-restore'
    await prisma.user.create({ data: { id: restoreOwner, email: restoreOwner + '@example.test' } })
    try {
    const site = await ensureProductProject(restoreOwner, 'https://restored-origin.example.com/')
    const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId: site.id } })
    const lastRunAt = new Date(now.getTime() - 86_400_000)
    await prisma.project.update({ where: { id: site.id }, data: { watchInterval: 'CUSTOM', watchEveryMinutes: 180, watchLastRunAt: lastRunAt } })
    await prisma.siteOutcome.update({ where: { id: outcome.id }, data: { staleAfterMinutes: 900 } })
    const audit = await prisma.audit.create({ data: { userId: restoreOwner, projectId: site.id, url: 'https://restored-origin.example.com/', status: 'COMPLETED', completedAt: lastRunAt } })
    const run = await prisma.runRequest.create({ data: { projectId: site.id, requestedByUserId: restoreOwner, source: 'WATCH', idempotencyKey: randomUUID(),
      auditId: audit.id, status: 'COMPLETED', completedAt: lastRunAt } })
    const assessment = await prisma.outcomeAssessment.create({ data: { outcomeId: outcome.id, runRequestId: run.id, auditId: audit.id,
      state: 'CLEAR', summary: 'Historical fixture assessment', assessedAt: lastRunAt, validUntil: new Date(lastRunAt.getTime() + 900 * 60_000) } })
    await removeSite({ projectId: site.id, userId: restoreOwner })
    expect((await ensureProductProject(restoreOwner, 'https://restored-origin.example.com/again')).id).toBe(site.id)
    expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ deletedAt: null, watchInterval: null,
      watchNextRunAt: null, watchLastRunAt: lastRunAt, accountChecksEnabled: false })
    expect(await prisma.siteOutcome.findUniqueOrThrow({ where: { id: outcome.id } })).toMatchObject({ staleAfterMinutes: 900, confirmedAt: outcome.confirmedAt })
    expect(await prisma.outcomeAssessment.findUniqueOrThrow({ where: { id: assessment.id } })).toMatchObject({ state: 'CLEAR', assessedAt: assessment.assessedAt, validUntil: assessment.validUntil })
    } finally { await prisma.user.delete({ where: { id: restoreOwner } }) }
  })

  it('leaves untouched Sites and explicit pauses off during upkeep', async () => {
    // The existing Site is explicitly paused; upkeep must leave it alone.
    const existing = await prisma.project.findFirstOrThrow({ where: { userId } })
    await prisma.project.update({ where: { id: existing.id }, data: { watchInterval: null, watchNextRunAt: null, watchLastError: 'Paused.' } })
    const legacy = await prisma.project.create({ data: { userId, name: 'Legacy', url: 'https://legacy.example.com', canonicalHost: 'legacy.example.com' } })
    await initializeDefaultMonitoring(20, fixedClock(now))
    expect(await prisma.project.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({ watchInterval: null, watchNextRunAt: null })
    expect(await prisma.siteOutcome.count({ where: { projectId: legacy.id, slug: 'page-loads', bindings: { some: { mechanism: 'HTTP_AVAILABILITY' } } } })).toBe(0)
    expect(await prisma.project.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({ watchInterval: null, watchNextRunAt: null, watchLastError: 'Paused.' })
  })
  it('honors active, expired and revoked plan grants while preserving the account subscription', async () => {
    const policyNow = new Date()
    const grant = await prisma.entitlementGrant.create({ data: { userId, operationId: 'local-monitoring-grant-' + randomUUID(),
      grantedBy: 'local-fixture-operator', plan: 'TEAM', expiresAt: new Date(policyNow.getTime() + 60 * 60_000) } })
    try {
      for (const phase of ['active', 'expired', 'revoked'] as const) {
        await prisma.entitlementGrant.update({ where: { id: grant.id }, data: {
          expiresAt: new Date(policyNow.getTime() + (phase === 'expired' ? -1 : 60 * 60_000)), revokedAt: phase === 'revoked' ? policyNow : null,
        } })
        const site = await prisma.project.create({ data: { userId, name: 'Grant policy fixture',
          url: 'https://' + phase + '.example.com/', canonicalHost: phase + '.example.com' } })
        expect(await transactions.productTransaction(tx => ensureDefaultMonitoring(tx, site.id, userId, policyNow))).toBe(true)
        const result = await setProjectWatch({ projectId: site.id, userId, interval: 'daily' }, { clock: fixedClock(policyNow) })
        expect(result.ok).toBe(phase === 'active')
        expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({
          watchInterval: phase === 'active' ? 'DAILY' : null, watchNextRunAt: phase === 'active' ? policyNow : null })
      }
      expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({ plan: 'FREE', subscriptionStatus: 'NONE' })
    } finally { await prisma.entitlementGrant.delete({ where: { id: grant.id } }) }
  })
  it('uses the same live grant and account policy for schedule options and persisted changes', async () => {
    const owner = userId + '-options', checkedAt = new Date()
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test' } })
    const beta = vi.spyOn(betaPolicy, 'hasOpenBetaAccess').mockReturnValue(false)
    try {
      const site = await ensureProductProject(owner, 'https://schedule-options.example.com/')
      const grant = await prisma.entitlementGrant.create({ data: { userId: owner, operationId: 'options-' + randomUUID(),
        grantedBy: 'local-fixture-operator', plan: 'BUILDER', expiresAt: new Date(checkedAt.getTime() + 3_600_000) } })
      for (const phase of ['active', 'expired', 'revoked', 'inactive'] as const) {
        await prisma.entitlementGrant.update({ where: { id: grant.id }, data: {
          expiresAt: new Date(checkedAt.getTime() + (phase === 'expired' ? -60_000 : 3_600_000)),
          revokedAt: phase === 'revoked' ? checkedAt : null,
        } })
        await prisma.user.update({ where: { id: owner }, data: { lifecycleStatus: phase === 'inactive' ? 'DELETING' : 'ACTIVE' } })
        await prisma.project.update({ where: { id: site.id }, data: { watchInterval: 'WEEKLY', watchNextRunAt: checkedAt } })
        const before = await prisma.project.findUniqueOrThrow({ where: { id: site.id } })
        expect(await monitoringOptions(owner), phase).toEqual(phase === 'active' ? ['weekly', 'daily', 'hourly', 'custom'] : [])
        const saved = await setProjectWatch({ projectId: site.id, userId: owner, interval: 'hourly' }, { clock: fixedClock(checkedAt) })
        expect(saved.ok, phase).toBe(phase === 'active')
        if (phase === 'active') expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ watchInterval: 'HOURLY', watchNextRunAt: checkedAt })
        else expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toEqual(before)
      }
      expect(await prisma.user.findUniqueOrThrow({ where: { id: owner } })).toMatchObject({ plan: 'FREE', subscriptionStatus: 'NONE' })
    } finally { beta.mockRestore(); await prisma.user.delete({ where: { id: owner } }) }
  })

  it('admits a fresh first check after a retained-cadence pause and reuses only that new pending check', async () => {
    const owner = userId + '-resume'
    const requested = vi.spyOn(runRequests, 'requestOutcomeRun')
    await prisma.user.create({ data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE', id: owner, email: owner + '@example.test' } })
    try {
      const site = await ensureProductProject(owner, 'https://resume-activation.example.com/')
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId: site.id, slug: 'page-loads' } })
      await expect(setProjectWatch({ projectId: site.id, userId: owner, interval: 'weekly' })).resolves.toMatchObject({ ok: true })
      const oldDate = new Date(Date.now() - 86_400_000)
      const audit = await prisma.audit.create({ data: { projectId: site.id, userId: owner, url: 'https://resume-activation.example.com/',
        status: 'COMPLETED', completedAt: oldDate } })
      const prior = await prisma.runRequest.create({ data: { projectId: site.id, requestedByUserId: owner, source: 'WEB',
        auditId: audit.id, idempotencyKey: 'monitoring-start:' + outcome.id, status: 'COMPLETED', requestedAt: oldDate, completedAt: oldDate,
        selections: { create: { outcomeId: outcome.id } } } })
      expect(await setProjectWatch({ projectId: site.id, userId: owner, action: 'pause' })).toMatchObject({ ok: true })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ watchInterval: 'WEEKLY', watchNextRunAt: null })
      const activated = await activateSiteMonitoring({ siteId: site.id, userId: owner, interval: 'weekly' })
      await expect(requested.mock.results[0].value).resolves.toMatchObject({ reused: false })
      expect(activated)
        .toMatchObject({ ok: true, firstCheck: 'requested', reused: false })
      const admitted = await prisma.runRequest.findFirstOrThrow({ where: { projectId: site.id,
        idempotencyKey: 'monitoring-start:' + outcome.id + ':resume:' + prior.id } })
      expect(admitted.auditId).toBeTruthy()
      expect(admitted.auditId).not.toBe(audit.id)
      expect(admitted.status).toBe('QUEUED')
      const saved = await prisma.project.findUniqueOrThrow({ where: { id: site.id } })
      expect(saved).toMatchObject({ watchPausedAt: null, watchNextRunAt: expect.any(Date) })
      expect(await activateSiteMonitoring({ siteId: site.id, userId: owner, interval: 'weekly' }))
        .toMatchObject({ ok: true, firstCheck: 'requested', reused: true })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toEqual(saved)
      expect(await prisma.runRequest.count({ where: { projectId: site.id } })).toBe(2)
      expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: prior.id } })).toMatchObject({ status: 'COMPLETED', completedAt: oldDate })
    } finally { requested.mockRestore(); await prisma.user.delete({ where: { id: owner } }) }
  })

  it('advances a bounded setup batch past a persistent failure without treating it as an explicit pause', async () => {
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const sites = await Promise.all(['failed-setup', 'following-setup'].map((host, index) => prisma.project.create({ data: {
      userId, name: host, url: 'https://' + host + '.example.com/', canonicalHost: host + '.example.com',
      createdAt: new Date('2000-01-0' + (index + 1) + 'T00:00:00Z'),
      watchInterval: 'WEEKLY', watchLastError: MONITORING_SCHEDULE_UNAVAILABLE,
    } })))
    // A real per-Site write failure inside the serializable transaction.
    if (!/^[a-z0-9]+$/.test(sites[0].id)) throw new Error('Unexpected fixture identity')
    await prisma.$executeRawUnsafe(`ALTER TABLE site_outcomes ADD CONSTRAINT fixture_failed_monitoring_setup CHECK ("projectId" <> '${sites[0].id}') NOT VALID`)
    try {
      await initializeDefaultMonitoring(1, fixedClock(now))
      await initializeDefaultMonitoring(1, fixedClock(now))
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[1].id } })).toMatchObject({ watchInterval: 'WEEKLY', watchNextRunAt: now })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[0].id } })).toMatchObject({ watchInterval: 'WEEKLY', watchLastError: MONITORING_SCHEDULE_UNAVAILABLE,
        watchLastAttemptAt: null, monitoringSetupRetryAt: new Date(now.getTime() + 60_000) })
      await prisma.$executeRawUnsafe('ALTER TABLE site_outcomes DROP CONSTRAINT fixture_failed_monitoring_setup')
      const later = new Date(now.getTime() + 120_000)
      await prisma.project.update({ where: { id: sites[0].id }, data: { watchLastError: 'Paused.' } })
      await initializeDefaultMonitoring(1, fixedClock(later))
      expect(await prisma.siteOutcome.count({ where: { projectId: sites[0].id } })).toBe(0)
      await prisma.project.update({ where: { id: sites[0].id }, data: { watchLastError: MONITORING_SCHEDULE_UNAVAILABLE } })
      await initializeDefaultMonitoring(1, fixedClock(later))
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[0].id } })).toMatchObject({ watchInterval: 'WEEKLY', watchNextRunAt: later,
        monitoringSetupRetryAt: null })
      expect(await prisma.siteOutcome.count({ where: { projectId: sites[0].id } })).toBe(1)
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE site_outcomes DROP CONSTRAINT IF EXISTS fixture_failed_monitoring_setup')
      await prisma.project.deleteMany({ where: { id: { in: sites.map(site => site.id) } } })
    }
  })
  it('skips a locked Site before applying the setup limit and initializes it after release', async () => {
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const sites = await Promise.all(['locked-setup', 'independent-setup'].map((host, index) => prisma.project.create({ data: {
      userId, name: host, url: 'https://' + host + '.example.com/', canonicalHost: host + '.example.com',
      createdAt: new Date(100 + index), watchInterval: 'WEEKLY', watchLastError: MONITORING_SCHEDULE_UNAVAILABLE,
    } })))
    let release!: () => void, locked!: () => void
    const released = new Promise<void>(resolve => { release = resolve })
    const ready = new Promise<void>(resolve => { locked = resolve })
    const held = prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${sites[0].id} FOR UPDATE`
      locked()
      await released
    }, { timeout: 10_000 })
    try {
      await Promise.race([ready, held])
      const setup = initializeDefaultMonitoring(1, fixedClock(now))
      try {
        await vi.waitFor(async () => {
          expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[1].id } }))
            .toMatchObject({ watchInterval: 'WEEKLY', watchNextRunAt: now })
        }, { timeout: 1500 })
        expect(await prisma.siteOutcome.count({ where: { projectId: sites[0].id } })).toBe(0)
      } finally {
        release()
        await held
        await setup
      }
      await initializeDefaultMonitoring(1, fixedClock(now))
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[0].id } }))
        .toMatchObject({ watchInterval: 'WEEKLY', watchNextRunAt: now, monitoringSetupRetryAt: null })
      expect(await prisma.siteOutcome.count({ where: { projectId: { in: sites.map(site => site.id) } } })).toBe(2)
    } finally {
      release()
      await held
      await prisma.project.deleteMany({ where: { id: { in: sites.map(site => site.id) } } })
    }
  })
  it('excludes inactive accounts before applying the backfill batch limit', async () => {
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const inactiveUser = 'inactive-monitoring-' + randomUUID(), policyNow = new Date()
    await prisma.user.create({ data: { id: inactiveUser, email: inactiveUser + '@example.test', lifecycleStatus: 'SUSPENDED' } })
    try {
      const paused = await prisma.project.create({ data: { userId: inactiveUser, name: 'Inactive fixture',
        url: 'https://inactive.example.com/', canonicalHost: 'inactive.example.com', createdAt: new Date(0) } })
      const active = await prisma.project.create({ data: { userId, name: 'Eligible fixture',
        url: 'https://eligible.example.com/', canonicalHost: 'eligible.example.com', watchInterval: 'WEEKLY', watchLastError: MONITORING_SCHEDULE_UNAVAILABLE } })
      expect(await transactions.productTransaction(tx => ensureDefaultMonitoring(tx, paused.id, inactiveUser, policyNow))).toBe(false)
      await initializeDefaultMonitoring(1, fixedClock(policyNow))
      expect(await prisma.project.findUniqueOrThrow({ where: { id: active.id } })).toMatchObject({ watchInterval: 'WEEKLY', watchNextRunAt: policyNow })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: paused.id } })).toMatchObject({ watchInterval: null, watchNextRunAt: null })
      expect(await prisma.siteOutcome.count({ where: { projectId: paused.id } })).toBe(0)
    } finally { await prisma.user.delete({ where: { id: inactiveUser } }) }
  })
  it('skips a free account before the setup limit while preserving paused, leased and unrelated halted clocks', async () => {
    const free = userId + '-free'
    await prisma.user.create({ data: { id: free, email: free + '@example.test' } })
    await prisma.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const states = ['disallowed', 'allowed', 'paused', 'leased', 'unrelated'] as const
    const sites = await Promise.all(states.map((state, index) => prisma.project.create({ data: {
      userId: state === 'disallowed' ? free : userId, name: state, url: 'https://' + state + '.example.test/', canonicalHost: state + '.example.test',
      createdAt: new Date(1000 + index), watchInterval: state === 'disallowed' ? 'DAILY' : 'WEEKLY',
      watchLastAttemptAt: now, watchLastRunAt: now, watchNextRunAt: null,
      watchLastError: state === 'unrelated' ? 'Unknown operational failure' : MONITORING_SCHEDULE_UNAVAILABLE,
      ...(state === 'paused' ? { watchPausedAt: now } : {}),
      ...(state === 'leased' ? { watchLeaseUntil: new Date(now.getTime() + 600_000) } : {}),
    } })))
    try {
      await initializeDefaultMonitoring(1, fixedClock(now))
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[0].id } }))
        .toMatchObject({ watchNextRunAt: null, monitoringSetupRetryAt: null })
      await initializeDefaultMonitoring(1, fixedClock(now))
      expect(await prisma.project.findUniqueOrThrow({ where: { id: sites[1].id } }))
        .toMatchObject({ watchNextRunAt: now, watchLastError: null, watchLastAttemptAt: now, watchLastRunAt: now })
      for (const site of sites.slice(2)) expect(await prisma.project.findUniqueOrThrow({ where: { id: site.id } })).toEqual(site)
    } finally {
      await prisma.user.delete({ where: { id: free } })
      await prisma.project.deleteMany({ where: { id: { in: sites.map(site => site.id) } } })
    }
  })
})
