import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ watches: vi.fn(), notifications: vi.fn(), contexts: vi.fn(), lock: vi.fn(), dispatch: vi.fn(), progressive: vi.fn(),
  coordinator: vi.fn(), prescriptions: vi.fn(), retirement: vi.fn(), lease: vi.fn(), stuck: vi.fn(), projections: vi.fn(), runs: vi.fn(), watchSetup: vi.fn(), archives: vi.fn(), previews: vi.fn(), history: vi.fn(), retention: vi.fn() }))
vi.mock('@/lib/queue/lock', () => ({ tryAcquireLock: mocks.lock,
  withSchedulerLease: mocks.lease }))
vi.mock('@/lib/audit/project-watch', () => ({ processDueProjectWatches: mocks.watches, retryPendingWatchNotifications: mocks.notifications }))
vi.mock('@/lib/sites/application/default-monitoring', () => ({ initializeDefaultMonitoring: mocks.watchSetup }))
vi.mock('@/lib/notifications/service', () => ({ deliverWebsiteSummaries: async () => {} }))
vi.mock('@/lib/email/maintenance', () => ({ maintainEmailDelivery: async () => {}, retryPendingNurtureEmails: async () => {} }))
vi.mock('@/lib/sites/connections/google', () => ({ refreshDueGoogleContexts: mocks.contexts }))
vi.mock('@/lib/sites/accounts/retention', () => ({ deleteExpiredAccountMessages: async () => 0 }))
vi.mock('@/lib/billing/provider-budget', () => ({ deleteExpiredProviderWindows: async () => 0 }))
vi.mock('@/lib/audit/recover-audit-job', () => ({ recoverCompletedImprovementProjections: mocks.projections, runStuckAuditRecoverySweep: mocks.stuck }))
vi.mock('@/lib/leads/run-nurture', () => ({ runNurtureSweep: async () => ({}) }))
vi.mock('@/lib/integrity/watch', () => ({ processIntegrityMaintenance: async () => ({ walks: 0, pulseWalks: 0 }) }))
vi.mock('@/lib/growth/issue-rollup', () => ({ runIssueRollup: async () => ({}) }))
vi.mock('@/lib/growth/gsc-pull', () => ({ runGscPull: async () => {} }))
vi.mock('@/lib/growth/ga-pull', () => ({ runGaPull: async () => {} }))
vi.mock('@/lib/signals/product-signals', () => ({ deleteExpiredProductSignals: async () => 0 }))
vi.mock('@/lib/audit/preview-archive/worker', () => ({ runPreviewArchives: mocks.archives }))
vi.mock('@/lib/audit/preview-retention', () => ({ runPreviewRetention: mocks.previews }))
vi.mock('@/lib/audit/free-history-retention', () => ({ runFreeHistoryRetention: mocks.history }))
vi.mock('@/lib/audit/run-data-retention', () => ({ runDataRetention: mocks.retention }))
vi.mock('@/lib/sites/application/run-leases', () => ({ recoverExpiredSiteRuns: mocks.runs }))
vi.mock('@/lib/sites/application/run-requests', () => ({ reconcileOutcomeRunsForAudit: async () => {} }))
vi.mock('@/lib/audit/dispatch', () => ({ dispatchPendingAudits: mocks.dispatch }))
vi.mock('@/lib/audit/progressive/runtime', () => ({ recoverPendingCoordinators: mocks.coordinator }))
vi.mock('@/lib/audit/progressive/engine', () => ({ recoverActiveTaskGraphs: mocks.progressive }))
vi.mock('@/lib/audit/enqueue-ai-review', () => ({ recoverPendingAiReviews: mocks.prescriptions }))
vi.mock('@/lib/audit/progressive/delivery-window', () => ({ retireObsoleteTaskDeliveries: mocks.retirement }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
import { runDataRetentionTick, startRecoveryScheduler } from '../recovery-scheduler'
import { logger } from '@/lib/logger'

beforeEach(() => {
  vi.useFakeTimers(); vi.resetAllMocks()
  mocks.lock.mockResolvedValue(true)
  mocks.lease.mockImplementation(async (_name: string, task: (signal: AbortSignal) => Promise<void>) => task(new AbortController().signal))
  mocks.watches.mockResolvedValue({ processed: 0, enqueued: 0, errors: 0 })
  mocks.watchSetup.mockResolvedValue(undefined)
  mocks.notifications.mockResolvedValue(0)
  mocks.contexts.mockResolvedValue(undefined)
  mocks.dispatch.mockResolvedValue(0)
  mocks.progressive.mockResolvedValue(0)
  mocks.coordinator.mockResolvedValue(undefined)
  mocks.prescriptions.mockResolvedValue(0)
  mocks.retirement.mockResolvedValue(undefined)
  mocks.stuck.mockResolvedValue({ requeued: 0, failed: 0, checked: 0 })
  mocks.projections.mockResolvedValue({ projected: 0, failed: 0, checked: 0 })
  mocks.runs.mockResolvedValue(0)
})
afterEach(() => vi.useRealTimers())

describe('independent scheduled Site maintenance', () => {
  it('checks due notifications independently of global maintenance rate windows', async () => {
    mocks.lock.mockResolvedValue(false)
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(125_000)
      expect(mocks.notifications).toHaveBeenCalledTimes(5)
      expect(mocks.lock.mock.calls.some(([name]) => name === 'project-watch-notifications')).toBe(false)
    } finally { await scheduler.stop() }
  })
  it('checks due Sites in bounded passes independently of global maintenance rate windows', async () => {
    mocks.lock.mockResolvedValue(false)
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(125_000)
      expect(mocks.watches).toHaveBeenCalledTimes(5)
      expect(mocks.watchSetup).toHaveBeenCalledTimes(5)
      expect(mocks.lock.mock.calls.some(([name]) => name === 'project-watches')).toBe(false)
    } finally { await scheduler.stop() }
  })

  it('keeps one slow Site admission pass from overlapping itself while independent maintenance continues', async () => {
    let finish!: (result: { processed: number; enqueued: number; errors: number }) => void
    mocks.watches.mockReturnValue(new Promise(resolve => { finish = resolve }))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(125_000)
      expect(mocks.watches).toHaveBeenCalledOnce()
      expect(mocks.watchSetup).toHaveBeenCalledTimes(5)
      expect(mocks.notifications).toHaveBeenCalledTimes(5)
      expect(mocks.archives).toHaveBeenCalledTimes(3)
      expect(mocks.previews).toHaveBeenCalledOnce()
      expect(mocks.history).toHaveBeenCalledOnce()
      expect(mocks.contexts).toHaveBeenCalledOnce()
      expect(mocks.runs).toHaveBeenCalledTimes(2)
    } finally { finish({ processed: 0, enqueued: 0, errors: 0 }); await scheduler.stop() }
  })

  it('uses separate distributed claim windows for independent recoveries', async () => {
    const claimed = new Set<string>()
    mocks.lock.mockImplementation(async (name: string) => {
      if (claimed.has(name)) return false
      claimed.add(name); return true
    })
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(30_000)
      expect(mocks.stuck).toHaveBeenCalledOnce()
      expect(mocks.projections).toHaveBeenCalledOnce()
      expect(mocks.runs).toHaveBeenCalledOnce()
      expect(claimed.size).toBe(3)
    } finally { await scheduler.stop() }
  })

  it('continues projection and Site run recovery after legacy recovery fails', async () => {
    mocks.stuck.mockRejectedValue(new Error('Legacy queue unavailable'))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(30_000)
      expect(mocks.projections).toHaveBeenCalledOnce()
      expect(mocks.runs).toHaveBeenCalledOnce()
    } finally { await scheduler.stop() }
  })

  it.each(['stuck', 'projections', 'runs'] as const)('keeps other recovery lanes moving while %s is slow', async lane => {
    let finish!: () => void
    mocks[lane].mockReturnValue(new Promise(resolve => { finish = () => resolve(lane === 'stuck' ? { requeued: 0, failed: 0, checked: 0 }
      : lane === 'projections' ? { projected: 0, failed: 0, checked: 0 } : 0) }))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(250_000)
      expect(mocks[lane]).toHaveBeenCalledOnce()
      for (const other of ['stuck', 'projections', 'runs'] as const) if (other !== lane)
        expect(mocks[other]).toHaveBeenCalledTimes(3)
    } finally { finish(); await scheduler.stop() }
  })

  it('recovers already admitted graphs even when the pending admission sweep fails', async () => {
    mocks.dispatch.mockRejectedValue(new Error('Pending admission query unavailable'))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(11_000)
      expect(mocks.dispatch).toHaveBeenCalledTimes(2)
      expect(mocks.progressive).toHaveBeenCalledTimes(2)
    } finally { await scheduler.stop() }
  })

  const progressiveStages = ['dispatch', 'coordinator', 'progressive', 'prescriptions', 'retirement'] as const
  it.each(progressiveStages)('continues other progressive work while %s is stalled', async stage => {
    let finish!: () => void
    mocks[stage].mockReturnValue(new Promise(resolve => { finish = () => resolve(undefined) }))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(25_000)
      expect(mocks[stage]).toHaveBeenCalledOnce()
      for (const peer of progressiveStages) if (peer !== stage) expect(mocks[peer]).toHaveBeenCalledTimes(3)
    } finally { finish(); await scheduler.stop() }
  })

  it('continues database-backed recovery when Redis scheduler leases are unavailable', async () => {
    mocks.lease.mockResolvedValue(false)
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(11_000)
      expect(mocks.dispatch).toHaveBeenCalledTimes(2)
      expect(mocks.coordinator).toHaveBeenCalledTimes(2)
      expect(mocks.progressive).toHaveBeenCalledTimes(2)
      expect(mocks.prescriptions).not.toHaveBeenCalled()
      expect(mocks.retirement).not.toHaveBeenCalled()
      const names = mocks.lease.mock.calls.map(([name]) => name)
      expect(new Set(names.filter(name => name.startsWith('progressive-')))).toEqual(new Set([
        'progressive-prescriptions', 'progressive-retirement',
      ]))
    } finally { await scheduler.stop() }
  })

  it('retries notifications even when Site admission fails', async () => {
    mocks.watches.mockRejectedValue(new Error('Admission unavailable'))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mocks.notifications).toHaveBeenCalledTimes(3)
      expect(mocks.contexts).toHaveBeenCalledOnce()
    } finally { await scheduler.stop() }
  })

  it('continues Site admission while notification delivery is slow without overlapping deliveries', async () => {
    let finish!: (count: number) => void
    mocks.notifications.mockReturnValue(new Promise<number>(resolve => { finish = resolve }))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(345_000)
      expect(mocks.watches).toHaveBeenCalledTimes(12)
      expect(mocks.notifications).toHaveBeenCalledOnce()
    } finally { finish(0); await scheduler.stop() }
  })

  it('continues Site admission and alerts while provider context refresh is slow', async () => {
    let finish!: () => void
    mocks.contexts.mockReturnValue(new Promise<void>(resolve => { finish = resolve }))
    const scheduler = startRecoveryScheduler()
    try {
      await vi.advanceTimersByTimeAsync(345_000)
      expect(mocks.contexts).toHaveBeenCalledOnce()
      expect(mocks.watches).toHaveBeenCalledTimes(12)
      expect(mocks.notifications).toHaveBeenCalledTimes(12)
    } finally { finish?.(); await scheduler.stop() }
  })
})

