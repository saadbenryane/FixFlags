import { startUptimeRuntime } from '@/lib/uptime/runtime'
import { startMemorySampler } from '@/lib/runtime/memory-sampler.mjs'
import { UnrecoverableError } from 'bullmq'
import { prisma } from '../db'
import { runAudit } from '../audit/runner'
import { enqueuePendingAiReview } from '../audit/enqueue-ai-review'
import { runRepoScan } from '../repo-scan/runner'
import { runFixPr } from '../repo-scan/fix-pr-runner'
import { createOwnedWorker } from './bullmq-ownership'
import { recordStalledJob, touchWorkerHeartbeat } from './worker-heartbeat'
import { AUDIT_DEADLINE_MS } from '../audit/pipeline-config'
import { isNonRetryableAuditError } from '../audit/pipeline-errors'
import { logger } from '../logger'
import { WORKER_CONCURRENCY } from './estimate'
import { closeIdleBrowser, getAuditBrowser, getBrowserDiagnostics } from '../audit/screenshot'
import { runBestEffort } from '../observability/best-effort'
import { runIntegrityPathJob } from '../integrity/run-path-job'
import { runIntegrityImprove } from '../integrity/improve'
import { reportOperationalError } from '../observability/report-error'
import { startProgressiveWorkers } from '../audit/progressive/runtime'
import { readExecutionSpec } from '../sites/domain/execution-spec'
import { startAdminOperationRuntime } from '@/lib/admin/runtime'
import { probeBrowserRendering } from '@/lib/audit/browser/health-probe'
import { browserCapacity } from '@/lib/audit/progressive/capacity'

const HEARTBEAT_INTERVAL_MS = 20_000
const BROWSER_IDLE_MS = 2 * 60_000
const BROWSER_PROBE_INTERVAL_MS = 15 * 60_000
const BROWSER_PROOF_MAX_AGE_MS = 20 * 60_000

function workerBrowserDiagnostics(lastBrowserProof = 0) {
  const browser = getBrowserDiagnostics()
  return {
    browserOk: browser.connected ||
      browser.parked === true && lastBrowserProof > 0 && Date.now() - lastBrowserProof < BROWSER_PROOF_MAX_AGE_MS,
    ...(browser.connected ? { lastBrowserConnectedAt: new Date().toISOString() } : {}),
    activeBrowserContexts: browser.activeContexts,
    browserResources: browser.resources,
    contextOwnership: browser.contextOwnership,
  }
}

