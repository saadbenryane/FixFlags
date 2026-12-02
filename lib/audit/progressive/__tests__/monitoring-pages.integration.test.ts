import { TASK_QUEUES } from '../queues'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { requestSiteRun } from '@/lib/sites/application/run-requests'
import { requestScheduledSiteRun } from '@/lib/sites/application/scheduled-runs'
import { startWorker } from '@/lib/queue/worker'
import { getAuditQueue, getAuditTaskQueue } from '@/lib/queue/client'
import { clearWorkerHeartbeat, touchWorkerHeartbeat } from '@/lib/queue/worker-heartbeat'
import { getAuditBrowser, getBrowserDiagnostics, closeBrowser } from '@/lib/audit/screenshot'
import * as pageSessions from '@/lib/audit/browser/page-session'
import { getFlagDiffSummary } from '@/lib/audit/diff-flags'
import { readExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { recordSiteFlagFix } from '@/lib/sites/application/flag-verification'
import { executeSiteCommand } from '@/lib/sites/application/commands'
import { checkVerifierSchema } from '@/lib/audit/checks/verification'
import { hasRecordedRecoveryEvidence } from '@/lib/audit/recovery-evidence'
import { reconcileTasks, dispatchReadyTasks } from '../engine'
import { interruptedAnalysisWorkWhere, recordedWorkComplete } from '../recorded-completeness'
import { categoryCoverageExecutionSelect } from '@/lib/sites/application/site-execution'
import { getOwnedRun } from '@/lib/sites/application/run-queries'
import { loadSiteHome } from '@/lib/sites/application/queries'
import { loadSiteSummaries } from '@/lib/sites/application/list-sites'
import { processDueProjectWatches } from '@/lib/audit/project-watch'

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip
run('Observed Site page monitoring continuity', () => {
  const userId = 'pages-' + randomUUID(), projectId = 'pages-' + randomUUID()
  const origin = 'https://example.com', peer = origin + '/pricing'
  let linked = true, repaired = false, oversizedEntry = false, pauseDiscoveredCollection = false
  let entrySignIn: 'both' | 'browser' | null = null
  let performance: 'failed' | 'partial' | 'missing-peer' | 'healthy' | null = null
  let representativePath = '/'
  let pageResponse: 'failed' | 'challenge' | 'sign-in' | 'healthy' = 'healthy'
  let worker: ReturnType<typeof startWorker> | undefined
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(request.url!)
    if (request.url!.startsWith('/psi?')) {
      const input = new URL(request.url!, 'http://fixture.test')
      const representative = new URL(input.searchParams.get('url')!).pathname === representativePath
      response.setHeader('content-type', 'application/json')
      if (performance === 'missing-peer' && !representative) {
        response.statusCode = 403; response.end(JSON.stringify({ error: 'Fixture measurement unavailable' })); return
      }
      const slow = performance === 'failed' || performance === 'partial' && !representative
      response.end(JSON.stringify({ lighthouseResult: { requestedUrl: input.searchParams.get('url'), finalUrl: input.searchParams.get('url'), lighthouseVersion: '13.0.0',
        fetchTime: new Date().toISOString(),
        configSettings: { formFactor: input.searchParams.get('strategy') ?? 'desktop', throttlingMethod: 'simulate', throttling: { cpuSlowdownMultiplier: 4 } },
        categories: { performance: { score: 0.95 } }, audits: {
        'largest-contentful-paint': { numericValue: slow ? 3500 : 1000 }, 'cumulative-layout-shift': { numericValue: 0 },
        'first-contentful-paint': { numericValue: 500 }, 'total-blocking-time': { numericValue: 0 },
        'render-blocking-insight': { score: 1, metricSavings: { FCP: 0 } },
        'unused-javascript': { score: 1, details: { overallSavingsBytes: 0 } },
        'unused-css-rules': { score: 1, details: { overallSavingsBytes: 0 } },
        'image-delivery-insight': { score: 1, details: { debugData: { wastedBytes: 0 } } },
      } } })); return
    }
    if (request.url === '/robots.txt') { response.end('User-agent: *\nAllow: /'); return }
    if (request.url === '/sitemap.xml') {
      response.setHeader('content-type', 'application/xml')
      response.end('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + origin + '/</loc></url></urlset>'); return
    }
    if (request.url === '/' && entrySignIn === 'both') {
      response.writeHead(302, { location: '/login?discovery-fixture' }); response.end(); return
    }
    if (request.url === '/login?discovery-fixture') {
      response.setHeader('content-type', 'text/html')
      response.end('<!doctype html><title>Sign in to continue</title><h1>Sign in</h1><a href="#missing">Sign-in help</a>' +
        '<form method="post"><label>Email <input type="email" required></label><button>Continue</button></form>' +
        '<footer><a href="/sign-in-help" hidden>Documentation</a></footer>')
      return
    }
    const pricing = request.url === '/pricing'
    if (pricing && pageResponse === 'sign-in') {
      response.writeHead(302, { location: '/login?discovery-fixture' }); response.end(); return
    }
    response.setHeader('content-type', 'text/html')
    if (pricing && pageResponse !== 'healthy') {
      response.statusCode = pageResponse === 'failed' ? 503 : 200
      response.end(pageResponse === 'failed' ? '<html><body>Service temporarily unavailable</body></html>'
        : '<html><head><title>Just a moment...</title></head><body>Checking your browser before continuing</body></html>')
      return
    }
    response.end('<!doctype html><html lang="en"><head>' + (!pricing || repaired ? '<title>' + (pricing ? 'Our prices' : 'Useful service') + '</title>' : '') +
      '<meta name="description" content="Useful information about our service."><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
      '<body><main><h1>' + (pricing ? 'Our prices' : 'Useful service information') + '</h1><p>Read how our service helps you manage your work.</p>' +
      (!pricing && linked ? '<a href="/pricing">See prices</a>' : '') +
      (!pricing && oversizedEntry ? '<div hidden>' + 'x'.repeat(1_100_000) + '</div>' : '') + '</main></body></html>')
  })
  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname)) throw new Error('Use the disposable execution verifier')
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const nativeFetch = globalThis.fetch, transport = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    vi.stubGlobal('fetch', (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (url.hostname === 'www.googleapis.com' && url.pathname.startsWith('/pagespeedonline/')) {
        if (performance) return nativeFetch(transport + '/psi?' + url.searchParams.toString(), options)
        return Promise.resolve(new Response(JSON.stringify({ error: { message: 'Provider unavailable in this local fixture' } }), {
          status: 403, headers: { 'content-type': 'application/json' },
        }))
      }
      if (url.origin !== origin) throw new Error('External service unavailable in this fixture')
      return nativeFetch(transport + url.pathname + url.search, options)
    })
    const original = pageSessions.createAuditPage
    vi.spyOn(pageSessions, 'createAuditPage').mockImplementation((browser, url, options) => original(browser, url, { ...options,
      configurePage: async page => {
        if (pauseDiscoveredCollection && url === origin + '/') await getAuditTaskQueue('browser').pause()
        await options.configurePage?.(page)
        await page.route('**', async route => {
          const resource = new URL(route.request().url())
          if (resource.origin !== origin) { await route.abort('blockedbyclient'); return }
          const entryRedirect = resource.href === origin + '/' &&
            (entrySignIn === 'both' || entrySignIn === 'browser' && page.viewportSize()!.width > 600)
          const linkedRedirect = resource.href === peer && pageResponse === 'sign-in'
          if (entryRedirect || linkedRedirect) {
            await route.fulfill({ status: 200, contentType: 'text/html',
              body: '<!doctype html><title>Redirecting</title><script>addEventListener("DOMContentLoaded",()=>setTimeout(()=>location.replace("/login?discovery-fixture"),180))</script>' })
            return
          }
          const response = await nativeFetch(transport + resource.pathname + resource.search)
          await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
        })
      },
    }))
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: projectId, userId, name: 'Page continuity fixture', canonicalHost: 'example.com', url: origin + '/' } })
    await getAuditBrowser(); worker = startWorker(); await worker.waitUntilReady()
    const diagnostics = getBrowserDiagnostics()
    await touchWorkerHeartbeat({ browserOk: diagnostics.connected, activeBrowserContexts: diagnostics.activeContexts, queueState: 'idle' })
  })
  afterAll(async () => {
    await worker?.close(); await clearWorkerHeartbeat(); await closeBrowser()
    for (const queue of [getAuditQueue(), ...(Object.keys(TASK_QUEUES) as Array<keyof typeof TASK_QUEUES>).map(getAuditTaskQueue)]) {
      const client = await queue.client; await queue.close(); client.disconnect()
    }
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()))
    vi.restoreAllMocks(); vi.unstubAllGlobals()
    const fixtureUsers = [userId, userId + '-keyboard', userId + '-http-fallback', userId + '-discovered-gap', userId + '-category-gap']
    try {
      await prisma.audit.deleteMany({ where: { userId: { in: fixtureUsers } } })
      await prisma.user.deleteMany({ where: { id: { in: fixtureUsers } } })
    } finally { await prisma.$disconnect() }
  })
  async function complete(auditId: string) {
    try {
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId }, select: { improvementProjectedAt: true } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 120_000, interval: 200 })
    } catch (error) {
      const audit = await prisma.audit.findUniqueOrThrow({ where: { id: auditId }, select: { status: true, failureCode: true, progressDetail: true } })
      const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId, targetKey: { startsWith: 'task:' }, workState: { not: 'COMPLETED' } },
        select: { targetKey: true, workState: true, workErrorCode: true, workDependencies: true, workAttempts: true } })
      throw new Error('Monitoring projection did not settle: ' + JSON.stringify({ audit, tasks }), { cause: error })
    }
  }
  async function interruptPageCollectors(auditId: string, pageUrl: string, states: Array<'WAITING' | 'READY'>) {
    const cohort = await prisma.auditExecutionTask.findMany({ where: { auditId, pageUrl,
      workKind: { in: ['browser', 'captures'] }, workState: { in: states } }, select: { id: true, workKind: true, workInput: true } })
    expect(cohort.filter(task => task.workKind === 'browser').map(task => (task.workInput as { device: string }).device).sort())
      .toEqual(['desktop', 'mobile'])
    expect(cohort.some(task => task.workKind === 'captures')).toBe(true)
    const ids = cohort.map(task => task.id)
    const interrupted = await prisma.auditExecutionTask.updateMany({ where: { id: { in: ids }, auditId, workState: { in: states } },
      data: { workRecoveryUntil: new Date(0) } })
    expect(interrupted.count).toBe(ids.length)
    await dispatchReadyTasks(await reconcileTasks(auditId))
    expect(await prisma.auditExecutionTask.count({ where: { id: { in: ids }, auditId, workState: 'EXHAUSTED', status: 'FAILED' } })).toBe(ids.length)
    return ids
  }
  it('discovers a page, keeps checking after its link disappears, independently recovers and preserves recurrence', async () => {
    oversizedEntry = true
    const first = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'pages-initial' })
    await complete(first.auditId!)
    expect((await prisma.audit.findUniqueOrThrow({ where: { id: first.auditId! }, select: { failedModules: true } })).failedModules)
      .not.toEqual(expect.arrayContaining(['corridor']))
    expect(await prisma.auditPage.findFirst({ where: { auditId: first.auditId!, url: peer } })).not.toBeNull()
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: first.auditId!, targetKey: 'task:p0:browser' } }))
      .toMatchObject({ workResult: { data: { metadata: null, snapshot: { desktopHtmlTruncated: true,
        renderedSearchSnapshot: { sections: { links: { complete: true } } } } } } })
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: first.auditId! } }))
      .toMatchObject({ evidenceCoverage: { metadata: false }, reportCompleteness: 'PARTIAL' })
    const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: first.auditId!, checkId: 'title-missing', pageUrl: peer } })
    linked = false; repaired = true; entrySignIn = 'both'; requests.length = 0
    const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
    const watch = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: tick, now: tick })
    const admitted = await prisma.audit.findUniqueOrThrow({ where: { id: watch.auditId! } })
    expect(readExecutionSpec(admitted.executionSpec)).toMatchObject({ scope: 'SITE', monitoringPages: [origin + '/', peer] })
    expect(await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: tick, now: tick })).toMatchObject({ auditId: watch.auditId, reused: true })
    await complete(watch.auditId!)
    entrySignIn = null
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: watch.auditId! }, select: { reportCompleteness: true } }))
      .toMatchObject({ reportCompleteness: 'PARTIAL' })
    expect(requests).toContain('/pricing')
    expect(requests).toContain('/login?discovery-fixture')
    expect(await prisma.auditExecutionTask.count({ where: { auditId: watch.auditId!, pageUrl: origin + '/sign-in-help' } })).toBe(0)
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, targetKey: 'task:p0:http' } }))
      .toMatchObject({ workResult: { data: { metadata: null, document: { reason: 'public_sign_in_redirect', status: 200, complete: false } } } })
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, targetKey: 'task:p0:browser' } }))
      .toMatchObject({ workResult: { data: { metadata: null, snapshot: { publicSignInRedirect: true, desktopFinalUrl: origin + '/login?discovery-fixture' } } } })
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, targetKey: 'task:p0:browser-mobile' } }))
      .toMatchObject({ workResult: { data: { snapshot: { mobileSignInRedirect: true, captureMetrics: null } } } })
    expect(await prisma.auditPage.findFirstOrThrow({ where: { auditId: watch.auditId!, url: origin + '/' } }))
      .toMatchObject({ status: 'FAILED', failureCode: 'BROWSER_SCOPE_UNAVAILABLE' })
    expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: watch.auditId!, scopeKey: 'page:' + origin + '/', targetKey: 'module:seo' } }))
      .toMatchObject({ detail: { complete: false, passed: false, limitation: expect.stringContaining('reached sign-in') } })
    expect(await prisma.flag.count({ where: { auditId: watch.auditId!, pageUrl: origin + '/', checkId: 'broken-page-anchors' } })).toBe(0)
    for (const taskKey of ['keyboard-evidence', 'form-validation', 'mobile-navigation', 'flow']) {
      const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, targetKey: 'task:p0:' + taskKey } })
      expect(task).toMatchObject({ workState: 'BLOCKED', workAttempts: 1, workGeneration: 1, browserMeteredGenerations: 1,
        workErrorCode: 'PAGE_PUBLIC_SIGN_IN_REDIRECT', workResult: null })
      expect(task.browserCapacityMs).toBeGreaterThan(0)
    }
    expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: watch.auditId!, pageUrl: origin + '/',
      targetKey: 'module:form-validation' } })).toMatchObject({ detail: { complete: false, passed: false, limitation: expect.stringContaining('reached sign-in') } })
    expect(await prisma.auditPipelineEvent.findFirstOrThrow({ where: { auditId: watch.auditId!, event: 'page_response_unavailable' } }))
      .toMatchObject({ detail: { code: 'public_sign_in_redirect', httpStatus: 200, finalUrl: origin + '/login' } })
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, targetKey: 'task:p0:slow-replay' } }))
      .toMatchObject({ workState: 'COMPLETED', workAttempts: 1, workResult: { data: { flags: [],
        result: { reason: 'public_sign_in_redirect', navigationComplete: false, captures: [], screenshotUrls: [] },
        receipt: { complete: false, passed: false } } } })
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, targetKey: 'task:p0:journeys' } }))
      .toMatchObject({ workState: 'COMPLETED', workResult: { data: { flags: [], findingCount: 0,
        assessments: expect.arrayContaining([expect.objectContaining({ state: 'INCOMPLETE', reason: 'public_sign_in_redirect' })]) } } })
    const summary = await getFlagDiffSummary(admitted.parentId, watch.auditId!)
    expect(summary.fixed.map(item => item.id)).toContain(flag.id)
    expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: watch.auditId })
    repaired = false; requests.length = 0
    const next = new Date(tick.getTime() + 8 * 24 * 60 * 60 * 1000)
    const recurring = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: next, now: next })
    await complete(recurring.auditId!)
    expect(requests).toContain('/pricing')
    const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId: 'title-missing', pageUrl: peer } })
    expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
    const source = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
    expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: source.improvementId })
    oversizedEntry = false
  }, 360_000)

  it('uses the linked desktop sign-in observation without opening another keyboard browser context', async () => {
    const owner = userId + '-keyboard', siteId = projectId + '-keyboard'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Linked keyboard coverage',
      canonicalHost: 'example.com', url: origin + '/' } })
    const wasLinked = linked
    linked = true
    try {
      const initial = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB',
        scope: 'SITE', idempotencyKey: 'pages-keyboard-public' })
      await complete(initial.auditId!)
      const publicKeyboard = await prisma.auditExecutionTask.findFirstOrThrow({ where: {
        auditId: initial.auditId!, pageUrl: peer, workKind: 'keyboard',
      } })
      expect(publicKeyboard).toMatchObject({ workState: 'COMPLETED', browserMeteredGenerations: 1 })
      expect(publicKeyboard.browserCapacityMs).toBeGreaterThan(0)

      pageResponse = 'sign-in'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const watch = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
      await complete(watch.auditId!)
      const blocked = await prisma.auditExecutionTask.findFirstOrThrow({ where: {
        auditId: watch.auditId!, pageUrl: peer, workKind: 'keyboard',
      } })
      const desktop = await prisma.auditExecutionTask.findFirstOrThrow({ where: {
        auditId: watch.auditId!, pageUrl: peer, workKind: 'browser', targetKey: { endsWith: ':browser' },
      } })
      expect(desktop).toMatchObject({ workState: 'COMPLETED', workResult: { data: { snapshot: { publicSignInRedirect: true } } } })
      expect(blocked).toMatchObject({ workState: 'BLOCKED', workErrorCode: 'PAGE_PUBLIC_SIGN_IN_REDIRECT',
        workAttempts: 1, browserCapacityMs: 0, workDependencies: [desktop.targetKey.slice(5)] })
      expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: {
        auditId: watch.auditId!, scopeKey: 'page:' + peer, targetKey: 'module:keyboard',
      } })).toMatchObject({ status: 'COMPLETED', detail: { complete: false, passed: false,
        limitation: expect.stringContaining('reached sign-in') } })
      expect(await prisma.flag.count({ where: { auditId: watch.auditId!, pageUrl: peer,
        checkId: { in: ['focus-visible-missing', 'keyboard-nav-trap', 'keyboard-tab-order'] } } })).toBe(0)
    } finally { pageResponse = 'healthy'; linked = wasLinked }
  }, 180_000)

  it('discovers public HTTP links and retries scheduled browser evidence when only the browser reaches sign-in', async () => {
    const owner = userId + '-http-fallback', siteId = projectId + '-http-fallback'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'HTTP discovery fallback', canonicalHost: 'example.com', url: origin + '/',
      watchInterval: 'WEEKLY', watchNextRunAt: new Date(Date.now() - 60_000), notificationLevel: 'OFF' } })
    entrySignIn = 'browser'; linked = true; oversizedEntry = false; requests.length = 0
    try {
      expect(await processDueProjectWatches(1, { onlyProjectId: siteId })).toMatchObject({ enqueued: 1, errors: 0 })
      const run = await prisma.runRequest.findFirstOrThrow({ where: { projectId: siteId, source: 'WATCH' } })
      await complete(run.auditId!)
      expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'task:p0:browser' } }))
        .toMatchObject({ workResult: { data: { metadata: null, snapshot: { publicSignInRedirect: true,
          renderedSearchSnapshot: { sections: { links: { html: expect.stringContaining('/sign-in-help') } } } } } } })
      expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'task:p0:browser-mobile' } }))
        .toMatchObject({ workResult: { data: { snapshot: { consoleCoverage: { mobile: { finalUrl: origin + '/' } },
          captureMetrics: { loadingObservation: { scope: { finalUrl: origin + '/' } } } } } } })
      expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'task:p0:mobile-navigation' } }))
        .toMatchObject({ workState: 'COMPLETED', workResult: { data: { result: { finalUrl: origin + '/' } } } })
      expect(await prisma.auditPage.findFirst({ where: { auditId: run.auditId!, url: peer } })).not.toBeNull()
      expect(requests).toContain('/pricing')
      expect(await prisma.auditExecutionTask.count({ where: { auditId: run.auditId!, pageUrl: origin + '/sign-in-help' } })).toBe(0)
      expect(await prisma.auditPage.findFirstOrThrow({ where: { auditId: run.auditId!, url: origin + '/' } }))
        .toMatchObject({ status: 'COMPLETED', failureCode: 'BROWSER_SCOPE_UNAVAILABLE' })
      expect(await prisma.auditExecutionTask.count({ where: { auditId: run.auditId!, ...interruptedAnalysisWorkWhere } })).toBe(0)
      await vi.waitFor(async () => expect(await prisma.project.findUniqueOrThrow({ where: { id: siteId } }))
        .toMatchObject({ watchConsecutiveFailures: 1 }), { timeout: 10_000 })
      const retry = await prisma.project.findUniqueOrThrow({ where: { id: siteId } })
      const observation = await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })
      expect(observation).toMatchObject({ status: 'COMPLETED', reportCompleteness: 'PARTIAL' })
      expect(retry.watchNextRunAt).toEqual(new Date(observation.completedAt!.getTime() + 15 * 60_000))
      entrySignIn = null
      await getAuditQueue().pause()
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(retry.watchNextRunAt!.getTime() + 1000)
        await vi.waitFor(async () => {
          expect(await processDueProjectWatches(1, { onlyProjectId: siteId })).toEqual({ processed: 1, enqueued: 1, errors: 0 })
        }, { timeout: 8000, interval: 200 })
      } finally { vi.useRealTimers(); await getAuditQueue().resume() }
      const watch = await prisma.runRequest.findFirstOrThrow({ where: { projectId: siteId, source: 'WATCH', id: { not: run.id } } })
      expect(watch.executionSpec).toMatchObject({ scope: 'SITE', monitoringPages: [origin + '/', peer] })
      await complete(watch.auditId!)
      expect(await prisma.auditPage.findFirstOrThrow({ where: { auditId: watch.auditId!, url: origin + '/' } }))
        .toMatchObject({ status: 'COMPLETED', failureCode: null })
      expect(await prisma.auditPage.findFirst({ where: { auditId: watch.auditId!, url: peer } })).not.toBeNull()
      await vi.waitFor(async () => expect(await prisma.project.findUniqueOrThrow({ where: { id: siteId } }))
        .toMatchObject({ watchConsecutiveFailures: 0, watchLastError: null }), { timeout: 10_000 })
    } finally { entrySignIn = null }
  }, 260_000)

  it('retains a newly discovered page after all collectors stop before creating its first row', async () => {
    const owner = userId + '-discovered-gap', siteId = projectId + '-discovered-gap'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Discovered page continuity fixture', canonicalHost: 'example.com', url: origin + '/',
      watchInterval: 'WEEKLY', watchNextRunAt: new Date(Date.now() - 60_000), notificationLevel: 'OFF' } })
    linked = true; repaired = false; pauseDiscoveredCollection = true
    try {
      expect(await processDueProjectWatches(1, { onlyProjectId: siteId })).toMatchObject({ enqueued: 1, errors: 0 })
      const first = await prisma.runRequest.findFirstOrThrow({ where: { projectId: siteId, source: 'WATCH' } })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: first.auditId!, pageUrl: peer,
        workKind: 'browser', workState: 'READY' } })).not.toBeNull(), { timeout: 30_000, interval: 100 })
      const interrupted = await interruptPageCollectors(first.auditId!, peer, ['READY'])
      pauseDiscoveredCollection = false; await getAuditTaskQueue('browser').resume()
      await complete(first.auditId!)
      expect(readExecutionSpec((await prisma.audit.findUniqueOrThrow({ where: { id: first.auditId! } })).executionSpec)?.monitoringPages).toBeUndefined()
      expect(await prisma.auditPage.findFirst({ where: { auditId: first.auditId!, url: peer } })).toBeNull()
      expect((await loadSiteHome(siteId))?.presentation.coverage).toMatchObject({ pagesReached: 1, pagesExpected: 2, complete: false })
      expect((await loadSiteSummaries(owner))[0]?.presentation.coverage).toMatchObject({ pagesReached: 1, pagesExpected: 2, complete: false })
      expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ status: 'COMPLETED' })
      expect(await getOwnedRun(owner, first.id)).toMatchObject({ completionState: 'PARTIAL' })
      await vi.waitFor(async () => expect(await prisma.project.findUniqueOrThrow({ where: { id: siteId } }))
        .toMatchObject({ watchConsecutiveFailures: 1 }), { timeout: 10_000 })
      const retry = await prisma.project.findUniqueOrThrow({ where: { id: siteId } })
      expect(retry.watchNextRunAt!.getTime()).toBeLessThan(Date.now() + 16 * 60_000)
      linked = false; requests.length = 0
      // Advance only admission's clock, keeping actual worker collection on the
      // real clock. This proves backoff policy without a fifteen-minute wait.
      await getAuditQueue().pause()
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(retry.watchNextRunAt!.getTime() + 1000)
        // Finishing worker activity can briefly hold the Site row. Let a later
        // sweep pick up the saved retry once the row becomes available.
        await vi.waitFor(async () => {
          expect(await processDueProjectWatches(1, { onlyProjectId: siteId })).toMatchObject({ enqueued: 1, errors: 0 })
        }, { timeout: 5000, interval: 100 })
      } finally { vi.useRealTimers(); await getAuditQueue().resume() }
      const next = await prisma.runRequest.findFirstOrThrow({ where: { projectId: siteId, id: { not: first.id } } })
      expect(readExecutionSpec((await prisma.audit.findUniqueOrThrow({ where: { id: next.auditId! } })).executionSpec))
        .toMatchObject({ monitoringPages: [origin + '/', peer] })
      await complete(next.auditId!)
      expect(requests).toContain('/pricing')
      expect(await prisma.flag.findFirst({ where: { auditId: next.auditId!, pageUrl: peer, checkId: 'title-missing' } })).not.toBeNull()
      // Provider observations remain unavailable in this local fixture. That
      // ordinary partial result is distinct from the recovered task exhaustion.
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: next.auditId! } }))
        .toMatchObject({ status: 'COMPLETED', reportCompleteness: 'PARTIAL' })
      await vi.waitFor(async () => expect(await prisma.project.findUniqueOrThrow({ where: { id: siteId } }))
        .toMatchObject({ watchConsecutiveFailures: 0, watchLastError: null }), { timeout: 10_000 })
      expect(await prisma.auditExecutionTask.count({ where: { id: { in: interrupted }, auditId: first.auditId!, pageUrl: peer,
        workState: 'EXHAUSTED', status: 'FAILED' } })).toBe(interrupted.length)
    } finally { vi.useRealTimers(); pauseDiscoveredCollection = false; await getAuditQueue().resume(); await getAuditTaskQueue('browser').resume(); linked = true; repaired = false }
  }, 180_000)

  it('keeps the recorded page cohort in a category recheck after collection stops before creating its page row', async () => {
    const owner = userId + '-category-gap', siteId = projectId + '-category-gap'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Category continuity fixture', canonicalHost: 'example.com', url: origin + '/' } })
    linked = true; repaired = false; oversizedEntry = false
    try {
      const first = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'category-gap-source' })
      await complete(first.auditId!)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: first.auditId!, checkId: 'title-missing', pageUrl: peer } })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      linked = false
      await getAuditTaskQueue('browser').pause()
      const gap = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'category-gap-interrupted' })
      expect(readExecutionSpec((await prisma.audit.findUniqueOrThrow({ where: { id: gap.auditId! } })).executionSpec))
        .toMatchObject({ monitoringPages: [origin + '/', peer] })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: gap.auditId!, pageUrl: peer,
        workKind: 'browser', workState: { in: ['WAITING', 'READY'] } } })).not.toBeNull(), { timeout: 10_000, interval: 100 })
      await interruptPageCollectors(gap.auditId!, peer, ['WAITING', 'READY'])
      await getAuditTaskQueue('browser').resume()
      await complete(gap.auditId!)
      expect(await prisma.auditPage.findFirst({ where: { auditId: gap.auditId!, url: peer } })).toBeNull()
      const expectedCoverage = { pagesReached: 1, pagesExpected: 2, complete: false }
      expect((await loadSiteHome(siteId))?.presentation.coverage).toMatchObject(expectedCoverage)
      expect((await loadSiteSummaries(owner))[0]?.presentation.coverage).toMatchObject(expectedCoverage)
      expect(await getOwnedRun(owner, gap.runId!)).toMatchObject({ completionState: 'PARTIAL',
        coverage: { gaps: expect.arrayContaining([{ area: 'site', reason: 'pages' }]) } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      repaired = true; requests.length = 0
      const category = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'CATEGORY',
        categoryArea: 'search', idempotencyKey: 'category-gap-repair' })
      expect(readExecutionSpec((await prisma.audit.findUniqueOrThrow({ where: { id: category.auditId! } })).executionSpec))
        .toMatchObject({ category: { sourceAuditId: gap.auditId, pages: [origin + '/', peer] } })
      await complete(category.auditId!)
      const recorded = await prisma.auditVerifierExecution.findMany({ where: { auditId: category.auditId!, ...categoryCoverageExecutionSelect.where },
        select: categoryCoverageExecutionSelect.select })
      expect(recordedWorkComplete(recorded)).toBe(true)
      expect(recordedWorkComplete(recorded.filter(record => record.targetKey !== 'task:p0:http'))).toBe(false)
      expect(await getOwnedRun(owner, category.runId!)).toMatchObject({ scope: 'CATEGORY', area: 'search' })
      expect(requests).toContain('/pricing')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: category.auditId })
      repaired = false; requests.length = 0
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const watch = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
      await complete(watch.auditId!)
      expect(requests).toContain('/pricing')
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: 'title-missing', pageUrl: peer } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: original.improvementId })
    } finally { await getAuditTaskQueue('browser').resume(); linked = true; repaired = false }
  }, 180_000)

  it('verifies every original Performance page despite a successful representative-page proof and recognizes recurrence', async () => {
    linked = true; repaired = true; performance = 'failed'
    try {
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'performance-scope-source' })
      await complete(source.auditId!)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'lcp-poor' } })
      expect(flag.affectedPaths).toEqual(expect.arrayContaining([origin + '/', peer]))
      representativePath = new URL(flag.pageUrl!).pathname
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      for (const phase of ['partial', 'missing-peer', 'healthy'] as const) {
        performance = phase
        const fix = await recordSiteFlagFix({ siteId: projectId, userId, flagId: flag.id,
          idempotencyKey: 'performance-scope-fix:' + phase, changeSummary: 'Improve loading on every original page' })
        const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, userId,
          flagId: flag.id, attemptId: fix.attemptId, idempotencyKey: 'performance-scope-verify:' + phase })
        if (!verification?.ok || !('verificationAuditId' in verification)) throw new Error('Fixture verification was not admitted')
        const auditId = verification.verificationAuditId!
        await complete(auditId)
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: auditId }, include: { verificationReceipts: true } })
        // This exact representative-page proof is successful in every phase.
        // It cannot replace missing or failed evidence from the original peer.
        const representative = audit.verificationReceipts.find(row => row.targetKey === 'check:lcp-poor')
        expect(representative, `Missing representative proof in ${phase}`).toBeDefined()
        expect(checkVerifierSchema.parse(representative?.detail)).toMatchObject({ verdict: 'passed', pageUrl: flag.pageUrl })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: phase === 'partial' ? 'UNCHANGED' : phase === 'missing-peer' ? 'INCONCLUSIVE' : 'IMPROVED',
          comparable: phase !== 'missing-peer', verificationAuditId: auditId })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({
          status: phase === 'healthy' ? 'FIXED' : 'OPEN', resolvedInId: phase === 'healthy' ? auditId : null })
        expect(hasRecordedRecoveryEvidence({ auditId, executionSpec: audit.executionSpec, flag, executions: audit.verificationReceipts }))
          .toBe(phase === 'healthy')
      }
      performance = 'failed'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const recurring = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: tick, now: tick })
      await complete(recurring.auditId!)
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId: 'lcp-poor' } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: original.improvementId })
      const recurringAudit = await prisma.audit.findUniqueOrThrow({ where: { id: recurring.auditId! }, select: { parentId: true } })
      expect((await getFlagDiffSummary(recurringAudit.parentId, recurring.auditId!)).regressed.map(item => item.id)).toContain(recurrence.id)
    } finally { performance = null; representativePath = '/'; linked = true; repaired = false }
  }, 360_000)

  it('flags a retained page response independently of the entry URL and verifies uncertainty, repair and recurrence', async () => {
    linked = false; repaired = true; pageResponse = 'failed'
    try {
      // The page was previously discovered, but is no longer linked. Its raw
      // response must remain actionable even when rendered inspection cannot run.
      await prisma.audit.create({ data: { projectId, userId, url: origin + '/', status: 'COMPLETED', completedAt: new Date(),
        executionSpec: { version: 1, scope: 'SITE', targetUrl: origin + '/', environment: 'production',
          checks: {}, outcomes: [], verificationTarget: null },
        pages: { create: [origin + '/', peer].map((url, position) => ({ url, normalizedUrl: url, position,
          role: position ? 'linked' : 'primary', status: 'COMPLETED' })) } } })
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'page-response-source' })
      await complete(source.auditId!)
      const original = await prisma.audit.findUniqueOrThrow({ where: { id: source.auditId! } })
      expect(readExecutionSpec(original.executionSpec)).toMatchObject({ monitoringPages: [origin + '/', peer] })
      const response = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, pageUrl: peer, workKind: 'http' } })
      expect(response.workResult).toMatchObject({ data: { document: { url: peer, status: 503, complete: true } } })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'page-http-error', pageUrl: peer } })
      expect(flag.evidence).toContain('503')
      expect(await prisma.flag.count({ where: { auditId: source.auditId!, checkId: 'page-http-error', pageUrl: origin + '/' } })).toBe(0)
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      for (const phase of ['failed', 'challenge', 'healthy'] as const) {
        pageResponse = phase
        const fix = await recordSiteFlagFix({ siteId: projectId, userId, flagId: flag.id,
          idempotencyKey: 'page-response-fix:' + phase, changeSummary: 'Restore the recorded page response' })
        const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, userId, flagId: flag.id,
          attemptId: fix.attemptId, idempotencyKey: 'page-response-verify:' + phase })
        if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Page response verification was not admitted')
        await complete(verification.verificationAuditId!)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: phase === 'failed' ? 'UNCHANGED' : phase === 'challenge' ? 'INCONCLUSIVE' : 'IMPROVED', comparable: phase !== 'challenge' })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: phase === 'healthy' ? 'FIXED' : 'OPEN' })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: verification.verificationAuditId!, targetKey: { startsWith: 'task:' } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'http'])
      }
      pageResponse = 'failed'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const recurring = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: tick, now: tick })
      await complete(recurring.auditId!)
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId: flag.checkId, pageUrl: peer } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: occurrence.improvementId })
    } finally { pageResponse = 'healthy'; linked = true; repaired = false }
  }, 360_000)
})