describe('run data retention tick', () => {
  const result = { expiredEvents: 3, progressEvents: 2, compactedMarkup: 1, vacuumed: ['audit_pipeline_events'], complete: true,
    databaseBytesBefore: 4_100_000_000, databaseBytesAfter: 4_000_000_000, storageCapBytes: 5_000_000_000, databaseToVolumeCapRatio: 0.8 }

  it('runs once per daily lock and reports storage pressure', async () => {
    mocks.retention.mockResolvedValue(result)
    await runDataRetentionTick()
    expect(mocks.lock).toHaveBeenCalledWith('run-data-retention', 23 * 60 * 60 * 1000)
    expect(mocks.retention).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith('Run data retention completed with database storage warning',
      expect.objectContaining({ expiredEvents: 3, databaseToVolumeCapPercent: 80, databasePressure: 'warning' }))
  })

  it('skips when another worker already ran it today', async () => {
    mocks.lock.mockResolvedValue(false)
    await runDataRetentionTick()
    expect(mocks.retention).not.toHaveBeenCalled()
  })

  it('logs urgent pressure and failures as errors', async () => {
    mocks.retention.mockResolvedValueOnce({ ...result, databaseToVolumeCapRatio: 0.9 })
    await runDataRetentionTick()
    expect(logger.error).toHaveBeenCalledWith('Run data retention completed with urgent database storage pressure', expect.objectContaining({ databasePressure: 'urgent' }))
    mocks.retention.mockRejectedValueOnce(new Error('boom'))
    await runDataRetentionTick()
    expect(logger.error).toHaveBeenCalledWith('Run data retention failed', expect.any(Error))
  })
})