export function startWorker() {
  let lastBrowserProof = 0
  let activeAuditJobs = 0
  const browserDiagnostics = () => workerBrowserDiagnostics(lastBrowserProof)
  const worker = createOwnedWorker(
    'audit',
    async (job) => {
      activeAuditJobs++
      try { await processAuditJob(job) }
      finally { activeAuditJobs-- }
    },
    {
      concurrency: WORKER_CONCURRENCY,
      lockDuration: AUDIT_DEADLINE_MS + 30_000,
      // An explicit retry owns fresh evidence after a stalled run.
      maxStalledCount: 0,
    }
  )

  async function processAuditJob(job: Parameters<Parameters<typeof createOwnedWorker>[1]>[0]) {
    void runBestEffort(
      () => touchWorkerHeartbeat({ ...browserDiagnostics(), queueState: 'active' }),
      { operation: 'worker_heartbeat', logger, context: { phase: 'active', jobId: String(job.id) } },
    )
    if (job.name === 'repo-scan') {
      const { repoScanId } = job.data as { repoScanId: string }
      await runRepoScan(repoScanId)
      return
    }
    if (job.name === 'repo-fix-pr') {
      const { repoFixPrId } = job.data as { repoFixPrId: string }
      await runFixPr(repoFixPrId)
      return
    }
    if (job.name === 'integrity-probe') {
      const { pathId, trigger } = job.data as { pathId: string; trigger?: string }
      try {
        await runIntegrityPathJob(pathId, trigger ?? 'schedule')
      } catch (error) {
        reportOperationalError('integrity-probe', error, { pathId, trigger })
        throw error
      }
      return
    }
    if (job.name === 'integrity-improve') {
      const { pathId } = job.data as { pathId: string }
      try {
        await runIntegrityImprove(pathId)
      } catch (error) {
        reportOperationalError('integrity-improve', error, { pathId })
        throw error
      }
      return
    }
    try {
      if (job.name === 'ai-review') {
        const { auditId } = job.data as { auditId: string }
        // Drain old Redis-only jobs into the shared durable task ledger.
        await enqueuePendingAiReview(auditId)
        return
      }
      const { auditId } = job.data as { auditId: string }
      await runAudit(auditId)
    } catch (err) {
      throw wrapAuditJobError(err)
    }
  }

  let browserRecoveryRunning = false
  let closing = false
  let probeRunning = false, lastProbeAttempt = 0
  const probeController = new AbortController()
  function probeBrowser(recovered = false) {
    if (closing || probeRunning || browserRecoveryRunning || !getBrowserDiagnostics().connected ||
        browserCapacity.running > 0 || Date.now() - lastProbeAttempt < 60_000 ||
        !recovered && lastBrowserProof > 0 && Date.now() - lastBrowserProof < BROWSER_PROBE_INTERVAL_MS) return
    probeRunning = true; lastProbeAttempt = Date.now()
    void getAuditBrowser().then(browser => probeBrowserRendering(browser, probeController.signal))
      .then(recordedAt => {
        lastBrowserProof = Date.parse(recordedAt)
        if (!closing) return touchWorkerHeartbeat({ ...browserDiagnostics(), lastSuccessfulBrowserProbeAt: recordedAt })
      })
      .catch(error => { if (!closing) logger.warn('Browser render probe failed', { message: error instanceof Error ? error.message : 'Probe failed' }) })
      .finally(() => { probeRunning = false })
  }
  function recoverBrowser() {
    const browser = getBrowserDiagnostics()
    if (closing || browser.connected || browserRecoveryRunning ||
        browser.parked && Date.now() - lastBrowserProof < BROWSER_PROBE_INTERVAL_MS) return
    browserRecoveryRunning = true
    // Startup and later recovery use the same nonblocking, single-flight path.
    // The shared browser manager owns physical launch and shutdown cleanup.
    void getAuditBrowser()
      .then(() => { if (!closing) return touchWorkerHeartbeat(browserDiagnostics()) })
      .catch(error => { if (!closing) logger.error('Worker browser recovery failed; independent work remains available', error) })
      .finally(() => { browserRecoveryRunning = false; probeBrowser(true) })
  }
  const heartbeatTimer = setInterval(() => {
    const diagnostics = browserDiagnostics()
    void runBestEffort(
      () => touchWorkerHeartbeat({ ...diagnostics, queueState: 'idle' }),
      { operation: 'worker_heartbeat', logger, context: { phase: 'idle' } },
    )
    recoverBrowser()
    probeBrowser()
    if (!closing && !probeRunning && !browserRecoveryRunning && lastBrowserProof > 0 &&
        activeAuditJobs === 0 && !tasks.activeCount() && browserCapacity.running === 0) {
      void closeIdleBrowser(BROWSER_IDLE_MS).catch(error => logger.warn('Idle browser shutdown failed', { error }))
    }
  }, HEARTBEAT_INTERVAL_MS)
  heartbeatTimer.unref?.()

  worker.on('completed', (job) => {
    void runBestEffort(
      () => touchWorkerHeartbeat({ ...browserDiagnostics(), queueState: 'idle' }),
      { operation: 'worker_heartbeat', logger, context: { phase: 'completed', jobId: String(job.id) } },
    )
    logger.info(`Audit job ${job.id} completed`, {
      name: job.name,
      auditId: (job.data as { auditId?: string }).auditId,
      pathId: (job.data as { pathId?: string }).pathId,
    })
  })

  worker.on('failed', async (job, err) => {
    void runBestEffort(
      () => touchWorkerHeartbeat({ ...browserDiagnostics(), queueState: 'idle' }),
      { operation: 'worker_heartbeat', logger, context: { phase: 'failed', jobId: String(job?.id ?? '') } },
    )
    logger.error(`Audit job ${job?.id} failed`, err)
    if (!job) return
    if (job.name === 'repo-scan') {
      const { repoScanId } = job.data as { repoScanId: string }
      await prisma.repoScan.updateMany({
        where: { id: repoScanId, status: { notIn: ['COMPLETED', 'FAILED'] } },
        data: { status: 'FAILED', errorMsg: err.message || 'Repo scan failed', completedAt: new Date() },
      })
      return
    }

    if (job.name === 'repo-fix-pr') {
      const { repoFixPrId } = job.data as { repoFixPrId: string }
      await prisma.repoFixPr.updateMany({
        where: { id: repoFixPrId, status: { not: 'CREATED' } },
        data: { status: 'FAILED', errorMsg: err.message || 'Fix PR creation failed' },
      })
      return
    }

    if (job.name === 'integrity-probe' || job.name === 'integrity-improve') return

    const auditId = (job.data as { auditId: string }).auditId
    const audit = await prisma.audit.findUnique({
      where: { id: auditId },
      select: { status: true, executionSpec: true },
    })
    if (audit?.status === 'FAILED' || audit?.status === 'COMPLETED') return
    if (readExecutionSpec(audit?.executionSpec)?.engine === 'progressive-v1') return

    const attempts = job.opts.attempts ?? 1
    if (job.attemptsMade >= attempts) {
      await prisma.audit.updateMany({
        where: {
          id: auditId,
          status: { notIn: ['COMPLETED', 'FAILED'] },
        },
        data: {
          status: 'FAILED',
          errorMsg: err.message || 'Audit failed after all retry attempts',
          failureCode: 'AUDIT_JOB_FAILED',
          failureStage: 'worker',
          failureMetadata: {
            attempts: job.attemptsMade,
            jobId: String(job.id),
          },
        },
      })
    }
  })

  worker.on('stalled', (jobId) => {
    void runBestEffort(
      recordStalledJob,
      { operation: 'worker_stalled_metric', logger, context: { jobId } },
    )
    logger.error(`Audit job ${jobId} stalled and will not be replayed`)
  })

  const tasks = startProgressiveWorkers()
  const uptime = startUptimeRuntime()
  const adminOperations = startAdminOperationRuntime()
  const waitForAuditWorker = worker.waitUntilReady.bind(worker)
  worker.waitUntilReady = async () => {
    const [connection] = await Promise.all([waitForAuditWorker(), tasks.waitUntilReady(), uptime.waitUntilReady(), adminOperations.waitUntilReady()])
    return connection
  }
  const memorySampler = startMemorySampler({ role: 'worker',
    readCounts: async () => ({ activeTasks: tasks.activeCount?.() ?? null, browserContexts: getBrowserDiagnostics().activeContexts }),
    emit: (sample: Record<string, string | number | null>) => logger.info('Runtime memory sample', sample),
  })
  void runBestEffort(
    () => touchWorkerHeartbeat({ ...browserDiagnostics(), queueState: 'idle' }),
    { operation: 'worker_heartbeat', logger, context: { phase: 'startup' } },
  )
  recoverBrowser()
  probeBrowser()
  const closeAuditWorker = worker.close.bind(worker)
  let workerClosing: Promise<void> | undefined
  worker.close = force => {
    if (workerClosing) return workerClosing
    closing = true
    memorySampler.stop()
    probeController.abort(new Error('Worker stopping'))
    clearInterval(heartbeatTimer)
    return workerClosing = Promise.all([closeAuditWorker(force), tasks.close(), uptime.close(), adminOperations.close()]).then(() => undefined)
  }
  return worker
}

export function wrapAuditJobError(error: unknown): Error {
  if (isNonRetryableAuditError(error)) {
    return new UnrecoverableError(
      error instanceof Error ? error.message : String(error)
    )
  }
  return error instanceof Error ? error : new Error(String(error))
}
