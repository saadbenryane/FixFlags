import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { startRecoveryScheduler } from '../recovery-scheduler'
import { retryPendingWatchNotifications } from '@/lib/audit/project-watch'
import * as watches from '@/lib/audit/project-watch'
import * as comparison from '@/lib/audit/diff-flags'
import { setProjectWatch } from '@/lib/sites/application/monitoring-settings'

const provider = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/lib/email/client', () => ({ resend: { emails: { send: provider.send } } }))
// Other distributed maintenance is unavailable. Real alert claims still own delivery.
vi.mock('@/lib/queue/lock', () => ({ tryAcquireLock: async () => false, withSchedulerLease: async () => false }))

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip
run('Watch retry backlog through the installed scheduler', () => {
  const users: string[] = []
  beforeAll(() => {
    const database = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname))
      throw new Error('Use the disposable execution verifier')
  })
  afterEach(async () => {
    vi.useRealTimers(); vi.restoreAllMocks()
    await prisma.audit.deleteMany({ where: { userId: { in: users } } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    users.length = 0
  })
  afterAll(async () => { await prisma.$disconnect() })

  async function cohort(count: number) {
    const now = new Date(), userId = randomUUID()
    await prisma.user.create({ data: { id: userId, email: userId + '@notification.test', emailVerified: true, role: 'admin', plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    users.push(userId)
    const ids = Array.from({ length: count }, () => randomUUID())
    await prisma.project.createMany({ data: ids.map(id => ({ id: 'site-' + id, userId, name: 'Notification fixture',
      canonicalHost: id + '.example.test', url: 'https://' + id + '.example.test/', watchInterval: 'WEEKLY',
      watchNextRunAt: new Date(now.getTime() + 86400_000) })) })
    await prisma.audit.createMany({ data: ids.map(id => ({ id, userId, projectId: 'site-' + id,
      url: 'https://' + id + '.example.test/', status: 'COMPLETED', recheckTrigger: 'WATCH', completedAt: now,
      improvementProjectedAt: now, reportCompleteness: 'FULL', watchRegressionCount: 1, watchRecoveryCount: 0,
      watchNotificationStatus: 'PENDING' })) })
    await prisma.flag.createMany({ data: ids.map(id => ({ auditId: id, checkId: 'security-headers-missing-csp',
      source: 'DETERMINISTIC', rubric: 'SECURITY', severity: 'IMPORTANT', confidence: 1, position: 0,
      problem: 'Content policy is missing', evidence: 'Controlled missing header', whyItMatters: 'Policy is absent', fix: 'Add the policy' })) })
    return { ids, now }
  }

  it('selects verified owners before limiting retries and retains an unverified backlog for later', async () => {
    const earlier = await cohort(3), later = await cohort(1)
    const pending = await prisma.audit.findUniqueOrThrow({ where: { id: earlier.ids[0] } })
    await prisma.user.update({ where: { id: pending.userId! }, data: { emailVerified: false } })
    provider.send.mockReset().mockImplementation(async () => ({ data: { id: randomUUID() }, error: null }))
    expect(await retryPendingWatchNotifications(1)).toBe(1)
    expect(provider.send).toHaveBeenCalledOnce()
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: later.ids[0] } }))
      .toMatchObject({ watchNotificationStatus: 'SENT', watchNotificationAttempts: 1 })
    expect(await prisma.audit.count({ where: { id: { in: earlier.ids },
      watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0 } })).toBe(3)
    await prisma.user.update({ where: { id: pending.userId! }, data: { emailVerified: true } })
    expect(await retryPendingWatchNotifications(3)).toBe(3)
    expect(provider.send).toHaveBeenCalledTimes(4)
    expect(await prisma.audit.count({ where: { id: { in: earlier.ids },
      watchNotificationStatus: 'SENT', watchNotificationAttempts: 1 } })).toBe(3)
  })

  it.each(['already-paused', 'changed-during-classification'] as const)('suppresses Watch alerts when monitoring is %s without erasing the findings', async phase => {
    const { ids: [id] } = await cohort(1)
    provider.send.mockReset().mockResolvedValue({ data: { id: 'must-not-send' }, error: null })
    const audit = await prisma.audit.findUniqueOrThrow({ where: { id } })
    const pause = () => setProjectWatch({ projectId: audit.projectId!, userId: audit.userId!, action: 'pause' })
    if (phase === 'already-paused') expect(await pause()).toMatchObject({ ok: true })
    else {
      const original = comparison.getFlagDiffSummary
      vi.spyOn(comparison, 'getFlagDiffSummary').mockImplementation(async (parent, child) => {
        const result = await original(parent, child)
        expect(await pause()).toMatchObject({ ok: true })
        return result
      })
    }
    await watches.notifyWatchRegression(id)
    expect(provider.send).not.toHaveBeenCalled()
    vi.restoreAllMocks()
    // A rejected stale claim is cancelled by the next permission-aware pass.
    await retryPendingWatchNotifications(5)
    expect(provider.send).not.toHaveBeenCalled()
    expect(await prisma.audit.findUniqueOrThrow({ where: { id } })).toMatchObject({ watchNotificationStatus: 'NOT_APPLICABLE',
      watchNotificationAttempts: 0, watchRegressionCount: 1 })
    expect(await prisma.flag.count({ where: { auditId: id } })).toBe(1)
  })

  it.each([2, 3])('records a later Site alert while the first provider request is still in flight with batch size %s', async limit => {
    const { ids: [first, sameSite, later], now } = await cohort(3)
    await prisma.audit.update({ where: { id: first }, data: { updatedAt: new Date(now.getTime() - 60_000) } })
    await prisma.audit.update({ where: { id: sameSite }, data: {
      projectId: 'site-' + first, url: 'https://' + first + '.example.test/', updatedAt: new Date(now.getTime() - 30_000),
    } })
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    provider.send.mockReset().mockImplementation(async (message: { tags: Array<{ name: string; value: string }> }) => {
      const id = message.tags.find(tag => tag.name === 'audit_id')!.value
      if (id === first) await held
      return { data: { id: 'accepted-' + id }, error: null }
    })
    const sweep = retryPendingWatchNotifications(limit)
    try {
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: first } })).toMatchObject({
          watchNotificationStatus: 'SENDING', watchNotificationAttempts: 1, watchNotificationProviderId: null,
        })
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: later } })).toMatchObject({
          watchNotificationStatus: 'SENT', watchNotificationAttempts: 1, watchNotificationProviderId: 'accepted-' + later,
        })
      }, { timeout: 1500 })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: sameSite } })).toMatchObject({
        watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0,
      })
      expect(provider.send).toHaveBeenCalledTimes(2)
    } finally {
      release()
      await sweep
    }
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: first } })).toMatchObject({
      watchNotificationStatus: 'SENT', watchNotificationAttempts: 1, watchNotificationProviderId: 'accepted-' + first,
    })
    if (limit === 2) {
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: sameSite } })).toMatchObject({
        watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0,
      })
      expect(await retryPendingWatchNotifications(2)).toBe(1)
    }
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: sameSite } })).toMatchObject({
      watchNotificationStatus: 'SENT', watchNotificationAttempts: 1, watchNotificationProviderId: 'accepted-' + sameSite,
    })
    expect(provider.send).toHaveBeenCalledTimes(3)
  })

  it('gives a waiting Site its turn before returning to a selected Site’s backlog', async () => {
    const { ids: [first, sameSite, slowSite, waitingSite], now } = await cohort(4)
    await prisma.$transaction([
      prisma.audit.update({ where: { id: first }, data: { updatedAt: new Date(now.getTime() - 60_000) } }),
      prisma.audit.update({ where: { id: sameSite }, data: {
        projectId: 'site-' + first, url: 'https://' + first + '.example.test/', updatedAt: new Date(now.getTime() - 50_000),
      } }),
      prisma.audit.update({ where: { id: slowSite }, data: { updatedAt: new Date(now.getTime() - 40_000) } }),
    ])
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const started: string[] = []
    provider.send.mockReset().mockImplementation(async (message: { tags: Array<{ name: string; value: string }> }) => {
      const id = message.tags.find(tag => tag.name === 'audit_id')!.value
      started.push(id)
      if (id === slowSite || id === sameSite) await held
      return { data: { id: 'accepted-' + id }, error: null }
    })
    const sweep = retryPendingWatchNotifications(4)
    try {
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: waitingSite } })).toMatchObject({
          watchNotificationStatus: 'SENT', watchNotificationAttempts: 1,
        })
      }, { timeout: 1500 })
      expect(started.indexOf(waitingSite)).toBeGreaterThan(started.indexOf(first))
      if (started.includes(sameSite)) expect(started.indexOf(sameSite)).toBeGreaterThan(started.indexOf(waitingSite))
    } finally {
      release()
      await sweep
    }
    expect(started.indexOf(sameSite)).toBeGreaterThan(started.indexOf(waitingSite))
    expect(provider.send).toHaveBeenCalledTimes(4)
  })

  it('recovers more than one batch without consuming failed retries or duplicating accepted alerts', async () => {
    const { ids, now } = await cohort(61)
    const failed = ids[0]
    provider.send.mockReset().mockImplementation(async (message: { tags: Array<{ name: string; value: string }> }) => {
      const id = message.tags.find(tag => tag.name === 'audit_id')!.value
      return id === failed ? { data: null, error: { message: 'Controlled temporary outage' } }
        : { data: { id: 'fixture-accepted-' + id }, error: null }
    })
    vi.useFakeTimers({ now, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const retries = vi.spyOn(watches, 'retryPendingWatchNotifications')
    const scheduler = startRecoveryScheduler()
    try {
      let pass = 0
      for (const [advance, settled] of [[6000, 20], [24_000, 40], [30_000, 60], [30_000, 61]]) {
        await vi.advanceTimersByTimeAsync(advance)
        expect(retries).toHaveBeenCalledTimes(++pass)
        await retries.mock.results[pass - 1].value
        expect(await prisma.audit.count({ where: {
          id: { in: ids }, watchNotificationAttempts: 1, watchNotificationStatus: { in: ['SENT', 'FAILED'] },
        } })).toBe(settled)
        expect(provider.send).toHaveBeenCalledTimes(settled)
      }
      await vi.advanceTimersByTimeAsync(30_000)
      await retries.mock.results.at(-1)!.value
      await retryPendingWatchNotifications()
      expect(provider.send).toHaveBeenCalledTimes(61)
      const receipt = await prisma.audit.findUniqueOrThrow({ where: { id: failed } })
      expect(receipt).toMatchObject({ watchNotificationStatus: 'FAILED', watchNotificationAttempts: 1,
        watchNotificationNextAttemptAt: expect.any(Date) })
      expect(receipt.watchNotificationNextAttemptAt!.getTime()).toBeGreaterThan(Date.now())
      expect(await prisma.audit.count({ where: { id: { in: ids }, watchNotificationStatus: 'SENT' } })).toBe(60)
      provider.send.mockResolvedValue({ data: { id: 'recovered-provider' }, error: null })
      vi.setSystemTime(receipt.watchNotificationNextAttemptAt!)
      await Promise.all([retryPendingWatchNotifications(), retryPendingWatchNotifications()])
      expect(provider.send).toHaveBeenCalledTimes(62)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: failed } })).toMatchObject({
        watchNotificationStatus: 'SENT', watchNotificationAttempts: 2, watchNotificationNextAttemptAt: null })
    } finally { await scheduler.stop() }
  }, 30_000)

  it.each(['PENDING', 'SENDING'] as const)('defers unreadable %s classification before the batch limit and preserves a changed retry schedule', async status => {
    const { ids, now } = await cohort(2)
    const original = comparison.getFlagDiffSummary
    const broken = ids[0], healthy = ids[1]
    await prisma.audit.update({ where: { id: broken }, data: { watchNotificationStatus: status,
      updatedAt: new Date(now.getTime() - 60_000) } })
    const classify = vi.spyOn(comparison, 'getFlagDiffSummary').mockImplementation(async (parent, child) => {
      if (child === broken) throw new Error('Controlled unreadable comparison')
      return original(parent, child)
    })
    provider.send.mockReset().mockResolvedValue({ data: { id: 'accepted' }, error: null })
    vi.useFakeTimers({ toFake: ['Date'], now })
    expect(await retryPendingWatchNotifications(1)).toBe(1)
    const deferred = await prisma.audit.findUniqueOrThrow({ where: { id: broken } })
    expect(deferred).toMatchObject({ watchNotificationAttempts: 0,
      watchNotificationNextAttemptAt: new Date(now.getTime() + 30_000) })
    expect(await retryPendingWatchNotifications(1)).toBe(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: healthy } })).toMatchObject({ watchNotificationStatus: 'SENT' })
    expect(provider.send).toHaveBeenCalledOnce()
    vi.setSystemTime(deferred.watchNotificationNextAttemptAt!)
    const later = new Date(Date.now() + 60_000)
    classify.mockImplementation(async (_parent, child) => {
      if (child !== broken) throw new Error('Unexpected retry')
      await prisma.audit.update({ where: { id: broken }, data: { watchNotificationNextAttemptAt: later } })
      throw new Error('Concurrent deferral')
    })
    expect(await retryPendingWatchNotifications(1)).toBe(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: broken } })).toMatchObject({
      watchNotificationAttempts: 0, watchNotificationNextAttemptAt: later })
    classify.mockRestore()
    vi.setSystemTime(later)
    await retryPendingWatchNotifications(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: broken } })).toMatchObject({
      watchNotificationStatus: 'SENT', watchNotificationAttempts: 1 })
  })

  it.each(['PENDING', 'FAILED', 'SENDING'] as const)('excludes transferred and undated %s observations before limiting the retry batch', async status => {
    const { ids, now } = await cohort(3)
    const [transferred, undated, eligible] = ids
    const replacement = await prisma.user.create({ data: { email: randomUUID() + '@notification.test' } })
    users.push(replacement.id)
    await prisma.project.update({ where: { id: 'site-' + transferred }, data: { userId: replacement.id } })
    await prisma.audit.updateMany({ where: { id: { in: [transferred, undated] } }, data: {
      watchNotificationStatus: status, updatedAt: new Date(now.getTime() - 60_000) } })
    await prisma.audit.update({ where: { id: undated }, data: {
      completedAt: null, updatedAt: new Date(now.getTime() - 60_000) } })
    provider.send.mockReset().mockResolvedValue({ data: { id: 'accepted-current-owner' }, error: null })

    expect(await retryPendingWatchNotifications(1)).toBe(1)

    expect(await prisma.audit.findUniqueOrThrow({ where: { id: eligible } })).toMatchObject({
      watchNotificationStatus: 'SENT', watchNotificationAttempts: 1,
      watchNotificationProviderId: 'accepted-current-owner' })
    expect(provider.send).toHaveBeenCalledOnce()
    const preserved = await prisma.audit.findMany({ where: { id: { in: [transferred, undated] } } })
    for (const audit of preserved) expect(audit).toMatchObject({ watchNotificationStatus: status,
      watchNotificationAttempts: 0, watchNotificationPayload: null, watchNotifiedAt: null })
    expect(await retryPendingWatchNotifications(1)).toBe(0)
    expect(provider.send).toHaveBeenCalledOnce()
  })
})
