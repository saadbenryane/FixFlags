import { ensureWorkerAwake } from './wake'
import { setTimeout as delay } from 'node:timers/promises'
import { readWorkerHeartbeat } from './worker-heartbeat'
import { SiteRunRefusal } from '@/lib/sites/application/run-refusal'
import type { ExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { SITE_ASSESSMENT_COPY } from '@/lib/marketing/copy/site-assessment'

/** Refuse new work before quota or persistence. Accepted work keeps its recovery lease. */
export async function requireExecutionReady(scope?: ExecutionSpec['scope']): Promise<void> {
  const awake = await ensureWorkerAwake().then(() => true, () => false)
  let heartbeat = awake ? await readWorkerHeartbeat().catch(() => null) : null
  // Chromium starts concurrently with the queue consumers. Privileged checks
  // must still see a real browser proof before consuming quota.
  const deadline = Date.now() + 5000
  while (process.env.WORKER_WAKE_ORIGIN && scope !== 'CATEGORY' && heartbeat?.alive &&
      !heartbeat.browserOk && Date.now() < deadline) {
    await delay(200)
    heartbeat = await readWorkerHeartbeat().catch(() => null)
  }
  // Public categories publish independent evidence while browser tasks retain
  // their existing bounded recovery. Privileged setup still needs a browser.
  const browserRequired = scope !== 'CATEGORY'
  if (!heartbeat?.alive || browserRequired && !heartbeat.browserOk ||
      !heartbeat.workers.some((worker) => worker.queueState === 'idle' || worker.queueState === 'active')) {
    throw new SiteRunRefusal(
      'FixFlags cannot start a check right now. Please try again once the service is ready.',
      503,
      'EXECUTION_UNAVAILABLE',
    )
  }
  if (scope && heartbeat.workers.some(worker => !worker.supportedScopes?.includes(scope))) {
    throw new SiteRunRefusal(SITE_ASSESSMENT_COPY.workerScopeUnavailable, 503, 'EXECUTION_SCOPE_UNAVAILABLE')
  }
}
