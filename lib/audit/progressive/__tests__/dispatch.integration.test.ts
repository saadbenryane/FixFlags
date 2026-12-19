import { TASK_QUEUES } from '../queues'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import type { Audit } from '@prisma/client'
import type { Browser, BrowserContext } from 'playwright'
import { Queue, Worker } from 'bullmq'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { createQueueRedis, createWorkerRedis } from '@/lib/queue/redis'
import { dispatchReadyTasks, dispatchTask, executeTask, loadTaskGraph, persistTaskPlan, reconcileTasks, recoverActiveTaskGraphs, recoverProgressiveTasks, recoverInterruptedTaskDelivery } from '../engine'
import { dispatchAudit, dispatchPendingAudits } from '@/lib/audit/dispatch'
import { serializeArtifact, TaskFailure, TASK_CRASH_LIMIT, MAX_TASKS_PER_AUDIT, type TaskKind, type TaskPlan } from '../contracts'
import { claimExecution, executionWrite, executionTransaction, withExecutionOwnership, currentExecutionOwnership, ExecutionOwnershipLost } from '@/lib/audit/execution-ownership'
import type { TaskContext, TaskHandler } from '../registry'
import { lifecycleHandlers } from '../lifecycle'
import * as openChecks from '@/lib/audit/open-check'
import { initialTaskPlan } from '../graph'
import { executionSpecSchema } from '@/lib/sites/domain/execution-spec'
import { collectionHandlers } from '../collectors'
import * as deliveryWindow from '../delivery-window'
import { taskDeliveryWindow, DELIVERY_RECHECK_MS } from '../queues'
import { safeFetchDocument } from '../../url'
import { publicHttpCapacity } from '../capacity'
import { openAuditContext } from '@/lib/audit/browser/context-lifetime'
import { commitObservation, nextObservationBatch, observationArtifact, observationBatchStart, OBSERVATION_TARGET, OBSERVATION_COHORT_TARGET } from '../observation-progress'
import { commitFindings, recordedTaskFindings } from '../results'
import { recordedPageEvidence } from '../lifecycle'
import { z } from 'zod'
import { projectCheckResults } from '@/lib/sites/check-results'
import { hasRecordedRecoveryEvidence } from '@/lib/audit/recovery-evidence'
import { JOURNEY_VERIFICATION_RULE } from '@/lib/audit/checks/journey-evidence'
import { capturePageKey } from '@/lib/audit/browser/observation-scope'
import { browserEvidence, evaluatorHandlers } from '../evaluators'
import { parseMetadataFromHtml } from '@/lib/audit/metadata'
import { browserArtifactSchema, resourceArtifactSchema } from '../snapshots'
import { actionHandlers } from '../actions'
import { nextControlProgress } from '../control-progress'
import { JudgeProviderError } from '@/lib/audit/judge'
import { searchEvidence } from '@/lib/sites/search-evidence'
import { SITEMAP_STRUCTURE_VERSION, searchReceiptSchema } from '@/lib/audit/search/contracts'
import { document as searchDocumentFixture } from '@/lib/audit/search/__tests__/fixtures'
import { buildCoverageFacts } from '@/lib/sites/coverage'
import { logger } from '@/lib/logger'

const dispatch = vi.hoisted(() => ({ queues: new Map<string, Queue>() }))
vi.mock('@/lib/queue/client', () => ({ getAuditTaskQueue: (resource: string) => dispatch.queues.get(resource)!,
  getAuditQueue: () => dispatch.queues.get('audit')! }))
vi.mock('@/lib/audit/screenshot', () => ({ getBrowserDiagnostics: () => ({ connected: true }) }))

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip
run('durable task dispatch with real PostgreSQL, Redis and workers', () => {
  const auditIds: string[] = []
  const workers: Worker[] = []
  const connections: ReturnType<typeof createQueueRedis>[] = []
  const handlers = new Map<string, TaskHandler>([['http', {
    kind: 'http', replay: 'read_only', timeoutMs: 1000,
    evaluate: async () => serializeArtifact('http', { observed: true }), validateResult: () => {},
  }]])

  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) ||
      !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname))
      throw new Error('Dispatch integration requires a disposable local execution database')
    const suffix = randomUUID()
    for (const resource of ['audit', ...Object.keys(TASK_QUEUES)]) {
      const connection = createQueueRedis()
      connections.push(connection)
      dispatch.queues.set(resource, new Queue('dispatch-' + resource + '-' + suffix, { connection }))
    }
    await dispatch.queues.get('browser')!.pause()
  })

  afterAll(async () => {
    await Promise.all(workers.map(worker => worker.close()))
    for (const queue of dispatch.queues.values()) {
      await queue.obliterate({ force: true })
      await queue.close()
    }
    connections.forEach(connection => connection.disconnect())
    await prisma.audit.deleteMany({ where: { id: { in: auditIds } } })
    await prisma.$disconnect()
  })

  afterEach(async () => {
    // Each case owns its own reservation cohort, including paused deliveries.
    await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({ where: { auditId: { in: auditIds }, workState: 'RUNNING' } })).toBe(0))
    await prisma.audit.deleteMany({ where: { id: { in: auditIds.splice(0) } } })
  })

  async function admission(kinds: TaskKind[]) {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', startedAt: new Date() } })
    auditIds.push(audit.id)
    await persistTaskPlan(audit.id, kinds.map((kind, position) => ({ kind, key: 'p' + position + ':' + kind,
      scope: 'page:' + position, input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [] })))
    // Ensure graph order and due times are explicit rather than relying on CUID ordering.
    const base = Date.now() - 10_000
    for (const [index, kind] of kinds.entries()) await prisma.auditExecutionTask.update({
      where: { auditId_targetKey_scopeKey: { auditId: audit.id, targetKey: 'task:p' + index + ':' + kind, scopeKey: 'page:' + index } },
      data: { createdAt: new Date(base + index), workRetryAt: new Date(base) },
    })
    return { audit, tasks: await loadTaskGraph(audit.id) }
  }

  async function startHttpWorker(selectedHandlers = handlers) {
    const connection = createWorkerRedis()
    connections.push(connection)
    const worker = new Worker(dispatch.queues.get('http')!.name, job => executeTask(job.data, selectedHandlers), { connection })
    workers.push(worker)
    await worker.waitUntilReady()
    return worker
  }

  it('delivers task metadata without repeatedly loading retained Audit evidence', async () => {
    const { audit } = await admission(['http', 'http', 'http', 'http'])
    const spec = { version: 1, engine: 'progressive-v1', targetUrl: audit.url, scope: 'SITE', environment: 'production',
      checks: {}, outcomes: [], verificationTarget: null }
    const retained = { content: 'x'.repeat(2_000_000) }
    await prisma.audit.update({ where: { id: audit.id }, data: { executionSpec: spec, includeAi: false, reviewDepth: 3,
      htmlMetadata: retained, performanceData: retained, flowData: retained, consoleErrors: retained } })
    const baseline = await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })
    const observed: Array<{ keys: string[]; bytes: number }> = []
    const observer: TaskHandler = { kind: 'http', replay: 'read_only', timeoutMs: 5000, validateResult: () => {},
      evaluate: async context => {
        observed.push({ keys: Object.keys(context.audit), bytes: Buffer.byteLength(JSON.stringify(context.audit)) })
        expect(context.audit).toMatchObject({ id: audit.id, url: audit.url, parentId: null, executionSpec: spec,
          userId: null, projectId: null, includeAi: false, reviewDepth: 3, scanAccessEncrypted: null,
          createdAt: audit.createdAt, startedAt: audit.startedAt })
        return serializeArtifact('http', { observed: true })
      } }
    const worker = await startHttpWorker(new Map([['http', observer]]))
    try {
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workState: 'COMPLETED' } }))
        .toBe(4), { timeout: 10_000, interval: 25 })
      expect(observed).toHaveLength(4)
      expect(observed.every(item => item.bytes < 10_000)).toBe(true)
      for (const item of observed) expect(item.keys).not.toEqual(expect.arrayContaining(['htmlMetadata', 'performanceData', 'flowData', 'consoleErrors']))
      expect(Buffer.byteLength(JSON.stringify(baseline))).toBeGreaterThan(8_000_000)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id }, select: { htmlMetadata: true, performanceData: true,
        flowData: true, consoleErrors: true } })).toEqual({ htmlMetadata: retained, performanceData: retained, flowData: retained, consoleErrors: retained })
      console.info('Local task Audit projection bytes', { fullAudit: Buffer.byteLength(JSON.stringify(baseline)),
        deliveries: observed.map(item => item.bytes) })
    } finally { await worker.close() }
  })

  it('reconciles ready dependencies without transferring settled control cohorts', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', startedAt: new Date() } })
    auditIds.push(audit.id)
    const input = { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }
    const contexts = Array.from({ length: 5000 }, (_, index) => 'form:' + index.toString(16).padStart(64, '0'))
    const states = ['COMPLETED', 'BLOCKED', 'EXHAUSTED'] as const
    await persistTaskPlan(audit.id, [
      ...states.map(state => ({ kind: 'flow' as const, key: state, scope: 'page:0',
        input: { ...input, verificationContexts: contexts }, dependencies: [] })),
      { kind: 'http', key: 'ongoing', scope: 'page:0', input, dependencies: [] },
      { kind: 'check', key: 'available', scope: 'page:0', input, dependencies: [...states] },
      { kind: 'check', key: 'waiting', scope: 'page:0', input, dependencies: ['ongoing'] },
    ])
    for (const state of states) await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, targetKey: 'task:' + state },
      data: { workState: state, status: state === 'COMPLETED' ? 'COMPLETED' : 'FAILED' } })
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, targetKey: 'task:ongoing' },
      data: { workState: 'RETRY_WAIT', status: 'FAILED', workRetryAt: new Date(Date.now() + 60_000) } })
    const baseline = await loadTaskGraph(audit.id)
    const graphBytes = Buffer.byteLength(JSON.stringify(baseline))
    const available = baseline.find(task => task.targetKey === 'task:available')!
    const findMany = prisma.auditExecutionTask.findMany.bind(prisma.auditExecutionTask)
    const queryRaw = prisma.$queryRaw.bind(prisma)
    const reads: number[] = []
    const orm = vi.spyOn(prisma.auditExecutionTask, 'findMany').mockImplementation(async args => {
      const rows = await findMany(args)
      if (args?.where?.auditId === audit.id) reads.push(Buffer.byteLength(JSON.stringify(rows)))
      return rows
    })
    const sql = vi.spyOn(prisma, '$queryRaw').mockImplementation(async (query, ...values) => {
      const rows = await queryRaw(query, ...values)
      if (Array.isArray(rows) && rows.some(row => row?.targetKey === available.targetKey))
        reads.push(Buffer.byteLength(JSON.stringify(rows)))
      return rows
    })
    try {
      expect(await reconcileTasks(audit.id)).toEqual([available.id])
      expect(reads).toHaveLength(1)
      expect(graphBytes).toBeGreaterThan(1_000_000)
      expect(reads[0]).toBeLessThan(10_000)
      console.info('Local task reconciliation bytes', { graphBytes, reconciliationBytes: reads[0] })
    } finally { orm.mockRestore(); sql.mockRestore() }
    const retained = await loadTaskGraph(audit.id)
    expect(retained.find(task => task.targetKey === 'task:waiting')?.workState).toBe('WAITING')
    expect(retained.filter(task => states.some(state => task.targetKey === 'task:' + state)))
      .toEqual(baseline.filter(task => states.some(state => task.targetKey === 'task:' + state)))
  })

  it('keeps retained browser markup for Search without copying it into other dependency consumers', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', startedAt: new Date() } })
    auditIds.push(audit.id)
    const input = { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }
    await persistTaskPlan(audit.id, [
      { kind: 'browser', key: 'observed:browser', scope: 'page:0', input, dependencies: [] },
      { kind: 'check', key: 'consumer:check', scope: 'page:0', input: { ...input, module: 'auth-checkout' }, dependencies: ['observed:browser'] },
      { kind: 'search', key: 'consumer:search', scope: 'page:0', input: { ...input, module: 'search-canonical' }, dependencies: ['observed:browser'] },
    ])
    const html = '<title>Retained observation</title><script>' + 'x'.repeat(900_000) + '</script>'
    const artifact = serializeArtifact('browser', browserArtifactSchema.parse({ pageId: 'observed-page',
      metadata: parseMetadataFromHtml('<title>Retained observation</title>', audit.url),
      snapshot: { desktopUrl: null, mobileUrl: null, desktopBase64: null, mobileBase64: null, desktopHtml: html,
        consoleErrors: [], captureStatus: { desktop: 'ok', mobile: 'pending' }, captureFailures: [] } }))
    const source = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'browser' } })
    await prisma.auditExecutionTask.update({ where: { id: source.id }, data: { workState: 'COMPLETED', status: 'COMPLETED',
      workResult: artifact as never, detail: { retained: 'x'.repeat(900_000) }, evidenceReference: { retained: 'x'.repeat(900_000) } } })
    const received = new Map<string, { bytes: number; html: string | null }>()
    const observers = (['check', 'search'] as const).map(kind => ({ kind, replay: 'read_only' as const, timeoutMs: 5000,
      validateResult: () => {}, evaluate: async (context: Parameters<TaskHandler['evaluate']>[0]) => {
        const evidence = browserEvidence(context)!
        const dependency = context.dependencies.get('observed:browser')!
        expect(evidence.metadata?.title).toBe('Retained observation')
        expect(dependency).toMatchObject({ id: source.id, auditId: audit.id, targetKey: 'task:observed:browser', workState: 'COMPLETED' })
        received.set(kind, { bytes: Buffer.byteLength(JSON.stringify(dependency)), html: evidence.snapshot.desktopHtml })
        return serializeArtifact(kind, { observed: true })
      } }))
    const worker = await startHttpWorker(new Map(observers.map(handler => [handler.kind, handler])))
    try {
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workState: 'COMPLETED' } }))
        .toBe(3), { timeout: 10_000, interval: 25 })
      expect(received.get('check')?.html).toBeNull()
      expect(received.get('check')!.bytes).toBeLessThan(10_000)
      expect(received.get('search')?.html).toBe(html)
      expect(received.get('search')!.bytes).toBeLessThan(920_000)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: source.id }, select: { workResult: true } }))
        .toEqual({ workResult: artifact })
      console.info('Local dependency projection bytes', { check: received.get('check')!.bytes, search: received.get('search')!.bytes })
    } finally { await worker.close() }
  })

  it.each([1, SITEMAP_STRUCTURE_VERSION] as const)('reads only the necessary sitemap evidence for indexing with structure version %s', async version => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', startedAt: new Date() } })
    auditIds.push(audit.id)
    const input = { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }
    await persistTaskPlan(audit.id, [
      { kind: 'http', key: 'p0:http', scope: 'page:0', input, dependencies: [] },
      { kind: 'search-resources', key: 'resources', scope: 'origin:0', input, dependencies: [] },
      ...(['indexing', 'discovery'] as const).map(module => ({ kind: 'search' as const,
        key: 'p0:search-' + module, scope: 'page:0', input: { ...input, module: 'search-' + module }, dependencies: ['p0:http', 'resources'] })),
    ])
    const sitemapUrl = new URL('/sitemap.xml', audit.url).href
    const robotsUrl = new URL('/robots.txt', audit.url).href
    const markup = '<urlset><url><loc>' + audit.url + '</loc></url><!--' + 'x'.repeat(700_000) + '--></urlset>'
    const resources = serializeArtifact('search-resources', {
      robots: searchDocumentFixture('User-agent: *\nAllow: /\nSitemap: ' + sitemapUrl, { url: robotsUrl, finalUrl: robotsUrl, headers: { 'content-type': 'text/plain' } }),
      sitemaps: [searchDocumentFixture(markup, { url: sitemapUrl, finalUrl: sitemapUrl, headers: { 'content-type': 'application/xml' } })],
      sitemapUrls: version === SITEMAP_STRUCTURE_VERSION ? [audit.url] : [],
      complete: true, declaredSitemaps: [sitemapUrl], sitemapStructureVersion: version,
    })
    const http = serializeArtifact('http', { document: searchDocumentFixture('<html><head><meta name="robots" content="noindex"></head><body>Observed</body></html>'), metadata: null })
    for (const [targetKey, artifact] of [['task:resources', resources], ['task:p0:http', http]] as const) {
      await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, targetKey }, data: {
        workState: 'COMPLETED', status: 'COMPLETED', workResult: artifact as never,
      } })
    }
    await reconcileTasks(audit.id)
    const search = evaluatorHandlers.find(handler => handler.kind === 'search')!
    const received = new Map<string, number>()
    const observer: TaskHandler = { ...search, async evaluate(context) {
      const dependency = context.dependencies.get('resources')!
      received.set(context.input.module!, Buffer.byteLength(JSON.stringify(dependency.workResult)))
      const data = resourceArtifactSchema.parse((dependency.workResult as typeof resources).data)
      expect(data.sitemaps[0]?.body).toBe(context.input.module === 'search-indexing' && version === SITEMAP_STRUCTURE_VERSION ? undefined : markup)
      return search.evaluate(context)
    } }
    const jobs = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id, workKind: 'search' } })
    for (const job of jobs) await executeTask({ auditId: audit.id, taskId: job.id, generation: 1 }, new Map([['search', observer]]))
    const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, source: 'SEARCH' } })
    const observed = (module: string) => searchReceiptSchema.parse(receipts.find(row => row.targetKey === 'module:search-' + module)?.detail).observations
    expect(observed('indexing')).toContainEqual(expect.objectContaining({
      checkId: 'robots-blocks-indexing', disposition: 'failed', reason: 'sitemap_indexing_conflict',
    }))
    expect(observed('discovery')).toContainEqual(expect.objectContaining({ checkId: 'search-sitemap-contents' }))
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, targetKey: 'task:resources' }, select: { workResult: true } }))
      .toEqual({ workResult: resources })
    expect(received.get('search-discovery')).toBeGreaterThan(700_000)
    if (version === SITEMAP_STRUCTURE_VERSION) expect(received.get('search-indexing')).toBeLessThan(3_000)
    else expect(received.get('search-indexing')).toBeGreaterThan(700_000)
    console.info('Search resource transport bytes', { sitemapStructureVersion: version, ...Object.fromEntries(received) })
  })

  it.each(['wrong-type', 'missing-field', 'null-result'] as const)('preserves invalid or unavailable dependency evidence for validation: %s', async shape => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', startedAt: new Date() } })
    auditIds.push(audit.id)
    const input = { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }
    await persistTaskPlan(audit.id, [
      { kind: 'browser', key: 'observed:browser', scope: 'page:0', input, dependencies: [] },
      { kind: 'check', key: 'consumer', scope: 'page:0', input, dependencies: ['observed:browser'] },
    ])
    const snapshot = { desktopUrl: null, mobileUrl: null, desktopBase64: null, mobileBase64: null,
      ...(shape === 'wrong-type' ? { desktopHtml: 42 } : {}), consoleErrors: [],
      captureStatus: { desktop: 'ok', mobile: 'pending' }, captureFailures: [] }
    const artifact = shape === 'null-result' ? null : serializeArtifact('browser', { pageId: 'observed', metadata: null, snapshot })
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, workKind: 'browser' }, data: {
      workState: 'COMPLETED', status: 'COMPLETED', ...(artifact ? { workResult: artifact as never } : {}),
    } })
    await reconcileTasks(audit.id)
    const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'check' } })
    let delivered: TaskContext | undefined
    const observer: TaskHandler = { kind: 'check', replay: 'read_only', timeoutMs: 5000, validateResult: () => {},
      evaluate: async context => { delivered = context; return serializeArtifact('check', { observed: true }) } }
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([['check', observer]]))
    expect(delivered?.dependencies.get('observed:browser')?.workResult).toEqual(artifact)
    if (shape === 'null-result') expect(browserEvidence(delivered!)).toBeNull()
    else expect(() => browserEvidence(delivered!)).toThrow()
  })

  it('settles an unregistered historical check without stranding its task on failure publication', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', startedAt: new Date() } })
    auditIds.push(audit.id)
    await persistTaskPlan(audit.id, [{ kind: 'check', key: 'historical', scope: 'page:' + audit.url,
      input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary', module: 'retired-check' }, dependencies: [] }])
    await reconcileTasks(audit.id)
    const task = (await loadTaskGraph(audit.id))[0]
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map(evaluatorHandlers.map(handler => [handler.kind, handler])))
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
      .toMatchObject({ workState: 'BLOCKED', workErrorCode: 'CHECK_NOT_REGISTERED' })
    const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id } })
    expect(receipts).toHaveLength(1)
    expect(receipts[0]).toMatchObject({ targetKey: 'module:retired-check', status: 'FAILED', detail: { kind: 'unavailable-check', failed: true } })
    expect(projectCheckResults(audit.id, receipts)).toMatchObject([{ status: 'unknown', historical: true }])
  })

  it('keeps a terminal linked-page Search gap beside the completed primary receipt through real queue delivery', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', startedAt: new Date() } })
    auditIds.push(audit.id)
    const linkedUrl = audit.url + 'about', collectedAt = new Date().toISOString()
    await persistTaskPlan(audit.id, [{ kind: 'search', key: 'p1:search-canonical', scope: 'page:' + linkedUrl,
      input: { pageUrl: linkedUrl, position: 1, primary: false, role: 'linked', module: 'search-canonical' }, dependencies: [] }])
    const task = (await loadTaskGraph(audit.id))[0]
    const primaryDetail = searchReceiptSchema.parse({ kind: 'search-checks', version: 1, auditId: audit.id,
      pageUrl: audit.url, collectedAt, complete: true, observations: [{ id: 'primary-crawl', checkId: 'search-crawl-access',
        checkVersion: 2, responsibility: 'crawl', name: 'Crawl rules', disposition: 'passed', reason: 'crawl_allowed',
        expected: 'The public crawl rules allow this page', observed: 'The recorded rules allow the primary page.',
        source: 'robots-txt', collectedAt, pageUrl: audit.url,
        attention: { policy: 'search', version: 1, kind: 'observation', reason: 'crawl_allowed' },
        evidence: [], limitation: 'Controlled primary-page observation for the delivery-isolation fixture.', guidance: '',
      }] })
    expect(searchEvidence([{ targetKey: 'module:search', auditId: audit.id, pageUrl: audit.url, status: 'COMPLETED',
      detail: { ...primaryDetail, observations: [] } }])).toMatchObject({ complete: false, evidenced: false })
    const primary = await prisma.auditVerificationReceipt.create({ data: { auditId: audit.id, targetKey: 'module:search',
      scopeKey: 'page:' + audit.url, pageUrl: audit.url, source: 'SEARCH', status: 'COMPLETED',
      detail: primaryDetail } })
    expect(searchEvidence([primary])).toMatchObject({ complete: true })
    const worker = await startHttpWorker(new Map([['search', { kind: 'search', replay: 'read_only', timeoutMs: 1000,
      validateResult: () => {}, evaluate: async () => { throw new TaskFailure('CONTROLLED_SEARCH_UNAVAILABLE', false) } }]]))
    try {
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'BLOCKED', workErrorCode: 'CONTROLLED_SEARCH_UNAVAILABLE' }), { timeout: 10_000, interval: 25 })
      const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id } })
      expect(receipts).toHaveLength(2)
      expect(receipts).toContainEqual(expect.objectContaining({ taskId: task.id, targetKey: 'module:search-canonical',
        pageUrl: linkedUrl, status: 'FAILED', detail: { kind: 'unavailable-check', version: 1, module: 'search-canonical', failed: true } }))
      expect(searchEvidence(receipts)).toMatchObject({ complete: false, receipts: [primary.detail] })
      expect(projectCheckResults(audit.id, receipts)).toEqual(expect.arrayContaining([
        expect.objectContaining({ pageUrl: audit.url, area: 'search', status: 'passed' }),
        expect.objectContaining({ pageUrl: linkedUrl, area: 'search', status: 'failed' }),
      ]))
      expect(projectCheckResults(audit.id, receipts)).toHaveLength(2)
    } finally { await worker.close() }
  })

  it('publishes a terminal journey gap beside its committed observation through real queue delivery', async () => {
    const { audit, tasks } = await admission(['journeys']), task = tasks[0]
    const spec = { version: 1, engine: 'progressive-v1', targetUrl: audit.url, scope: 'SITE', environment: 'production',
      checks: { 'journey-signup-no-form': 1 }, outcomes: [], verificationTarget: null }
    await prisma.audit.update({ where: { id: audit.id }, data: { executionSpec: spec } })
    const context = (selector: string) => `journey:signup:destination:${capturePageKey(audit.url)}:${'a'.repeat(64)}:${JSON.stringify([{ selector, label: 'Signup' }])}`
    let completedId: string | undefined
    const observer: TaskHandler = { kind: 'journeys', replay: 'read_only', continuation: true, timeoutMs: 1000,
      evaluate: async current => {
        if (current.task.workResult) throw new TaskFailure('CONTROLLED_REMAINING_ROUTE_UNAVAILABLE', false)
        return { ...serializeArtifact('journeys', { route: '#first' }), continuation: true }
      }, validateResult: () => {}, commit: async (current, _artifact, tx) => {
        const saved = await tx.auditVerificationReceipt.create({ data: { auditId: audit.id, taskId: current.task.id,
          targetKey: 'module:journeys', scopeKey: 'page:' + audit.url, pageUrl: audit.url, source: 'DETERMINISTIC', status: 'COMPLETED', detail: {
            kind: 'site-module-check', version: 1, module: 'journeys', pageUrl: audit.url, applicable: true, complete: true, passed: true,
            assertions: [{ key: 'destination-form', name: 'Signup fields', expected: 'Editable fields on the original route',
              observed: 'Controlled first-route field observation', passed: true, complete: true, context: context('#first') }],
            execution: { auditId: audit.id, taskId: current.task.id, checkVersion: 1, source: 'rendered-dom', collectedAt: new Date().toISOString() },
          } } })
        completedId = saved.id
      } }
    const connection = createWorkerRedis(); connections.push(connection)
    const worker = new Worker(dispatch.queues.get('browser')!.name, job => executeTask(job.data, new Map([['journeys', observer]])), { connection })
    workers.push(worker)
    try {
      await worker.waitUntilReady(); await dispatch.queues.get('browser')!.resume()
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'BLOCKED', workGeneration: 2, workErrorCode: 'CONTROLLED_REMAINING_ROUTE_UNAVAILABLE' }), { timeout: 10_000, interval: 25 })
      const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, targetKey: 'module:journeys' } })
      expect(receipts).toHaveLength(2)
      expect(receipts.find(row => row.id === completedId)).toMatchObject({ status: 'COMPLETED', detail: { assertions: [{ passed: true }] } })
      expect(receipts.find(row => row.id !== completedId)).toMatchObject({ status: 'FAILED', scopeKey: expect.stringContaining(':unfinished:' + task.id),
        detail: { failed: true, assertions: [] } })
      const visible = projectCheckResults(audit.id, receipts)
      expect(visible.map(row => row.status)).toEqual(expect.arrayContaining(['passed', 'failed']))
      const recovered = (selector: string) => hasRecordedRecoveryEvidence({ auditId: audit.id, executionSpec: spec, executions: receipts,
        flag: { checkId: 'journey-signup-no-form', pageUrl: audit.url, verificationRule: JOURNEY_VERIFICATION_RULE,
          evidenceTargets: [{ context: context(selector) }] } })
      expect(recovered('#first')).toBe(true)
      expect(recovered('#remaining')).toBe(false)
      await reconcileTasks(audit.id)
      await executeTask({ auditId: audit.id, taskId: task.id, generation: 2 }, new Map([['journeys', observer]]))
      expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: 'module:journeys' } })).toBe(2)
    } finally { await dispatch.queues.get('browser')!.pause(); await worker.close() }
  })

  it('commits cohort evidence and progress atomically and retains an earlier failure after the final healthy batch', async () => {
    const { audit, tasks } = await admission(['slow-replay']), task = tasks[0]
    let failCommit = true, evaluations = 0
    const flag = { checkId: 'title-missing', source: 'DETERMINISTIC' as const, rubric: 'REACH', severity: 'IMPORTANT',
      problem: 'Controlled original failure', evidence: 'A controlled observation in the first batch failed.',
      fix: 'Restore the original condition.', confidence: 1, pageUrl: audit.url }
    const selected = new Map<string, TaskHandler>([['slow-replay', {
      kind: 'slow-replay', replay: 'read_only', continuation: true, timeoutMs: 5000, validateResult: () => {},
      async evaluate(context) {
        evaluations++
        const batch = await nextObservationBatch(context, 'slow-replay', z.object({ selector: z.string(), label: z.string() }),
          async () => [{ selector: '#first', label: 'First' }, { selector: '#second', label: 'Second' }], 1)
        return observationArtifact('slow-replay', { flags: batch.start === 0 ? [flag] : [] }, batch.progress)
      },
      async commit(context, artifact, tx) {
        const start = observationBatchStart(context, artifact, 1)!
        const committed = await commitObservation(context, artifact, tx, 'batch:' + start)
        await commitFindings(context, committed, tx)
        if (failCommit) throw new TaskFailure('CONTROLLED_COMMIT_INTERRUPTED', true)
        return committed
      },
    }]])
    await executeTask({ taskId: task.id, auditId: audit.id, generation: 1 }, selected)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
      .toMatchObject({ workState: 'RETRY_WAIT', workResult: null })
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: OBSERVATION_TARGET } })).toBe(0)
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: OBSERVATION_COHORT_TARGET } })).toBe(0)
    expect(await prisma.flag.count({ where: { auditId: audit.id } })).toBe(0)
    failCommit = false
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workState: 'READY', workRetryAt: new Date(0) } })
    await executeTask({ taskId: task.id, auditId: audit.id, generation: 2 }, selected)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'READY' })
    const committed = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, targetKey: OBSERVATION_TARGET } })
    expect(committed).toHaveLength(1)
    const checkpoint = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
    const load = vi.fn(async () => [])
    await expect(nextObservationBatch({ audit: { ...audit, id: 'another-audit' }, task: checkpoint,
      input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, deadline: Date.now() + 1000, dependencies: new Map() },
    'slow-replay', z.object({ selector: z.string(), label: z.string() }), load, 1)).rejects.toThrow('OBSERVATION_COHORT_UNAVAILABLE')
    expect(load).not.toHaveBeenCalled()
    await executeTask({ taskId: task.id, auditId: audit.id, generation: 2 }, selected)
    expect(evaluations).toBe(2)
    await executeTask({ taskId: task.id, auditId: audit.id, generation: 3 }, selected)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'COMPLETED' })
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: OBSERVATION_TARGET } })).toBe(2)
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: OBSERVATION_COHORT_TARGET } })).toBe(1)
    const completed = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
    expect((completed.workResult as { data: { observationProgress: object } }).data.observationProgress)
      .toEqual(expect.objectContaining({ cohortId: expect.any(String), total: 2, completed: 2 }))
    expect(JSON.stringify(completed.workResult)).not.toContain('"members"')
    expect(await prisma.auditVerificationReceipt.findUniqueOrThrow({ where: { id: committed[0].id } })).toEqual(committed[0])
    expect(await recordedTaskFindings(audit.id, prisma)).toEqual([expect.objectContaining({ checkId: flag.checkId })])
    expect((await recordedPageEvidence(audit.id))[0].flags).toEqual([expect.objectContaining({ checkId: flag.checkId })])
  })

  it('retains independent primary, pricing and form discovery findings after every retained-control tail returns no findings', async () => {
    const { audit, tasks } = await admission(['flow', 'flow', 'flow'])
    const cases = [
      { module: undefined, checkId: 'flow-cta-404', prefix: 'flow:control:' },
      { module: 'pricing-navigation', checkId: 'flow-pricing-nav-broken', prefix: 'flow:pricing:v1:' },
      { module: 'form-validation', checkId: 'flow-form-no-validation', prefix: 'form:' },
    ]
    await prisma.audit.update({ where: { id: audit.id }, data: { executionSpec: { version: 1, engine: 'progressive-v1',
      scope: 'SITE', environment: 'production', targetUrl: audit.url, outcomes: [], verificationTarget: null,
      checks: Object.fromEntries(cases.map(item => [item.checkId, 1])) } } })
    for (const [index, task] of tasks.entries()) await prisma.auditExecutionTask.update({ where: { id: task.id },
      data: { workInput: { pageUrl: audit.url, position: 0, primary: true, role: 'primary',
        ...(cases[index].module ? { module: cases[index].module } : {}), verificationContexts: [cases[index].prefix + String(index).repeat(64)] } } })
    const flow = actionHandlers.find(handler => handler.kind === 'flow')!
    const observer: TaskHandler = { ...flow, async evaluate(context) {
      const original = cases.find(item => item.module === context.input.module)!, progress = nextControlProgress(context)!
      return { ...serializeArtifact('flow', { controlProgress: progress, flags: progress.context === null ? [{
        checkId: original.checkId, pageUrl: audit.url, source: 'DETERMINISTIC', rubric: 'EXPERIENCE', severity: 'IMPORTANT',
        problem: 'Independent discovery failure', evidence: 'Controlled ' + (original.module ?? 'primary') + ' observation',
        fix: 'Restore the observed behavior.', confidence: 1,
      }] : [], result: { status: 'success', steps: [], finalUrl: audit.url, ctaText: null, ctaHref: null } }),
      ...(progress.completed < progress.total ? { continuation: true as const } : {}) }
    } }
    const selected = new Map([['flow', observer]])
    await Promise.all(tasks.map(task => executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, selected)))
    const discovery = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, targetKey: OBSERVATION_TARGET }, orderBy: { id: 'asc' } })
    expect(discovery).toHaveLength(3)
    expect(new Set(discovery.map(receipt => receipt.taskId))).toEqual(new Set(tasks.map(task => task.id)))
    await Promise.all(tasks.map(task => executeTask({ auditId: audit.id, taskId: task.id, generation: 2 }, selected)))
    expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workState: 'COMPLETED' } })).toBe(3)
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: OBSERVATION_TARGET } })).toBe(6)
    expect(await prisma.auditVerificationReceipt.findMany({ where: { id: { in: discovery.map(receipt => receipt.id) } }, orderBy: { id: 'asc' } })).toEqual(discovery)
    expect((await recordedTaskFindings(audit.id, prisma)).map(flag => flag.checkId).sort()).toEqual(cases.map(item => item.checkId).sort())
    expect((await recordedPageEvidence(audit.id))[0].flags.map(flag => flag.checkId).sort()).toEqual(cases.map(item => item.checkId).sort())
  })

  it.each(['Current action', null])('preserves the primary action summary across retained controls when discovery sees %s', async current => {
    const { audit, tasks: [task] } = await admission(['flow'])
    const contexts = ['a', 'b', 'c'].map(value => 'flow:control:' + value.repeat(64))
    await prisma.audit.update({ where: { id: audit.id }, data: { executionSpec: { version: 1, engine: 'progressive-v1',
      scope: 'SITE', environment: 'production', targetUrl: audit.url, outcomes: [], verificationTarget: null, checks: {} } } })
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workInput: {
      pageUrl: audit.url, position: 0, primary: true, role: 'primary', verificationContexts: contexts,
    } } })
    const flow = actionHandlers.find(handler => handler.kind === 'flow')!
    const observed = [current, null, 'First observed retained action', 'Later retained action']
    const selected = new Map([['flow', { ...flow, async evaluate(context) {
      const progress = nextControlProgress(context)!, ctaText = observed[progress.completed - 1]
      return { ...serializeArtifact('flow', { flags: [], controlProgress: progress, result: {
        status: ctaText ? 'success' : 'skipped', steps: [], finalUrl: audit.url, ctaText, ctaHref: null,
      } }), ...(progress.completed < progress.total ? { continuation: true as const } : {}) }
    } } satisfies TaskHandler]])
    for (const index of observed.keys()) {
      await executeTask({ auditId: audit.id, taskId: task.id, generation: index + 1 }, selected)
      const expected = index < 2 ? current : current ?? observed[2]
      expect((await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).flowData).toMatchObject({ ctaText: expected })
      expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: OBSERVATION_TARGET } })).toBe(index + 1)
    }
  })

  it.each([true, false])('preserves a historical observation key without assigning it to another task (owner recorded: %s)', async owned => {
    const { audit, tasks } = await admission(['flow', 'flow']), [first, peer] = tasks
    const artifact = serializeArtifact('flow', { flags: [] })
    const scopeKey = 'flow:' + capturePageKey(audit.url) + ':discovery'
    const historical = await prisma.auditVerificationReceipt.create({ data: { auditId: audit.id,
      taskId: owned ? first.id : null, targetKey: OBSERVATION_TARGET, scopeKey, source: 'EXECUTION',
      status: 'COMPLETED', pageUrl: audit.url, detail: artifact } })
    for (const task of [first, peer, first, peer]) await prisma.$transaction(tx => commitObservation({
      audit, task, input: { pageUrl: audit.url, primary: true, position: 0, role: 'primary' }, dependencies: new Map(), deadline: Date.now() + 1000,
    } as never, artifact, tx, 'discovery'))
    expect(await prisma.auditVerificationReceipt.findUniqueOrThrow({ where: { id: historical.id } })).toEqual(historical)
    const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, targetKey: OBSERVATION_TARGET } })
    expect(receipts).toHaveLength(owned ? 2 : 3)
    expect(receipts.filter(receipt => receipt.taskId === first.id)).toHaveLength(1)
    expect(receipts.filter(receipt => receipt.taskId === peer.id)).toHaveLength(1)
    expect(receipts.find(receipt => receipt.taskId === peer.id)!.id).not.toBe(historical.id)
    if (owned) expect(receipts.find(receipt => receipt.taskId === first.id)!.id).toBe(historical.id)
  })

  it('reads only the next bounded observation slice from a large frozen cohort', async () => {
    const { audit, tasks } = await admission(['slow-replay']), task = tasks[0]
    const members = Array.from({ length: 5000 }, (_, i) => ({ selector: '#control-' + i + 'x'.repeat(900), label: 'Get started ' + i }))
    const cohort = await prisma.auditVerificationReceipt.create({ data: { auditId: audit.id, taskId: task.id,
      targetKey: OBSERVATION_COHORT_TARGET, scopeKey: task.id, source: 'EXECUTION', status: 'COMPLETED', pageUrl: audit.url,
      detail: { version: 1, kind: 'observation-cohort', workKind: 'slow-replay', pageUrl: audit.url, batchSize: 20, members } } })
    const checkpoint = observationArtifact('slow-replay', {}, { version: 1, cohortId: cohort.id, batchSize: 20, total: members.length, completed: 20 })
    const load = vi.fn(async () => []), query = vi.spyOn(prisma, '$queryRaw')
    try {
      const next = await nextObservationBatch({ audit, task: { ...task, workResult: checkpoint as never },
        input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, deadline: Date.now() + 1000, dependencies: new Map() },
      'slow-replay', z.object({ selector: z.string(), label: z.string() }), load, 20)
      expect(next.members).toEqual(members.slice(20, 40))
      expect(load).not.toHaveBeenCalled()
      const rows = await query.mock.results[0].value as unknown[]
      expect(rows).toHaveLength(1)
      expect(Buffer.byteLength(JSON.stringify(rows))).toBeLessThan(Buffer.byteLength(JSON.stringify(members)) / 100)
    } finally { query.mockRestore() }
  })

  it('preserves the next delivery when a worker fails after committing a continuation', async () => {
    const { tasks } = await admission(['http']), task = tasks[0]
    const selected = new Map<string, TaskHandler>([['http', {
      kind: 'http', replay: 'read_only', continuation: true, timeoutMs: 1000,
      evaluate: async () => ({ ...serializeArtifact('http', { controlledObservation: 1 }), continuation: true }), validateResult: () => {},
    }]])
    const connection = createWorkerRedis(); connections.push(connection)
    let beforeFailure: Awaited<ReturnType<typeof prisma.auditExecutionTask.findUniqueOrThrow>> | undefined
    let recovered: boolean | undefined, recoveryError: unknown
    const queue = dispatch.queues.get('http')!
    const worker = new Worker(queue.name, async job => {
      await executeTask(job.data, selected)
      // The real ledger and producer already queued the next generation.
      // Stop this consumer before reproducing an interrupted acknowledgement.
      await worker.pause(true)
      beforeFailure = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
      throw new Error('Controlled interruption after committed continuation')
    }, { connection, concurrency: 1 })
    workers.push(worker)
    worker.on('failed', async job => {
      try { recovered = await recoverInterruptedTaskDelivery(job) }
      catch (error) { recoveryError = error }
    })
    try {
      await worker.waitUntilReady()
      await dispatchTask(task.id)
      await vi.waitFor(() => expect(recovered !== undefined || recoveryError !== undefined).toBe(true), { timeout: 10_000 })
      expect(recoveryError).toBeUndefined()
      expect(beforeFailure).toMatchObject({ workState: 'READY', workGeneration: 1, workDispatchState: 'SENT' })
      expect(recovered).toBe(false)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toEqual(beforeFailure)
      expect(await queue.getJob(task.id + '-g2')).toBeTruthy()
    } finally {
      await worker.close()
      await (await queue.getJob(task.id + '-g2'))?.remove()
    }
  })

  it('expedites only the matching unclaimed delivery after an interruption', async () => {
    const { audit, tasks } = await admission(['http']), task = tasks[0]
    await dispatchTask(task.id)
    try {
      const before = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
      const data = { auditId: audit.id, taskId: task.id, generation: 1 }
      for (const job of [undefined, { id: task.id + '-g1', data: null }, { id: task.id + '-g1', data: { taskId: task.id } },
        { id: task.id + '-g1', data: { ...data, auditId: 'another-audit' } },
        { id: task.id + '-g1', data: { ...data, generation: 2 } }, { id: 'another-delivery', data }]) {
        expect(await recoverInterruptedTaskDelivery(job)).toBe(false)
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toEqual(before)
      }
      expect(await recoverInterruptedTaskDelivery({ id: task.id + '-g1', data })).toBe(true)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'READY', workGeneration: 0, workDispatchState: 'PENDING', workAttempts: 0, workResult: null })
      expect(await recoverInterruptedTaskDelivery({ id: task.id + '-g1', data })).toBe(false)
      await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workDispatchState: 'SENT' } })
      for (const status of ['COMPLETED', 'FAILED'] as const) {
        await prisma.audit.update({ where: { id: audit.id }, data: { status } })
        const terminal = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
        expect(await recoverInterruptedTaskDelivery({ id: task.id + '-g1', data })).toBe(false)
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toEqual(terminal)
      }
      const completion = await admission(['prescription']), enrichment = completion.tasks[0]
      await prisma.audit.update({ where: { id: completion.audit.id }, data: { status: 'COMPLETED' } })
      await prisma.auditExecutionTask.update({ where: { id: enrichment.id }, data: { workDispatchState: 'SENT' } })
      expect(await recoverInterruptedTaskDelivery({ id: enrichment.id + '-g1', data: {
        auditId: completion.audit.id, taskId: enrichment.id, generation: 1,
      } })).toBe(true)
    } finally { await (await dispatch.queues.get('http')!.getJob(task.id + '-g1'))?.remove() }
  })

  it('retains a lost Redis acknowledgement inside the delivery window and recovers it once', async () => {
    const window = taskDeliveryWindow('http')
    const { audit, tasks } = await admission(Array<TaskKind>(window + 1).fill('http'))
    const queue = dispatch.queues.get('http')!, add = queue.add.bind(queue)
    const lost = vi.spyOn(queue, 'add').mockImplementation(async (...args) => {
      const id = args[2]!.jobId!.replace(/-g1$/, '')
      expect(await prisma.auditVerifierExecution.findUniqueOrThrow({ where: { id } }))
        .toMatchObject({ workDispatchState: 'FAILED', workDispatchLeaseUntil: expect.any(Date) })
      const job = await add(...args)
      if (args[2]?.jobId === tasks[0].id + '-g1') throw new Error('Controlled lost Redis acknowledgement')
      return job
    })
    try {
      expect(await dispatchTask(tasks[0].id)).toBe(false)
      await Promise.all(tasks.slice(1).map(task => dispatchTask(task.id)))
    } finally { lost.mockRestore() }
    const reserved = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id,
      workDispatchState: { in: ['SENT', 'FAILED'] } } })
    expect(reserved).toHaveLength(window)
    expect(await queue.getJob(tasks[0].id + '-g1')).not.toBeNull()
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
      .toMatchObject({ workDispatchState: 'FAILED', workGeneration: 0, workAttempts: 0 })
    const waiting = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workDispatchState: 'PENDING' } })
    expect(waiting).toMatchObject({ workState: 'READY', workAttempts: 0, workErrorCode: null, workDispatchLeaseUntil: null })
    await prisma.auditExecutionTask.update({ where: { id: tasks[0].id }, data: { workRetryAt: new Date(0) } })
    expect(await dispatchTask(tasks[0].id)).toBe(true)
    const counts = await queue.getJobCounts('waiting', 'prioritized')
    expect(counts.waiting + counts.prioritized).toBe(window)
    const worker = await startHttpWorker()
    try {
      for (const task of reserved) await completed(task.id)
      // Completion frees capacity and drains waiting work through the ordinary
      // engine handoff, without another timer or a manually admitted retry.
      await completed(waiting.id)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
        .toMatchObject({ workState: 'COMPLETED', workGeneration: 1, workAttempts: 1 })
    } finally { await worker.close() }
  })

  async function completed(id: string) {
    await vi.waitFor(async () => {
      expect(await prisma.auditVerifierExecution.findUniqueOrThrow({ where: { id } })).toMatchObject({
        workState: 'COMPLETED', workAttempts: 1, workGeneration: 1,
      })
    }, { timeout: 10_000, interval: 25 })
  }

  it('stores a completed observation once and preserves an earlier partial observation', async () => {
    const { audit, tasks: [task] } = await admission(['check'])
    const partial = serializeArtifact('check', { observed: 'partial' })
    const result = serializeArtifact('check', { observed: 'complete' })
    const handler: TaskHandler = { kind: 'check', replay: 'read_only', timeoutMs: 1000, validateResult: () => {},
      async evaluate(context) {
        if (context.task.workAttempts === 1) throw new TaskFailure('MEASUREMENT_INCOMPLETE', true, 25_000, false, partial)
        return result
      } }
    const registry = new Map([['check', handler]])
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, registry)
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
    await reconcileTasks(audit.id)
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 2 }, registry)

    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
      .toMatchObject({ workState: 'COMPLETED', workGeneration: 2, workResult: result })
    const events = await prisma.auditPipelineEvent.findMany({ where: { auditId: audit.id, event: 'task_observation_committed' },
      orderBy: { sequence: 'asc' } })
    expect(events).toMatchObject([
      { status: 'partial', detail: { generation: 1, observations: partial.data } },
      { status: 'completed', detail: { generation: 2, evidenceReference: task.id } },
    ])
    expect(events[1].detail).not.toHaveProperty('observations')
  })

  it('settles ready AI and HTTP work while independent PageSpeed and Google requests are still active', async () => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const calls: string[] = []
    const selected = new Map<string, TaskHandler>(['pagespeed', 'google', 'judge', 'http'].map(value => {
      const kind = value as TaskKind
      return [kind, { kind, replay: 'read_only', timeoutMs: 15_000, validateResult: () => {},
        async evaluate() { calls.push(kind); if (kind === 'pagespeed' || kind === 'google') await held
          return serializeArtifact(kind, { controlledExecution: true }) } }]
    }))
    const localWorkers: Worker[] = []
    try {
      const { audit, tasks } = await admission(['pagespeed', 'google', 'judge', 'http'])
      for (const resource of ['pagespeed', 'google', 'provider', 'http']) {
        const connection = createWorkerRedis(); connections.push(connection)
        const worker = new Worker(dispatch.queues.get(resource)!.name, job => executeTask(job.data, selected), { connection })
        workers.push(worker); localWorkers.push(worker); await worker.waitUntilReady()
      }
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => {
        for (const kind of ['pagespeed', 'google']) expect(await prisma.auditExecutionTask.findUniqueOrThrow({
          where: { id: tasks.find(task => task.workKind === kind)!.id } })).toMatchObject({ workState: 'RUNNING', workAttempts: 1 })
        for (const kind of ['judge', 'http']) expect(await prisma.auditExecutionTask.findUniqueOrThrow({
          where: { id: tasks.find(task => task.workKind === kind)!.id } })).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
      }, { timeout: 10_000, interval: 25 })
      expect(calls.sort()).toEqual(['google', 'http', 'judge', 'pagespeed'])
      release()
      for (const task of tasks) await completed(task.id)
    } finally { release(); await Promise.all(localWorkers.map(worker => worker.close())) }
  })

  it('executes one task generation once when historical provider and canonical PageSpeed deliveries race', async () => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    let evaluations = 0
    const selected = new Map<string, TaskHandler>([['pagespeed', { kind: 'pagespeed', replay: 'read_only', timeoutMs: 15_000,
      validateResult: () => {}, async evaluate() { evaluations++; await held; return serializeArtifact('pagespeed', { controlledExecution: true }) } }]])
    const localWorkers: Worker[] = []
    try {
      const { audit, tasks } = await admission(['pagespeed']), task = tasks[0]
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      const jobId = task.id + '-g1'
      const historical = await dispatch.queues.get('provider')!.add('historical-delivery', { auditId: audit.id, taskId: task.id, generation: 1 }, { jobId })
      const canonical = (await dispatch.queues.get('pagespeed')!.getJob(jobId))!
      for (const resource of ['provider', 'pagespeed']) {
        const connection = createWorkerRedis(); connections.push(connection)
        const worker = new Worker(dispatch.queues.get(resource)!.name, job => executeTask(job.data, selected), { connection })
        workers.push(worker); localWorkers.push(worker); await worker.waitUntilReady()
      }
      await vi.waitFor(async () => {
        expect(evaluations).toBe(1)
        const states = await Promise.all([historical.getState(), canonical.getState()])
        expect(states.sort()).toEqual(['active', 'completed'])
      }, { timeout: 10_000, interval: 25 })
      release(); await completed(task.id)
      await vi.waitFor(async () => expect(await Promise.all([historical.getState(), canonical.getState()])).toEqual(['completed', 'completed']))
      expect(evaluations).toBe(1)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
        createdAt: task.createdAt, workAttempts: 1, workGeneration: 1, workState: 'COMPLETED' })
    } finally { release(); await Promise.all(localWorkers.map(worker => worker.close())) }
  })

  it('commits a real delayed PageSpeed response after renewing the initial ownership lease', async () => {
    const { audit, tasks } = await admission(['pagespeed']), task = tasks[0]
    const observed = { lighthouseResult: { requestedUrl: audit.url, finalUrl: audit.url, lighthouseVersion: '13.5.0',
      configSettings: { formFactor: 'desktop' }, categories: { performance: { score: 0.85 } },
      audits: { 'largest-contentful-paint': { numericValue: 2500 }, 'cumulative-layout-shift': { numericValue: 0.01 } } } }
    let requests = 0
    const server = createServer((_request, response) => {
      requests++
      const timer = setTimeout(() => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(observed))
      }, 95_000)
      response.on('close', () => clearTimeout(timer))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Controlled provider failed to bind')
    const realFetch = globalThis.fetch
    const transport = vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      if (new URL(String(url)).origin !== 'https://www.googleapis.com') throw new Error('Unexpected provider transport')
      return realFetch('http://127.0.0.1:' + address.port, options)
    })
    const selected = new Map([['pagespeed', collectionHandlers.find(handler => handler.kind === 'pagespeed')!]])
    let execution: Promise<unknown> | undefined
    try {
      const startedAt = Date.now()
      execution = executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, selected)
      await vi.waitFor(async () => {
        const running = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
        expect(running.workState).toBe('RUNNING')
        expect(running.workLeaseUntil!.getTime()).toBeGreaterThan(startedAt + 110_000)
      }, { timeout: 45_000, interval: 1000 })
      await execution
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(95_000)
      expect(requests).toBe(1)
      const settled = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
      expect(settled).toMatchObject({ createdAt: task.createdAt, workAttempts: 1, workGeneration: 1, workState: 'COMPLETED',
        workResult: { data: { desktop: { score: 85, lcp: 2500, cls: 0.01 } } } })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({
        performanceData: { desktop: { score: 85, lcp: 2500, cls: 0.01 } } })
      expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, event: 'task_observation_committed' } })).toBe(1)
    } finally {
      transport.mockRestore()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      await execution
    }
  }, 160_000)

  it('dispatches and executes untried linked PageSpeed work before an earlier primary retry', async () => {
    const { audit, tasks } = await admission(['pagespeed'])
    const primary = tasks[0]
    const sequence: string[] = []
    const selected = new Map<string, TaskHandler>([['pagespeed', { kind: 'pagespeed', replay: 'read_only', timeoutMs: 1000,
      validateResult: () => {}, async evaluate(context) {
        sequence.push(context.task.id)
        if (context.task.id === primary.id && context.task.workAttempts === 1) throw new TaskFailure('PROVIDER_UNAVAILABLE', true)
        return serializeArtifact('pagespeed', { controlledExecution: true })
      } }]])
    await executeTask({ auditId: audit.id, taskId: primary.id, generation: 1 }, selected)
    const retry = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: primary.id } })
    expect(retry).toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 1 })
    await new Promise(resolve => setTimeout(resolve, Math.max(0, retry.workRetryAt!.getTime() - Date.now()) + 10))
    await persistTaskPlan(audit.id, [
      { kind: 'pagespeed', key: 'p0:pagespeed', scope: 'page:0', input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [] },
      { kind: 'http', key: 'independent', scope: 'independent', input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [] },
      { kind: 'pagespeed', key: 'linked', scope: 'linked', input: { pageUrl: 'https://example.com/linked', position: 1, primary: false, role: 'linked' }, dependencies: [] },
    ])
    const graph = await loadTaskGraph(audit.id)
    const independent = graph.find(task => task.workKind === 'http')!, linked = graph.find(task => task.targetKey === 'task:linked')!
    const ready = await reconcileTasks(audit.id)
    expect(ready).toEqual([linked.id, independent.id, primary.id])
    const queue = dispatch.queues.get('pagespeed')!
    await queue.pause()
    let worker: Worker | undefined
    try {
      // Queue publication order must not defeat the persisted attempt priority.
      await dispatchTask(primary.id)
      await dispatchTask(linked.id)
      const first = await queue.getJob(primary.id + '-g2'), fresh = await queue.getJob(linked.id + '-g1')
      expect(fresh!.opts.priority!).toBeLessThan(first!.opts.priority!)
      const retryPriority = first!.priority
      await first!.remove()
      const retained = await queue.add(first!.name, first!.data, { ...first!.opts,
        timestamp: Date.now() - 3 * DELIVERY_RECHECK_MS, priority: retryPriority })
      const recheck = async () => {
        await prisma.auditExecutionTask.update({ where: { id: primary.id }, data: { workRetryAt: new Date(0) } })
        expect(await dispatchTask(primary.id)).toBe(true)
        expect((await queue.getJob(retained.id!))!.priority).toBe(retryPriority)
      }
      // Recovery must preserve the attempt class even when a delivery has aged.
      await recheck()
      // An earlier worker may already have promoted this saved retry to priority one.
      await retained.changePriority({ priority: 1 })
      await recheck()
      const connection = createWorkerRedis(); connections.push(connection)
      worker = new Worker(queue.name, job => executeTask(job.data, selected), { connection })
      workers.push(worker); await worker.waitUntilReady(); await queue.resume()
      await vi.waitFor(async () => {
        for (const id of [primary.id, linked.id]) expect(await prisma.auditVerifierExecution.findUniqueOrThrow({ where: { id } }))
          .toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 10_000, interval: 25 })
      expect(sequence).toEqual([primary.id, linked.id, primary.id])
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: primary.id } })).toMatchObject({ workAttempts: 2, workGeneration: 2 })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: linked.id } })).toMatchObject({ workAttempts: 1, workGeneration: 1 })
    } finally { await queue.resume(); await worker?.close() }
  }, 25_000)

  it.each(['repaired', 'exhausted'] as const)('retains independent observations across failed retries without resetting custody: %s', async ending => {
    const { audit, tasks } = await admission(['http']), task = tasks[0]
    await persistTaskPlan(audit.id, [{ kind: 'http', key: task.targetKey.slice(5), scope: task.scopeKey,
      input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [] }, { kind: 'finalize', key: 'finalize', scope: 'site',
      input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [task.targetKey.slice(5)] }])
    const original = serializeArtifact('http', { field: 900, lab: null })
    const handler: TaskHandler = { kind: 'http', replay: 'read_only', timeoutMs: 1000,
      async evaluate(context) {
        if (context.task.workAttempts === 1) throw new TaskFailure('MEASUREMENT_INCOMPLETE', true, 25_000, false, original)
        if (context.task.workAttempts === 2) throw new TaskFailure('PROVIDER_UNAVAILABLE', true)
        return serializeArtifact('http', { field: 100, lab: 95 })
      }, validateResult: () => {},
      async commit(context, artifact, tx) {
        await tx.auditVerificationReceipt.create({ data: { auditId: audit.id, taskId: context.task.id,
          targetKey: 'fixture:independent-observation', scopeKey: String(context.task.workAttempts), source: 'DETERMINISTIC',
          status: 'COMPLETED', detail: artifact as never } })
      } }
    const registry = new Map([['http', handler]])
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, registry)
    const first = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
    expect(first).toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 1, workResult: original, workErrorCode: 'MEASUREMENT_INCOMPLETE' })
    expect(first.workRetryAt!.getTime() - Date.now()).toBeGreaterThan(20_000)
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'finalize' } })).toMatchObject({ workState: 'WAITING' })
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, registry)
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
    await reconcileTasks(audit.id)
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 2 }, registry)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      workState: 'RETRY_WAIT', workAttempts: 2, workRecoveryUntil: first.workRecoveryUntil, workResult: original })
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: 'fixture:independent-observation' } })).toBe(1)
    if (ending === 'exhausted') {
      await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRecoveryUntil: new Date(0) } })
      await reconcileTasks(audit.id)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'EXHAUSTED', workAttempts: 2, workResult: original })
    } else {
      await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
      await reconcileTasks(audit.id)
      await executeTask({ auditId: audit.id, taskId: task.id, generation: 3 }, registry)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'COMPLETED', workAttempts: 3, workResult: { data: { field: 100, lab: 95 } } })
    }
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'finalize' } })).toMatchObject({ workState: 'READY' })
    const events = await prisma.auditPipelineEvent.findMany({ where: { auditId: audit.id, event: 'task_observation_committed' }, orderBy: { sequence: 'asc' } })
    expect(events.map(event => event.status)).toEqual(ending === 'exhausted' ? ['partial'] : ['partial', 'completed'])
  })

  it.each(['judge', 'prescription'] as const)('settles a funded limit once in the real %s queue without losing independent evidence', async kind => {
    const { audit, tasks } = await admission(['http', kind])
    const independent = tasks.find(task => task.workKind === 'http')!
    await executeTask({ auditId: audit.id, taskId: independent.id, generation: 1 }, handlers)
    const observed = (await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: independent.id } })).workResult
    expect(observed).toMatchObject({ kind: 'http', data: { observed: true } })
    if (kind === 'prescription') await prisma.audit.update({ where: { id: audit.id }, data: {
      status: 'COMPLETED', completedAt: new Date(), triageAt: new Date(), includeAi: true,
    } })
    const task = tasks.find(task => task.workKind === kind)!
    const attempts = vi.fn(async () => {
      throw new JudgeProviderError(Object.assign(new Error('Provider credit exhausted'), {
        status: 429, code: 'credit_balance_exhausted',
      }), false)
    })
    const observer: TaskHandler = { kind, replay: 'read_only', timeoutMs: 1000,
      evaluate: attempts, validateResult: () => {} }
    const connection = createWorkerRedis()
    connections.push(connection)
    const worker = new Worker(dispatch.queues.get('provider')!.name,
      job => executeTask(job.data, new Map([[kind, observer]])), { connection })
    workers.push(worker)
    try {
      await worker.waitUntilReady()
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
          .toMatchObject({ workState: 'BLOCKED', workAttempts: 1, workErrorCode: 'AI_PROVIDER_QUOTA_EXHAUSTED' })
      }, { timeout: 10_000, interval: 25 })
      await recoverProgressiveTasks()
      await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([[kind, observer]]))
      expect(attempts).toHaveBeenCalledTimes(1)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: independent.id } }))
        .toMatchObject({ workState: 'COMPLETED', workAttempts: 1, workResult: observed })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'BLOCKED', workAttempts: 1, workResult: null })
      if (kind === 'prescription') expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } }))
        .toMatchObject({ status: 'COMPLETED', aiReviewAt: null, failureCode: 'AI_REVIEW_FAILED',
          failureMetadata: { phase: 'prescription', reason: 'AI_PROVIDER_QUOTA_EXHAUSTED' } })
    } finally { await worker.close() }
  })

  it('retains only bounded diagnostics for the exact exhausted validation attempt', async () => {
    const { audit, tasks: [task] } = await admission(['http'])
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workAttempts: TASK_CRASH_LIMIT - 1 } })
    const diagnostic = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const evidence = 'private content from a provider or a website'
    const observer: TaskHandler = { ...handlers.get('http')!,
      validateResult: () => z.object({ [evidence]: z.string(evidence) }).parse({ [evidence]: 1 }) }
    try {
      await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([['http', observer]]))
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'EXHAUSTED', workErrorCode: 'TASK_INTERRUPTED', workResult: null })
      expect(diagnostic).toHaveBeenCalledWith('Execution task exhausted after unclassified interruption', {
        auditId: audit.id, taskId: task.id, kind: 'http', phase: 'validation', attempts: TASK_CRASH_LIMIT,
        cause: 'schema_validation', issues: ['invalid_type'],
      })
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(evidence)
      await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([['http', observer]]))
      expect(await prisma.auditPipelineEvent.findMany({ where: { auditId: audit.id, event: 'task_interruption_exhausted' },
        select: { executionId: true, attempt: true, detail: true } })).toEqual([{
        executionId: task.id, attempt: TASK_CRASH_LIMIT,
        detail: { version: 1, generation: 1, kind: 'http', phase: 'validation', cause: 'schema_validation', issues: ['invalid_type'] },
      }])
    } finally { diagnostic.mockRestore() }
  })

  it.each(['protected', 'idempotent', 'kind', 'continuation', 'invalid'] as const)('refuses invalid failed-task observations before publishing: %s', async mode => {
    const { audit, tasks } = await admission(['http']), task = tasks[0], commit = vi.fn()
    const observation = { ...serializeArtifact(mode === 'kind' ? 'browser' : 'http', { field: 900 }),
      ...(mode === 'continuation' ? { continuation: true as const } : {}) }
    const handler: TaskHandler = { kind: 'http', replay: mode === 'protected' || mode === 'idempotent' ? mode : 'read_only',
      timeoutMs: 1000, reconcile: async () => true, commit,
      evaluate: async () => { throw new TaskFailure('MEASUREMENT_INCOMPLETE', true, undefined, false, observation) },
      validateResult: () => { if (mode === 'invalid') throw new Error('Invalid provider data') } }
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([['http', handler]]))
    expect(commit).not.toHaveBeenCalled()
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
      .toMatchObject({ workState: 'BLOCKED', workErrorCode: 'OBSERVATION_CHECKPOINT_INVALID', workResult: null })
    expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, event: 'task_observation_committed' } })).toBe(0)
  })

  it('rolls back failed-task observations and projections together when persistence fails', async () => {
    const { audit, tasks } = await admission(['http']), task = tasks[0]
    const handler: TaskHandler = { kind: 'http', replay: 'read_only', timeoutMs: 1000,
      evaluate: async () => { throw new TaskFailure('MEASUREMENT_INCOMPLETE', true, undefined, false, serializeArtifact('http', { field: 900 })) },
      validateResult: () => {}, async commit(context, artifact, tx) {
        await tx.audit.update({ where: { id: context.audit.id }, data: { performanceData: artifact.data as never } })
        throw new Error('Controlled persistence refusal')
      } }
    await expect(executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([['http', handler]])))
      .rejects.toThrow('Controlled persistence refusal')
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ performanceData: null })
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      workState: 'RUNNING', workResult: null, workGeneration: 1, browserMeteredGenerations: 0 })
    expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, event: 'task_observation_committed' } })).toBe(0)
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRecoveryUntil: new Date(0) } })
    await reconcileTasks(audit.id)
  })

  it('records confirmed browser occupancy before committing a retry after an earlier capture deadline', async () => {
    const { audit, tasks: [task] } = await admission(['bindings'])
    let release!: () => void
    const closeConfirmation = new Promise<void>(resolve => { release = resolve })
    const context = new EventEmitter()
    const nativeClose = vi.fn(async () => { await closeConfirmation; context.emit('close') })
    const nativeContext = Object.assign(context, { close: nativeClose }) as unknown as BrowserContext
    const browser = Object.assign(new EventEmitter(), { isConnected: () => true,
      newContext: async () => nativeContext, contexts: () => [nativeContext] }) as unknown as Browser
    const handler: TaskHandler = { kind: 'bindings', replay: 'protected', timeoutMs: 5000,
      validateResult: () => {}, reconcile: async () => true,
      async evaluate(context) {
        const setup = new Promise<never>((_, reject) => nativeContext.once('close', () => reject(new Error('Setup stopped'))))
        await openAuditContext(browser, {}, { deadline: Date.now() + 30, signal: context.signal,
          meter: currentExecutionOwnership()?.browserCapacityMeter }, async () => setup)
        throw new Error('The controlled capture did not time out')
      },
    }
    const executing = executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([['bindings', handler]]))
    try {
      await vi.waitFor(() => expect(nativeClose).toHaveBeenCalledOnce())
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workState: 'RUNNING', browserCapacityMs: 0, browserMeteredGenerations: 0 })
    } finally {
      release()
      await executing
    }
    const recorded = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
    expect(recorded)
      .toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 1, workGeneration: 1,
        workResult: null, browserMeteredGenerations: 1 })
    expect(recorded.browserCapacityMs).toBeGreaterThan(0)
  })

  it('continues one durable task across bounded deliveries without completing dependents or consuming later retry allowance', async () => {
    const { audit } = await admission(['flow'])
    const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id } })
    await persistTaskPlan(audit.id, [{ kind: 'flow', key: task.targetKey.slice(5), scope: task.scopeKey,
      input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [] }, { kind: 'finalize', key: 'finalize', scope: 'site',
      input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [task.targetKey.slice(5)] }])
    let interrupted = false
    const observed: number[] = []
    const continuing: TaskHandler = { kind: 'flow', replay: 'read_only', continuation: true, timeoutMs: 1000,
      async evaluate(context) {
        const previous = context.task.workResult as { data?: { step?: number } } | null
        const step = (previous?.data?.step ?? 0) + 1
        observed.push(step)
        if (step === 3 && !interrupted) { interrupted = true; throw new TaskFailure('CONTROLLED_INTERRUPTION', true, 1, true) }
        return { ...serializeArtifact('flow', { step }), ...(step < 3 ? { continuation: true as const } : {}) }
      }, validateResult: () => {},
      async commit(context, artifact, tx) {
        await tx.auditVerificationReceipt.create({ data: { auditId: audit.id, taskId: context.task.id, targetKey: 'fixture:continued-observation',
          scopeKey: String(artifact.data.step), source: 'DETERMINISTIC', status: 'COMPLETED', detail: artifact as never } })
      } }
    const registry = new Map([['flow', continuing]])
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, registry)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'READY', status: 'PENDING',
      workGeneration: 1, workAttempts: 0, workResult: { data: { step: 1 }, continuation: true } })
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'finalize' } })).toMatchObject({ workState: 'WAITING' })
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, registry)
    expect(observed).toEqual([1])
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 2 }, registry)
    const queued = await dispatch.queues.get('browser')!.getJob(task.id + '-g3')
    expect(queued!.opts.priority).toBe(2)
    // A delivery retained from the old policy keeps its identity and evidence
    // when the normal producer recheck raises its queue priority.
    await queued!.changePriority({ priority: 4 })
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
    expect(await dispatchTask(task.id)).toBe(true)
    expect((await dispatch.queues.get('browser')!.getJob(task.id + '-g3'))?.priority).toBe(2)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
      .toMatchObject({ workGeneration: 2, workAttempts: 0, workResult: { data: { step: 2 } } })
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 3 }, registry)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 1,
      workResult: { data: { step: 2 } } })
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
    await reconcileTasks(audit.id)
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 4 }, registry)
    expect(observed).toEqual([1, 2, 3, 3])
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      workState: 'COMPLETED', workGeneration: 4, workAttempts: 2, browserMeteredGenerations: 4, browserCapacityMs: 0 })
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: 'fixture:continued-observation' } })).toBe(3)
    expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'finalize' } })).toMatchObject({ workState: 'READY' })
  })

  it.each(['not-enabled', 'protected'] as const)('refuses continuation for a %s handler before committing an observation', async mode => {
    const { audit, tasks } = await admission(['http']), task = tasks[0], commit = vi.fn()
    const handler: TaskHandler = { kind: 'http', replay: mode === 'protected' ? 'protected' : 'read_only',
      continuation: mode === 'protected', timeoutMs: 1000, reconcile: async () => true,
      evaluate: async () => ({ ...serializeArtifact('http', { observed: true }), continuation: true }), validateResult: () => {}, commit }
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, new Map([['http', handler]]))
    expect(commit).not.toHaveBeenCalled()
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      workState: 'BLOCKED', workErrorCode: 'CONTINUATION_NOT_SUPPORTED', workResult: null })
  })

  it('rolls back an interrupted checkpoint and retries the same observation before advancing', async () => {
    const { audit, tasks } = await admission(['http']), task = tasks[0]
    let interrupted = false
    const steps: number[] = []
    const handler: TaskHandler = { kind: 'http', replay: 'read_only', continuation: true, timeoutMs: 1000,
      evaluate: async context => {
        const prior = context.task.workResult as { data?: { step?: number } } | null
        const step = (prior?.data?.step ?? 0) + 1; steps.push(step)
        return { ...serializeArtifact('http', { step }), continuation: true }
      }, validateResult: () => {},
      commit: async (context, artifact, tx) => {
        await tx.auditVerificationReceipt.create({ data: { auditId: audit.id, taskId: context.task.id, targetKey: 'fixture:checkpoint',
          scopeKey: String(artifact.data.step), source: 'DETERMINISTIC', status: 'COMPLETED' } })
        if (!interrupted) { interrupted = true; throw new TaskFailure('CONTROLLED_COMMIT_INTERRUPTION', true, 1) }
      } }
    const registry = new Map([['http', handler]])
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, registry)
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: 'fixture:checkpoint' } })).toBe(0)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'RETRY_WAIT', workResult: null })
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
    await reconcileTasks(audit.id)
    await executeTask({ auditId: audit.id, taskId: task.id, generation: 2 }, registry)
    expect(steps).toEqual([1, 1])
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: 'fixture:checkpoint' } })).toBe(1)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'READY', workResult: { data: { step: 1 } } })
    await prisma.audit.update({ where: { id: audit.id }, data: { recoveryUntil: new Date(0) } })
    await reconcileTasks(audit.id)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'EXHAUSTED', workResult: { data: { step: 1 } } })
    expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id, targetKey: 'fixture:checkpoint' } })).toBe(1)
  })

  it.each(['flow', 'discovery'] as const)('admits an aged continuation before newer untried arrivals without excluding the new Site: %s', async kind => {
    const first = await admission([kind]), fresh = await admission([kind === 'flow' ? 'browser' : 'http'])
    const original = first.tasks[0]
    await prisma.auditExecutionTask.update({ where: { id: original.id }, data: {
      createdAt: new Date(Date.now() - 2 * DELIVERY_RECHECK_MS - 1000), workGeneration: 1, workAttempts: 0,
      workResult: { ...serializeArtifact(kind, { recordedStep: 1 }), continuation: true },
    } })
    expect(await dispatchTask(original.id)).toBe(true)
    expect(await dispatchTask(fresh.tasks[0].id)).toBe(true)
    const resource = kind === 'flow' ? 'browser' : 'http'
    expect((await dispatch.queues.get(resource)!.getJob(original.id + '-g2'))?.priority).toBe(1)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
      workGeneration: 1, workAttempts: 0, workState: 'READY', workDispatchState: 'SENT',
      workResult: { data: { recordedStep: 1 }, continuation: true },
    })
  })

  it('gives an older queued observation a turn before later primary arrivals without rotating it again', async () => {
    const queue = dispatch.queues.get('browser')!
    await queue.drain()
    await queue.pause()
    const { audit, tasks } = await admission(['browser', 'browser', 'browser', 'browser'])
    const [older, young, firstPrimary, secondPrimary] = tasks
    for (const task of [older, young]) await prisma.auditExecutionTask.update({ where: { id: task.id }, data: {
      workInput: { pageUrl: audit.url, position: 1, primary: false, role: 'linked' },
    } })
    const add = queue.add.bind(queue)
    // Model an already queued minute, without freezing worker or lease clocks.
    const timestamp = Date.now() - 2 * DELIVERY_RECHECK_MS - 1000
    const published = vi.spyOn(queue, 'add').mockImplementationOnce((name, data, opts) => add(name, data, { ...opts, timestamp }))
    try { expect(await dispatchTask(older.id)).toBe(true) } finally { published.mockRestore() }
    expect(await dispatchTask(young.id)).toBe(true)
    const recheck = async () => {
      await prisma.auditExecutionTask.update({ where: { id: older.id }, data: { workRetryAt: new Date(0) } })
      expect(await dispatchTask(older.id)).toBe(true)
    }
    await recheck()
    expect(await dispatchTask(firstPrimary.id)).toBe(true)
    expect(await dispatchTask(secondPrimary.id)).toBe(true)
    // Rechecking a promotion must preserve its place among primary deliveries.
    await recheck()
    const queued = await queue.getJob(older.id + '-g1')
    const youngQueued = await queue.getJob(young.id + '-g1')
    for (const task of tasks) expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
      .toMatchObject({ workAttempts: 0, workGeneration: 0, workState: 'READY', workResult: null })
    const sequence: string[] = []
    const selected = new Map<string, TaskHandler>([['browser', { kind: 'browser', replay: 'read_only', timeoutMs: 5000,
      validateResult: () => {}, evaluate: async context => {
        sequence.push(context.task.id)
        return serializeArtifact('browser', { controlledExecution: true })
      } }]])
    const connection = createWorkerRedis(); connections.push(connection)
    const worker = new Worker(queue.name, job => executeTask(job.data, selected), { connection, concurrency: 1 })
    try {
      await worker.waitUntilReady(); await queue.resume()
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id,
          workState: { not: 'COMPLETED' } } })).toBe(0)
        for (const task of tasks) expect(await (await queue.getJob(task.id + '-g1'))?.getState()).toBe('completed')
      }, { timeout: 10_000, interval: 25 })
      expect(sequence).toEqual([older.id, firstPrimary.id, secondPrimary.id, young.id])
      expect(queued?.priority).toBe(1)
      expect(youngQueued?.priority).toBe(3)
      for (const task of tasks) expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
        .toMatchObject({ workAttempts: 1, workGeneration: 1 })
    } finally { await queue.pause(); await worker.close() }
  }, 20_000)

  it.each([false, true])('finishes primary observations before new linked work and admits aged linked work first (aged: %s)', async aged => {
    const queue = dispatch.queues.get('browser')!
    await queue.drain()
    const { audit, tasks } = await admission([...Array<TaskKind>(8).fill('flow'), 'browser'])
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, workKind: 'flow' }, data: {
      workGeneration: 1, workAttempts: 0, workResult: { ...serializeArtifact('flow', { step: 1 }), continuation: true },
    } })
    const fresh = tasks[8]
    await prisma.auditExecutionTask.update({ where: { id: fresh.id }, data: {
      workInput: { pageUrl: audit.url, position: 1, primary: false, role: 'linked' },
      ...(aged ? { createdAt: new Date(Date.now() - 2 * DELIVERY_RECHECK_MS - 1000) } : {}),
    } })
    const ready = await reconcileTasks(audit.id)
    expect(ready[0] === fresh.id).toBe(aged)
    await dispatchReadyTasks(ready)
    if (aged) expect((await queue.getJob(fresh.id + '-g1'))?.opts.priority).toBe(1)
    else expect(await queue.getJob(fresh.id + '-g1')).toBeUndefined()
    const sequence: string[] = []
    const selected = new Map<string, TaskHandler>(['browser', 'flow'].map(value => {
      const kind = value as TaskKind
      return [kind, { kind, replay: 'read_only', timeoutMs: 15_000, validateResult: () => {},
        evaluate: async context => { sequence.push(context.task.id); return serializeArtifact(kind, { observed: true }) } }]
    }))
    const connection = createWorkerRedis(); connections.push(connection)
    const worker = new Worker(queue.name, job => executeTask(job.data, selected), { connection, concurrency: 1 })
    try {
      await worker.waitUntilReady(); await queue.resume()
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workState: { not: 'COMPLETED' } } })).toBe(0),
        { timeout: 20_000, interval: 50 })
      expect(aged ? sequence[0] : sequence.at(-1)).toBe(fresh.id)
      expect(new Set(sequence).size).toBe(9)
    } finally { await queue.pause(); await worker.close() }
  })

  it('refills the empty browser queue only from due, unreserved browser work across sites', async () => {
    const first = await admission(['browser', 'http', 'browser'])
    const second = await admission(['flow', 'browser'])
    await prisma.auditExecutionTask.update({ where: { id: first.tasks[2].id },
      data: { workRetryAt: new Date(Date.now() + 60_000) } })
    await prisma.auditExecutionTask.update({ where: { id: second.tasks[1].id },
      data: { workDispatchState: 'SENT' } })
    const candidates = await deliveryWindow.pendingBrowserDeliveries()
    expect(candidates.sort()).toEqual([first.tasks[0].id, second.tasks[0].id].sort())
    expect(await dispatchReadyTasks(candidates)).toBe(2)
    expect(await deliveryWindow.pendingBrowserDeliveries()).toEqual([])
  })

  it('rotates yielded continuations so independent HTTP work progresses while another Site awaits browser admission', async () => {
    const { audit, tasks } = await admission([...Array<TaskKind>(16).fill('flow'), 'http'])
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, workKind: 'flow' }, data: {
      workGeneration: 1, workAttempts: 0, workResult: { ...serializeArtifact('flow', { step: 1 }), continuation: true },
    } })
    const http = tasks[16]
    await prisma.auditExecutionTask.update({ where: { id: http.id }, data: { workRetryAt: new Date(Date.now() - 5000) } })
    const waiting = await admission(['browser'])
    const original = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'flow' } })
    for (let pass = 0; pass < 3; pass++) await dispatchReadyTasks(await reconcileTasks(audit.id))
    expect(await dispatch.queues.get('http')!.getJob(http.id + '-g1')).toBeTruthy()
    const selected = new Map<string, TaskHandler>([['http', { kind: 'http', replay: 'read_only', timeoutMs: 15_000,
      validateResult: () => {}, evaluate: async () => serializeArtifact('http', { observed: true }) }]])
    const worker = await startHttpWorker(selected)
    try { await completed(http.id) } finally { await worker.close() }
    const yielded = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: original.id } })
    expect(yielded).toMatchObject({ workState: 'READY', workGeneration: 1, workAttempts: 0, workErrorCode: null, workDispatchState: 'PENDING',
      workResult: original.workResult })
    expect(yielded.workRetryAt!.getTime()).toBeGreaterThan(original.workRetryAt!.getTime())
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: waiting.tasks[0].id } }))
      .toMatchObject({ workState: 'READY', workGeneration: 0, workAttempts: 0, workDispatchState: 'PENDING' })
  })

  it('releases a browser worker between control observations so another Site can execute first', async () => {
    const queue = dispatch.queues.get('browser')!
    await queue.drain()
    const first = await admission(Array.from({ length: taskDeliveryWindow('browser') }, () => 'flow' as const)), other = await admission(['flow'])
    await prisma.auditExecutionTask.updateMany({ where: { auditId: first.audit.id, id: { not: first.tasks[0].id } },
      data: { workDispatchState: 'SENT', workRetryAt: new Date(Date.now() + 60_000) } })
    const sequence: string[] = []
    const handler: TaskHandler = { kind: 'flow', replay: 'read_only', continuation: true, timeoutMs: 1000,
      evaluate: async context => {
        const prior = context.task.workResult as { data?: { step?: number } } | null
        const step = (prior?.data?.step ?? 0) + 1
        sequence.push(context.audit.id === first.audit.id ? 'cohort:' + step : 'other-site')
        return { ...serializeArtifact('flow', { step }), ...(context.audit.id === first.audit.id && step < 2 ? { continuation: true as const } : {}) }
      }, validateResult: () => {} }
    const connection = createWorkerRedis(); connections.push(connection)
    const worker = new Worker(queue.name, job => executeTask(job.data, new Map([['flow', handler]])), { connection, concurrency: 1 })
    try {
      await worker.waitUntilReady()
      await dispatchTask(first.tasks[0].id)
      expect(await dispatchTask(other.tasks[0].id)).toBe(false)
      await queue.resume()
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: first.tasks[0].id } }))
        .toMatchObject({ workState: 'READY', workGeneration: 1 }), { timeout: 5000, interval: 20 })
      expect(await dispatchTask(other.tasks[0].id)).toBe(true)
      await vi.waitFor(async () => {
        await dispatchReadyTasks(await reconcileTasks(first.audit.id))
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: first.tasks[0].id } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 5000, interval: 20 })
      expect(sequence).toEqual(['cohort:1', 'other-site', 'cohort:2'])
    } finally { await queue.pause(); await worker.close() }
  })

  it('admits a maximum-sized graph in bulk and preserves completed execution on identical replay', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/' } })
    auditIds.push(audit.id)
    const plans: TaskPlan[] = Array.from({ length: MAX_TASKS_PER_AUDIT }, (_, index) => ({
      kind: 'http', key: 'bounded:' + index, scope: 'page:' + index,
      input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies: [],
    }))
    await persistTaskPlan(audit.id, plans)
    const before = await loadTaskGraph(audit.id)
    expect(before).toHaveLength(MAX_TASKS_PER_AUDIT)
    const completed = await prisma.auditExecutionTask.update({ where: { id: before[0].id }, data: {
      workState: 'COMPLETED', status: 'COMPLETED', workAttempts: 2, workGeneration: 3,
      workResult: serializeArtifact('http', { observed: 'original immutable evidence' }),
    } })
    await persistTaskPlan(audit.id, plans)
    const after = await loadTaskGraph(audit.id)
    expect(after.map(task => task.id).sort()).toEqual(before.map(task => task.id).sort())
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: completed.id } })).toEqual(completed)
  })

  it('retains both concurrent discoveries when a later admission carries an older summary graph', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/' } })
    auditIds.push(audit.id)
    const task = (key: string, kind: TaskKind = 'http', dependencies: string[] = []): TaskPlan => ({ key, kind,
      scope: key, input: { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }, dependencies })
    const graph = (key?: string): TaskPlan[] => [task('root'), ...(key ? [task(key)] : []),
      task('cross-page', 'cross-page', ['root', ...(key ? [key] : [])]),
      task('finalize', 'finalize', ['root', 'cross-page', ...(key ? [key] : [])])]
    await persistTaskPlan(audit.id, graph())
    const original = await loadTaskGraph(audit.id)
    await Promise.all([persistTaskPlan(audit.id, graph('discovered-a')), persistTaskPlan(audit.id, graph('discovered-b'))])
    await persistTaskPlan(audit.id, graph())
    const rows = await loadTaskGraph(audit.id)
    expect(rows).toHaveLength(5)
    for (const key of ['cross-page', 'finalize']) {
      const summary = rows.find(row => row.targetKey === 'task:' + key)!
      expect(summary.workDependencies).toEqual(expect.arrayContaining(['discovered-a', 'discovered-b']))
      expect(summary.id).toBe(original.find(row => row.targetKey === summary.targetKey)!.id)
    }
    const invalid = [task('root'), task('new-task'), task('cross-page', 'cross-page', ['finalize']),
      task('finalize', 'finalize', ['root'])]
    await expect(persistTaskPlan(audit.id, invalid)).rejects.toThrow('Cyclic task dependency')
    expect(await loadTaskGraph(audit.id)).toEqual(rows)
    await expect(persistTaskPlan(audit.id, [task('root', 'browser')])).rejects.toThrow('Execution task identity changed')
  })

  it('replays depth-three discovery after its expansion committed but collection was interrupted', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', reviewDepth: 3,
      executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: 'https://example.com/',
        environment: 'production', reviewDepth: 3, checks: {}, outcomes: [], verificationTarget: null } } })
    auditIds.push(audit.id)
    const input = { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }
    await persistTaskPlan(audit.id, initialTaskPlan(executionSpecSchema.parse(audit.executionSpec)))
    const handler = lifecycleHandlers.find(handler => handler.kind === 'discovery')!
    const context = { audit, task: await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'discovery' } }),
      input, deadline: Date.now() + 45_000, dependencies: new Map() }
    const collect = vi.spyOn(openChecks, 'openCheckDestinations').mockRejectedValueOnce(new Error('Controlled interruption after graph admission'))
    try {
      await expect(handler.evaluate(context)).rejects.toThrow('Controlled interruption after graph admission')
      const expanded = await loadTaskGraph(audit.id)
      expect(expanded.filter(task => task.targetKey === 'task:discovery:second')).toHaveLength(1)
      const artifact = await handler.evaluate(context)
      handler.validateResult(artifact)
      expect((await loadTaskGraph(audit.id)).map(task => task.id)).toEqual(expanded.map(task => task.id))
    } finally { collect.mockRestore() }
  })

  it('admits deeper pages within the depth-three allowance and replays only its frozen source inventory', async () => {
    const root = 'https://example.com/', retained = root + 'tracked', deeper = root + 'deeper', outside = root + 'third-hop'
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: root,
      environment: 'production', reviewDepth: 3, monitoringPages: [root, retained], checks: {}, outcomes: [], verificationTarget: null })
    const audit = await prisma.audit.create({ data: { url: root, reviewDepth: 3, executionSpec: spec } })
    auditIds.push(audit.id)
    await persistTaskPlan(audit.id, initialTaskPlan(spec))
    async function seed(url: string, links: string[]) {
      const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'browser', pageUrl: url } })
      const page = await prisma.auditPage.create({ data: { auditId: audit.id, url, normalizedUrl: url,
        position: (task.workInput as { position: number }).position, role: url === root ? 'primary' : 'linked' } })
      const metadata = parseMetadataFromHtml('<html><body>' + links.map(link => `<a href="${link}">More details</a>`).join('') + '</body></html>', url)
      await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workState: 'COMPLETED', status: 'COMPLETED',
        workResult: serializeArtifact('browser', browserArtifactSchema.parse({ pageId: page.id, metadata,
          snapshot: { desktopUrl: null, mobileUrl: null, desktopHtml: null, desktopBase64: null, mobileBase64: null,
            consoleErrors: [], captureFailures: [], captureStatus: { desktop: 'pending', mobile: 'pending' } } })) } })
    }
    const direct = Array.from({ length: 30 }, (_, index) => root + 'direct-' + String(index).padStart(2, '0'))
    await seed(root, direct)
    await seed(retained, [deeper])
    const handler = lifecycleHandlers.find(item => item.kind === 'discovery')!
    const collect = vi.spyOn(openChecks, 'openCheckDestinations').mockResolvedValue({ results: [], truncated: false })
    const readGraph = () => loadTaskGraph(audit.id)
    const browserUrls = async () => (await readGraph()).filter(task => task.workKind === 'browser').map(task => task.pageUrl)
    const input = { pageUrl: root, position: 0, primary: true, role: 'primary' }
    async function evaluate(second: boolean) {
      const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, targetKey: second ? 'task:discovery:second' : 'task:discovery' } })
      return handler.evaluate({ audit, task, input: second ? { ...input, module: 'second' } : input, deadline: Date.now() + 45_000, dependencies: new Map() })
    }
    try {
      await evaluate(false)
      const first = await browserUrls()
      expect(first).toHaveLength(13)
      expect(first).toEqual(expect.arrayContaining([root, retained]))
      const before = (await readGraph()).find(task => task.targetKey === 'task:discovery:second')!
      const expansion = await evaluate(true)
      expect(expansion.data.pages).toEqual(expect.arrayContaining([...first, deeper]))
      expect(await browserUrls()).toHaveLength(24)
      expect(await browserUrls()).toContain(deeper)
      const after = await readGraph()
      expect(after.find(task => task.targetKey === 'task:discovery:second')?.workDependencies).toEqual(before.workDependencies)
      expect(after.find(task => task.targetKey === 'task:finalize')?.workDependencies).toContain(after.find(task => task.workKind === 'browser' && task.pageUrl === deeper)!.targetKey.slice(5))

      await seed(deeper, [outside])
      const replay = await evaluate(true)
      expect(replay.data.pages).toEqual(expansion.data.pages)
      expect(JSON.stringify(replay.data.observationProgress)).not.toContain(outside)
      expect(await browserUrls()).not.toContain(outside)
    } finally { collect.mockRestore() }
  })

  it.each(['single', 'batched', 'exhausted', 'saturated'] as const)('reuses conclusive first-pass destinations and retries unavailable evidence (%s)', async mode => {
    const requests = { first: [] as string[], second: [] as string[] }
    let phase: keyof typeof requests = 'first'
    const server = createServer((request, response) => {
      requests[phase].push(new URL(request.url!, root).href)
      response.statusCode = request.url === '/shared?plan=a' ? 404 : request.url === '/unavailable' && phase === 'first' ? 429 : 200
      response.setHeader('content-type', 'text/html')
      response.end('<html><head><title>Public destination details</title></head><body><main><h1>Public destination details</h1></main></body></html>')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const root = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'
    vi.stubEnv('DEV_ALLOW_LOCALHOST', 'true')
    try {
      const peer = root + 'peer', shared = root + 'shared?plan=a', variant = root + 'shared?plan=b'
      const unavailable = root + 'unavailable'
      const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: root,
        environment: 'production', reviewDepth: 3, checks: { 'broken-internal-links': 1 }, outcomes: [], verificationTarget: null })
      const audit = await prisma.audit.create({ data: { url: root, reviewDepth: 3, executionSpec: spec } })
      auditIds.push(audit.id)
      await persistTaskPlan(audit.id, initialTaskPlan(spec))
      const input = { pageUrl: root, position: 0, primary: true, role: 'primary' }
      const seed = async (url: string, urls: string[]) => {
        const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'browser', pageUrl: url } })
        const page = await prisma.auditPage.create({ data: { auditId: audit.id, url, normalizedUrl: url,
          position: (browser.workInput as { position: number }).position, role: url === root ? 'primary' : 'linked' } })
        const metadata = parseMetadataFromHtml('<html><body>' + urls.map(link => `<a href="${link}">More details</a>`).join('') + '</body></html>', url)
        await prisma.auditExecutionTask.update({ where: { id: browser.id }, data: { workState: 'COMPLETED', status: 'COMPLETED',
          workResult: serializeArtifact('browser', browserArtifactSchema.parse({ pageId: page.id, metadata,
            snapshot: { desktopUrl: null, mobileUrl: null, desktopHtml: null, desktopBase64: null, mobileBase64: null,
              consoleErrors: [], captureFailures: [], captureStatus: { desktop: 'pending', mobile: 'pending' } } })) } })
      }
      const extraCount = { single: 0, batched: 6, exhausted: 6, saturated: 117 }[mode]
      const extras = Array.from({ length: extraCount }, (_, index) => root + 'zz-extra-' + index)
      await seed(root, [peer, shared, unavailable, ...extras])
      const handler = lifecycleHandlers.find(handler => handler.kind === 'discovery')!
      async function evaluate(selected: keyof typeof requests) {
        phase = selected
        const second = selected === 'second', stopEarly = !second && mode === 'exhausted'
        for (;;) {
          const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, targetKey: second ? 'task:discovery:second' : 'task:discovery' } })
          const context = { audit, task, input: second ? { ...input, module: 'second' } : input, deadline: Date.now() + 45_000, dependencies: new Map() }
          const result = await handler.evaluate(context)
          const artifact = (await prisma.$transaction(tx => handler.commit!(context, result, tx))) ?? result
          await prisma.auditExecutionTask.update({ where: { id: task.id }, data: {
            status: stopEarly ? 'FAILED' : artifact.continuation ? 'PENDING' : 'COMPLETED',
            workState: stopEarly ? 'EXHAUSTED' : artifact.continuation ? 'READY' : 'COMPLETED', workResult: artifact,
          } })
          if (stopEarly || !artifact.continuation) return { task, artifact }
        }
      }
      const first = await evaluate('first')
      if (mode === 'single') {
        expect((await recordedPageEvidence(audit.id, root))[0].failedModules).toContain('seo')
        await seed(shared, [])
        await seed(unavailable, [])
      }
      await seed(peer, [shared, variant, unavailable])
      const second = await evaluate('second')
      expect(requests.first).toEqual(expect.arrayContaining([peer, shared, unavailable]))
      expect(requests.second).toEqual(expect.arrayContaining([variant, unavailable]))
      expect(requests.second).not.toContain(shared)
      expect(requests.second).not.toContain(peer)
      expect(requests.second).toHaveLength(2 + extras.filter(url => !requests.first.includes(url)).length)
      expect(second.artifact.data.openCheckCount).toBe(requests.second.length)
      const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, targetKey: 'module:seo', taskId: second.task.id } })
      if (mode === 'saturated') expect(first.artifact.data.openCheckCount).toBe(120)
      expect(receipts).toEqual(expect.arrayContaining([expect.objectContaining({ pageUrl: peer,
        detail: expect.objectContaining({ assertions: expect.arrayContaining([
          expect.objectContaining({ key: 'public-destination', observed: expect.stringContaining('GET HTTP 404'), complete: true, passed: false }),
        ]) }) })]))
      if (mode === 'single') {
        const executions = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, targetKey: 'module:seo' } })
        expect(executions).toEqual(expect.arrayContaining([expect.objectContaining({ taskId: first.task.id, pageUrl: root,
          detail: expect.objectContaining({ complete: false, assertions: expect.arrayContaining([
            expect.objectContaining({ observed: expect.stringContaining('GET HTTP 429'), complete: false }),
          ]) }) })]))
        const flags = await prisma.flag.findMany({ where: { auditId: audit.id } })
        const now = new Date()
        const coverage = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now, evidenceCoverage: { metadata: true },
          flags, verifierExecutions: executions })
        expect((await recordedPageEvidence(audit.id, root))[0].failedModules).not.toContain('seo')
        expect(coverage.find(fact => fact.area === 'search')).toMatchObject({ state: 'problem', incompleteReason: null })
      }
      expect((await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: first.task.id } })).workResult).toEqual(first.artifact)
    } finally {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      vi.unstubAllEnvs()
    }
  })

  it('discovers the full page allowance independently of the number of browser profiles and retains it on replay', async () => {
    const urls = ['https://example.com/', ...Array.from({ length: 23 }, (_, index) => 'https://example.com/page-' + (index + 1))]
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', browserCollection: 'per-profile-v1',
      scope: 'SITE', targetUrl: urls[0], environment: 'production', reviewDepth: 2, monitoringPages: urls.slice(0, 12),
      checks: { 'console-errors-some': 1 }, outcomes: [], verificationTarget: null })
    const audit = await prisma.audit.create({ data: { url: urls[0], reviewDepth: 2, executionSpec: spec } })
    auditIds.push(audit.id)
    await persistTaskPlan(audit.id, initialTaskPlan(spec))
    const page = await prisma.auditPage.create({ data: { auditId: audit.id, url: urls[0], normalizedUrl: urls[0], position: 0, role: 'primary' } })
    const metadata = parseMetadataFromHtml('<html><body>' + urls.slice(1).map(url => `<a href="${url}">Page</a>`).join('') + '</body></html>', urls[0])
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, targetKey: 'task:p0:browser' }, data: {
      workState: 'COMPLETED', status: 'COMPLETED', workResult: serializeArtifact('browser', browserArtifactSchema.parse({
        pageId: page.id, metadata, snapshot: { desktopUrl: null, mobileUrl: null, desktopHtml: null,
          desktopBase64: null, mobileBase64: null, consoleErrors: [], captureFailures: [], captureStatus: { desktop: 'pending', mobile: 'pending' } },
      })),
    } })
    const handler = lifecycleHandlers.find(handler => handler.kind === 'discovery')!
    const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'discovery' } })
    const context = { audit, task, input: { pageUrl: urls[0], position: 0, primary: true, role: 'primary' }, deadline: Date.now() + 45_000, dependencies: new Map() }
    const collect = vi.spyOn(openChecks, 'openCheckDestinations').mockResolvedValue({ results: [], truncated: false })
    try {
      await handler.evaluate(context)
      const expanded = await loadTaskGraph(audit.id)
      const browsers = expanded.filter(task => task.workKind === 'browser')
      expect(browsers).toHaveLength(48)
      expect([...new Set(browsers.map(task => (task.workInput as { position: number }).position))].sort((a, b) => a - b))
        .toEqual(Array.from({ length: 24 }, (_, index) => index))
      expect(new Set(browsers.map(task => task.pageUrl))).toEqual(new Set(urls))
      await handler.evaluate(context)
      expect((await loadTaskGraph(audit.id)).map(task => task.id)).toEqual(expanded.map(task => task.id))
    } finally { collect.mockRestore() }
  })

  it('retries prescription delivery from completed triage without repeating observations or losing the report', async () => {
    const { audit, tasks } = await admission(['finalize'])
    const userId = 'prescription-delivery-' + randomUUID()
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test', plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    const timestamp = new Date()
    await prisma.audit.update({ where: { id: audit.id }, data: { userId, status: 'COMPLETED', includeAi: true,
      triageAt: timestamp, completedAt: timestamp, verdict: 'Recorded triage assessment', score: 72,
      evidenceCoverage: { metadata: true, aiAssessment: true },
      executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: audit.url,
        environment: 'production', checks: {}, outcomes: [], verificationTarget: null } } })
    const original = await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })
    const finalizer = lifecycleHandlers.find(handler => handler.kind === 'finalize')!
    const selected = new Map<string, TaskHandler>([['finalize', finalizer]])
    const queue = dispatch.queues.get('provider')!, add = queue.add.bind(queue)
    const unavailable = vi.spyOn(queue, 'add').mockRejectedValueOnce(Object.assign(new Error('Controlled prescription queue interruption'), { code: 'ECONNRESET' }))
      .mockImplementation(add)
    try {
      await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation: 1 }, selected)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
        .toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
      const pending = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'prescription' } })
      expect(pending).toMatchObject({ workState: 'READY', workDispatchState: 'FAILED', workAttempts: 0 })
      expect(await queue.getJob(pending.id + '-g1')).toBeUndefined()
      for (let pass = 0; pass < 2; pass++) {
        await prisma.auditExecutionTask.update({ where: { id: pending.id }, data: { workRetryAt: new Date(0) } })
        await prisma.audit.update({ where: { id: audit.id }, data: { dispatchNextAt: new Date(0) } })
        expect(await recoverProgressiveTasks()).toBeGreaterThan(0)
        const delivery = (await queue.getJob(pending.id + '-g1'))!
        expect(delivery).toMatchObject({ name: 'audit-task', data: { auditId: audit.id, taskId: pending.id, generation: 1 } })
        if (pass === 0) await delivery.remove()
      }
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ status: 'COMPLETED',
        completedAt: original.completedAt, triageAt: original.triageAt, verdict: original.verdict, score: original.score,
        aiReviewAt: null, evidenceCoverage: original.evidenceCoverage })
      expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workKind: 'prescription' } })).toBe(1)
    } finally { unavailable.mockRestore(); await prisma.user.delete({ where: { id: userId } }) }
  })

  it('executes independent HTTP work while sixteen earlier browser tasks await delivery or execution', async () => {
    const { audit, tasks } = await admission([...Array<TaskKind>(16).fill('browser'), 'http'])
    for (let pass = 0; pass < 3; pass++) await dispatchReadyTasks(await reconcileTasks(audit.id))
    const browser = await loadTaskGraph(audit.id)
    expect(browser.slice(0, 16).every(task => task.workState === 'READY' && task.workAttempts === 0)).toBe(true)
    expect(browser.slice(0, 16).filter(task => task.workDispatchState === 'SENT')).toHaveLength(taskDeliveryWindow('browser'))
    const worker = await startHttpWorker()
    try { await completed(tasks[16].id) } finally { await worker.close() }
  })

  it('releases a worker after a handler exceeds its budget and preserves the incomplete task', async () => {
    const { audit, tasks } = await admission(['http', 'http'])
    let release!: () => void
    const stalled = new Promise<void>(resolve => { release = resolve })
    let started!: () => void
    const running = new Promise<void>(resolve => { started = resolve })
    const denied: unknown[] = []
    let lateFinished!: () => void
    const late = new Promise<void>(resolve => { lateFinished = resolve })
    const selected = new Map<string, TaskHandler>([['http', { kind: 'http', replay: 'read_only', timeoutMs: 100,
      validateResult: () => {}, evaluate: async context => {
        if (context.task.id === tasks[0].id) {
          started()
          await stalled
          try { await executionWrite(tx => tx.audit.update({ where: { id: audit.id }, data: { verdict: 'Late write' } })) }
          catch (error) { denied.push(error) }
          try {
            await withExecutionOwnership({ ...currentExecutionOwnership()!, signal: new AbortController().signal }, () =>
              executionWrite(tx => tx.audit.update({ where: { id: audit.id }, data: { verdict: 'Detached late write' } })))
          } catch (error) { denied.push(error) }
          lateFinished()
        }
        return serializeArtifact('http', { observed: true })
      } }]])
    await dispatchTask(tasks[0].id)
    const worker = await startHttpWorker(selected)
    try {
      await running
      await dispatchTask(tasks[1].id)
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[1].id } }))
        .toMatchObject({ workState: 'COMPLETED', workAttempts: 1 }), { timeout: 2000, interval: 25 })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
        .toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 1, workErrorCode: 'TASK_DEADLINE_EXCEEDED', workResult: null })
    } finally { release(); await late; await worker.close() }
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
      .toMatchObject({ workState: 'RETRY_WAIT', workResult: null })
    expect(denied).toHaveLength(2)
    expect(denied.every(error => error instanceof ExecutionOwnershipLost)).toBe(true)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ verdict: null })
  })

  it.each(['deadline', 'replacement'] as const)('cancels native HTTP on task %s and admits independent work', async mode => {
    const { tasks } = await admission(['http', 'http'])
    let closed = false
    const requested: string[] = []
    const server = createServer((request, response) => {
      requested.push(request.url!)
      response.setHeader('content-type', 'text/html')
      if (request.url === '/current') response.end('<html>Current observation</html>')
      else { response.write('<html>Incomplete observation'); response.on('close', () => { closed = true }) }
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    vi.stubEnv('DEV_ALLOW_LOCALHOST', 'true')
    const releases: Array<() => void> = []
    for (let index = 1; index < publicHttpCapacity.capacity; index++) releases.push(await publicHttpCapacity.acquire())
    const selected = new Map<string, TaskHandler>([['http', { kind: 'http', replay: 'read_only',
      timeoutMs: (_audit, input) => input.module === 'obsolete' && mode === 'deadline' ? 500 : 5000,
      validateResult: () => {}, evaluate: async context => {
        const document = await safeFetchDocument(origin + (context.task.id === tasks[0].id ? '/obsolete' : '/current'), { timeoutMs: 4000 })
        return serializeArtifact('http', { observed: document.complete })
      } }]])
    await prisma.auditExecutionTask.update({ where: { id: tasks[0].id },
      data: { workInput: { ...(tasks[0].workInput as object), module: 'obsolete' } } })
    const worker = await startHttpWorker(selected)
    try {
      await dispatchTask(tasks[0].id)
      await vi.waitFor(() => expect(requested).toEqual(['/obsolete']), { timeout: 3000, interval: 10 })
      if (mode === 'replacement') await prisma.auditExecutionTask.update({ where: { id: tasks[0].id },
        data: { workState: 'EXHAUSTED', status: 'FAILED', workGeneration: { increment: 1 }, workToken: 'replacement', workLeaseUntil: null } })
      await dispatchTask(tasks[1].id)
      await vi.waitFor(() => expect(closed).toBe(true), { timeout: 2000, interval: 20 })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[1].id } }))
        .toMatchObject({ workState: 'COMPLETED', workAttempts: 1, workResult: { data: { observed: true } } }), { timeout: 2000, interval: 20 })
      expect(requested).toEqual(['/obsolete', '/current'])
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
        .toMatchObject(mode === 'deadline'
          ? { workState: 'RETRY_WAIT', workErrorCode: 'TASK_DEADLINE_EXCEEDED', workResult: null }
          : { workState: 'EXHAUSTED', workGeneration: 2, workToken: 'replacement', workResult: null })
      expect(publicHttpCapacity.running).toBe(releases.length)
    } finally {
      server.closeAllConnections()
      releases.forEach(release => release())
      await worker.close()
      await new Promise<void>(resolve => server.close(() => resolve()))
      vi.unstubAllEnvs()
    }
  })

  it.each(['handler', 'stored recovery'] as const)('cancels an expired native PageSpeed request at its %s deadline before the next worker observation', async boundary => {
    const { audit, tasks } = await admission(['pagespeed', 'pagespeed'])
    let closed = false
    const requested: string[] = []
    const server = createServer((request, response) => {
      requested.push(request.url!)
      if (request.url === '/obsolete') { response.on('close', () => { closed = true }); return }
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ lighthouseResult: { requestedUrl: audit.url, finalUrl: audit.url, lighthouseVersion: '13.5.0',
        configSettings: { formFactor: 'desktop' }, categories: { performance: { score: 0.85 } },
        audits: { 'largest-contentful-paint': { numericValue: 2500 }, 'cumulative-layout-shift': { numericValue: 0.01 } } } }))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    const nativeFetch = globalThis.fetch
    const transport = vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      const target = new URL(String(url))
      if (target.origin !== 'https://www.googleapis.com') throw new Error('External transport unavailable in this fixture')
      return nativeFetch(origin + (target.searchParams.get('url')?.endsWith('/obsolete') ? '/obsolete' : '/current'), options)
    })
    await prisma.auditExecutionTask.update({ where: { id: tasks[0].id },
      data: { workInput: { ...(tasks[0].workInput as object), pageUrl: audit.url + 'obsolete' } } })
    const handler = collectionHandlers.find(handler => handler.kind === 'pagespeed')!
    const selected = new Map<string, TaskHandler>([['pagespeed', { ...handler,
      timeoutMs: (_audit, input) => boundary === 'handler' && input.pageUrl.endsWith('/obsolete') ? 500 : 5000 }]])
    const connection = createWorkerRedis()
    connections.push(connection)
    const worker = new Worker(dispatch.queues.get('pagespeed')!.name, job => executeTask(job.data, selected), { connection })
    workers.push(worker)
    try {
      await worker.waitUntilReady()
      if (boundary === 'stored recovery') await prisma.auditExecutionTask.update({ where: { id: tasks[0].id },
        data: { workRecoveryUntil: new Date(Date.now() + 1500) } })
      await dispatchTask(tasks[0].id)
      await vi.waitFor(() => expect(requested).toEqual(['/obsolete']), { timeout: 3000, interval: 10 })
      await dispatchTask(tasks[1].id)
      await vi.waitFor(() => expect(closed).toBe(true), { timeout: 2000, interval: 20 })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[1].id } }))
        .toMatchObject({ workState: 'COMPLETED', workAttempts: 1, workResult: { data: { desktop: { score: 85 } } } }), { timeout: 3000, interval: 20 })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
        .toMatchObject({ workState: boundary === 'handler' ? 'RETRY_WAIT' : 'EXHAUSTED', workErrorCode: 'TASK_DEADLINE_EXCEEDED', workResult: null })
      expect(requested).toEqual(['/obsolete', '/current'])
    } finally {
      server.closeAllConnections()
      await worker.close()
      transport.mockRestore()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })

  it('rolls back a commit that crosses the task deadline before releasing later work', async () => {
    const { audit, tasks } = await admission(['http'])
    const selected = new Map<string, TaskHandler>([['http', { kind: 'http', replay: 'read_only', timeoutMs: 150,
      evaluate: async () => serializeArtifact('http', { observed: true }), validateResult: () => {},
      commit: async (context, _artifact, tx) => {
        await tx.audit.update({ where: { id: audit.id }, data: { verdict: 'Uncommitted observation' } })
        await new Promise<void>(resolve => context.signal!.addEventListener('abort', () => resolve(), { once: true }))
        await tx.audit.update({ where: { id: audit.id }, data: { score: 99 } })
      },
    }]])
    await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation: 1 }, selected)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ verdict: null, score: null })
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
      .toMatchObject({ workState: 'RETRY_WAIT', workErrorCode: 'TASK_DEADLINE_EXCEEDED', workResult: null })
    expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, event: 'task_observation_committed' } })).toBe(0)
  })

  it.each(['write', 'transaction'] as const)('rolls back an in-flight %s when its handler is cancelled', async mode => {
    const { audit, tasks } = await admission(['http'])
    const write = mode === 'write' ? executionWrite : executionTransaction
    const selected = new Map<string, TaskHandler>([['http', { kind: 'http', replay: 'read_only', timeoutMs: 150,
      validateResult: () => {}, evaluate: async context => {
        await write(async tx => {
          await tx.audit.update({ where: { id: audit.id }, data: { verdict: 'Uncommitted handler write' } })
          await new Promise<void>(resolve => context.signal!.addEventListener('abort', () => resolve(), { once: true }))
          await tx.audit.update({ where: { id: audit.id }, data: { score: 99 } })
        })
        return serializeArtifact('http', { observed: true })
      },
    }]])
    await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation: 1 }, selected)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ verdict: null, score: null })
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
      .toMatchObject({ workState: 'RETRY_WAIT', workErrorCode: 'TASK_DEADLINE_EXCEEDED', workResult: null })
  })

  it('bounds repeated task deadline failures with the existing crash limit', async () => {
    const { audit, tasks } = await admission(['http'])
    const selected = new Map<string, TaskHandler>([['http', { kind: 'http', replay: 'read_only', timeoutMs: 50,
      evaluate: async () => new Promise(() => {}), validateResult: () => {},
    }]])
    for (let generation = 1; generation <= TASK_CRASH_LIMIT; generation++) {
      await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation }, selected)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } })).toMatchObject({
        workAttempts: generation, workState: generation < TASK_CRASH_LIMIT ? 'RETRY_WAIT' : 'EXHAUSTED', workResult: null,
        workErrorCode: 'TASK_DEADLINE_EXCEEDED',
      })
      if (generation < TASK_CRASH_LIMIT) {
        await prisma.auditExecutionTask.update({ where: { id: tasks[0].id }, data: { workRetryAt: new Date(0) } })
        expect(await reconcileTasks(audit.id)).toContain(tasks[0].id)
      }
    }
    expect(await reconcileTasks(audit.id)).toEqual([])
  })

  it.each(['refused', 'late-reconciliation'] as const)('preserves protected-effect reconciliation after timeout: %s', async phase => {
    const { audit, tasks } = await admission(['fixture-setup'])
    let effects = 0, release!: () => void, reconcile!: () => void
    const effect = new Promise<void>(resolve => { release = resolve })
    const reconciliation = new Promise<void>(resolve => { reconcile = resolve })
    const selected = new Map<string, TaskHandler>([['fixture-setup', { kind: 'fixture-setup', replay: 'protected', timeoutMs: 75,
      validateResult: () => {}, reconcile: async () => {
        if (phase === 'refused') return false
        await reconciliation
        return true
      }, evaluate: async () => { effects++; await effect; return serializeArtifact('fixture-setup', { observed: true }) },
    }]])
    try {
      await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation: 1 }, selected)
      await prisma.auditExecutionTask.update({ where: { id: tasks[0].id }, data: { workRetryAt: new Date(0) } })
      await reconcileTasks(audit.id)
      await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation: 2 }, selected)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } })).toMatchObject({
        workState: phase === 'refused' ? 'BLOCKED' : 'RETRY_WAIT',
        workErrorCode: phase === 'refused' ? 'PROTECTED_EFFECT_UNRESOLVED' : 'TASK_DEADLINE_EXCEEDED', workResult: null,
      })
      reconcile()
      await new Promise<void>(resolve => setImmediate(resolve))
      expect(effects).toBe(1)
    } finally { release(); reconcile() }
  })

  it('defers prescription behind a live legacy writer and restores recorded completion only after its lease expires', async () => {
    const { audit, tasks } = await admission(['prescription'])
    const completedAt = new Date(), lease = new Date(Date.now() + 60_000)
    await prisma.audit.update({ where: { id: audit.id }, data: { status: 'JUDGING', progress: 70,
      completedAt, triageAt: completedAt, executionLeaseUntil: lease, executionToken: 'legacy-writer' } })
    let calls = 0
    const handler: TaskHandler = { kind: 'prescription', replay: 'idempotent', timeoutMs: 1000, validateResult: () => {},
      evaluate: async () => { calls++; return serializeArtifact('prescription', { completed: true }) } }
    const selected = new Map([['prescription', handler]])
    await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation: 1 }, selected)
    expect(calls).toBe(0)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ status: 'JUDGING', progress: 70 })
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
      .toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 0, workErrorCode: 'EXECUTION_BUSY' })
    await prisma.audit.update({ where: { id: audit.id }, data: { executionLeaseUntil: new Date(0) } })
    await prisma.auditExecutionTask.update({ where: { id: tasks[0].id }, data: { workRetryAt: new Date(0) } })
    expect(await reconcileTasks(audit.id)).toContain(tasks[0].id)
    await executeTask({ auditId: audit.id, taskId: tasks[0].id, generation: 1 }, selected)
    expect(calls).toBe(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ status: 'COMPLETED', progress: 100, completedAt })
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } })).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
  })

  it('prioritizes unsent work and rotates due delivery checks without graph-order starvation', async () => {
    const { audit, tasks } = await admission([...Array<TaskKind>(16).fill('browser'), 'http'])
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, workKind: 'browser' },
      data: { workDispatchState: 'SENT', workRetryAt: new Date(Date.now() - 1000) } })
    expect((await reconcileTasks(audit.id))[0]).toBe(tasks[16].id)
    const checked = new Set<string>()
    for (let pass = 0; pass < 3; pass++) {
      const due = await reconcileTasks(audit.id)
      due.slice(0, 8).forEach(id => checked.add(id))
      await dispatchReadyTasks(due)
    }
    expect(checked.size).toBe(17)
  })

  it('skips active dispatch leases and resumes their delivery after expiration', async () => {
    const { audit, tasks } = await admission([...Array<TaskKind>(8).fill('browser'), 'http'])
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, workKind: 'browser' },
      data: { workDispatchLeaseUntil: new Date(Date.now() + 30_000) } })
    expect(await reconcileTasks(audit.id)).toEqual([tasks[8].id])
    await dispatchReadyTasks(await reconcileTasks(audit.id))
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, workKind: 'browser' },
      data: { workDispatchLeaseUntil: new Date(0) } })
    expect(await dispatchReadyTasks(await reconcileTasks(audit.id))).toBe(8)
  })

  it('reconstructs a lost Redis delivery while preserving one execution generation', async () => {
    const { audit, tasks } = await admission(['http'])
    const task = tasks[0], queue = dispatch.queues.get('http')!
    expect(await dispatchTask(task.id)).toBe(true)
    expect(await reconcileTasks(audit.id)).toEqual([])
    await (await queue.getJob(task.id + '-g1'))!.remove()
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
    expect(await dispatchReadyTasks(await reconcileTasks(audit.id))).toBe(1)
    const worker = await startHttpWorker()
    try { await completed(task.id) } finally { await worker.close() }
  })

  it('claims a concurrent dispatch once, including a legacy null due time', async () => {
    const { tasks } = await admission(['http'])
    await prisma.auditExecutionTask.update({ where: { id: tasks[0].id }, data: { workRetryAt: null } })
    expect((await Promise.all(Array.from({ length: 8 }, () => dispatchTask(tasks[0].id)))).filter(Boolean)).toHaveLength(1)
    expect(await dispatch.queues.get('http')!.getJob(tasks[0].id + '-g1')).not.toBeNull()
  })

  it('finishes independent task batches after a failed claim and retries the retained task', async () => {
    const { tasks } = await admission(Array<TaskKind>(8).fill('http'))
    const original = deliveryWindow.claimTaskDelivery
    const claim = vi.spyOn(deliveryWindow, 'claimTaskDelivery').mockImplementation(id => {
      if (id === tasks[0].id) throw new Error('Controlled task claim failure')
      return original(id)
    })
    const worker = await startHttpWorker()
    try {
      expect(await dispatchReadyTasks(tasks.map(task => task.id))).toBe(7)
      for (const task of tasks.slice(1)) await completed(task.id)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: tasks[0].id } }))
        .toMatchObject({ workState: 'READY', workAttempts: 0, workDispatchState: 'PENDING' })
      claim.mockRestore()
      expect(await dispatchTask(tasks[0].id)).toBe(true)
      await completed(tasks[0].id)
    } finally { claim.mockRestore(); await worker.close() }
  })

  it('recovers another Audit after one graph read fails without losing the failed graph', async () => {
    const broken = await admission(['http']), healthy = await admission(['http'])
    for (const audit of [broken.audit, healthy.audit]) await prisma.audit.update({ where: { id: audit.id },
      data: { executionSpec: { engine: 'progressive-v1' }, dispatchNextAt: new Date(0) } })
    const read = prisma.audit.findUnique.bind(prisma.audit)
    const failure = vi.spyOn(prisma.audit, 'findUnique').mockImplementation(args => {
      if (args.where.id === broken.audit.id) throw new Error('Controlled graph read failure')
      return read(args)
    })
    const worker = await startHttpWorker()
    try {
      expect(await recoverProgressiveTasks(2)).toBe(1)
      await completed(healthy.tasks[0].id)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: broken.tasks[0].id } }))
        .toMatchObject({ workState: 'READY', workAttempts: 0 })
      failure.mockRestore()
      await prisma.audit.update({ where: { id: broken.audit.id }, data: { dispatchNextAt: new Date(0) } })
      expect(await recoverProgressiveTasks(1)).toBe(1)
      await completed(broken.tasks[0].id)
    } finally { failure.mockRestore(); await worker.close() }
  })

  it('releases an unsent task reservation if the transport disconnects during the claim', async () => {
    const { tasks: [task] } = await admission(['http'])
    const broker = vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
    expect(await dispatchTask(task.id, broker)).toBe(false)
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      workState: 'READY', workDispatchState: 'PENDING', workDispatchLeaseUntil: null, workAttempts: 0, workErrorCode: null,
    })
    expect(await dispatch.queues.get('http')!.getJob(task.id + '-g1')).toBeUndefined()
    expect(await dispatchTask(task.id)).toBe(true)
  })

  it('recovers an independent active graph while an older graph is locked', async () => {
    const earlier = await admission(['http']), independent = await admission(['http'])
    for (const [index, { audit }] of [earlier, independent].entries()) await prisma.audit.update({ where: { id: audit.id },
      data: { executionSpec: { engine: 'progressive-v1' }, dispatchNextAt: new Date(index) } })
    let locked!: () => void, release!: () => void
    const ready = new Promise<void>(resolve => { locked = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const holder = prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM audits WHERE id = ${earlier.audit.id} FOR NO KEY UPDATE`
      locked()
      await gate
    }, { timeout: 10_000 })
    let recovery: Promise<number> | undefined
    const queue = dispatch.queues.get('http')!
    try {
      await ready
      recovery = recoverActiveTaskGraphs(1)
      await vi.waitFor(async () => expect(await queue.getJob(independent.tasks[0].id + '-g1')).toBeDefined(),
        { timeout: 2_000, interval: 25 })
      expect(await recovery).toBe(1)
      expect(await queue.getJob(earlier.tasks[0].id + '-g1')).toBeUndefined()
    } finally { release(); await holder; await recovery }
    expect(await recoverActiveTaskGraphs(1)).toBe(1)
    expect(await queue.getJob(earlier.tasks[0].id + '-g1')).toBeDefined()
  })

  it('runs a later graph while all ready deliveries from an older graph wait on the broker', async () => {
    const earlier = await admission(Array<TaskKind>(4).fill('http'))
    const independent = await admission(['http'])
    for (const [index, { audit }] of [earlier, independent].entries()) await prisma.audit.update({ where: { id: audit.id },
      data: { executionSpec: { engine: 'progressive-v1' }, dispatchNextAt: new Date(index) } })
    const queue = dispatch.queues.get('http')!
    const getJob = queue.getJob.bind(queue)
    const delayedIds = new Set(earlier.tasks.map(task => task.id + '-g1'))
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const delayed = vi.spyOn(queue, 'getJob').mockImplementation(async id => {
      if (delayedIds.has(id)) await gate
      return getJob(id)
    })
    const worker = await startHttpWorker()
    const recovery = recoverActiveTaskGraphs(2)
    try {
      await vi.waitFor(async () => {
        expect(delayed.mock.calls.some(([id]) => delayedIds.has(id))).toBe(true)
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: independent.tasks[0].id } }))
          .toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
      }, { timeout: 2_000, interval: 25 })
      expect(await prisma.auditExecutionTask.count({ where: { auditId: earlier.audit.id, workAttempts: 0 } })).toBe(4)
      release()
      expect(await recovery).toBe(5)
      for (const task of earlier.tasks) await completed(task.id)
    } finally { release(); await recovery; delayed.mockRestore(); await worker.close() }
  })

  it('skips leased and physically locked Audits before the limit and recovers the locked Audit later', async () => {
    const audits: Audit[] = []
    for (let index = 0; index < 3; index++) {
      const audit = await prisma.audit.create({ data: { url: 'https://example.com/', dispatchNextAt: new Date(index),
        ...(index === 0 ? { dispatchLeaseUntil: new Date(Date.now() + 30_000) } : {}) } })
      auditIds.push(audit.id); audits.push(audit)
    }
    let ready!: () => void, release!: () => void
    const locked = new Promise<void>(resolve => { ready = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const holder = prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM audits WHERE id = ${audits[1].id} FOR NO KEY UPDATE`
      ready()
      await gate
    }, { timeout: 10_000 })
    let sweeps: Promise<number[]> | undefined
    try {
      await locked
      sweeps = Promise.all([dispatchPendingAudits(1), dispatchPendingAudits(1)])
      await vi.waitFor(async () => expect(await dispatch.queues.get('audit')!.getJob(audits[2].id)).toBeDefined(),
        { timeout: 2_000, interval: 25 })
      expect((await sweeps).sort()).toEqual([0, 1])
      expect(await dispatch.queues.get('audit')!.getJob(audits[0].id)).toBeUndefined()
      expect(await dispatch.queues.get('audit')!.getJob(audits[2].id)).toMatchObject({ data: { auditId: audits[2].id } })
      expect(await prisma.audit.findUnique({ where: { id: audits[1].id } })).toMatchObject({ status: 'QUEUED', dispatchState: 'PENDING', dispatchAttempts: 0 })
    } finally { release(); await holder; await sweeps }
    expect(await dispatchPendingAudits(1)).toBe(1)
    expect(await dispatch.queues.get('audit')!.getJob(audits[1].id)).toMatchObject({ data: { auditId: audits[1].id } })
  })

  it('retains confirmed broker delivery when its acknowledgement is interrupted', async () => {
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', dispatchNextAt: new Date(0), recoveryUntil: new Date(0) } })
    auditIds.push(audit.id)
    const queue = dispatch.queues.get('audit')!
    const acknowledgement = vi.spyOn(prisma, '$executeRaw').mockRejectedValueOnce(new Error('Controlled acknowledgement write interruption'))
    try {
      expect(await dispatchAudit(audit.id)).toBe(true)
      const job = await queue.getJob(audit.id)
      expect(job).toMatchObject({ data: { auditId: audit.id } })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } }))
        .toMatchObject({ status: 'QUEUED', dispatchState: 'PENDING', dispatchAttempts: 1, failureCode: null })
      await prisma.audit.update({ where: { id: audit.id }, data: { dispatchLeaseUntil: new Date(0) } })
      expect(await dispatchPendingAudits(1)).toBe(1)
      expect(await queue.getJob(audit.id)).toMatchObject({ timestamp: job!.timestamp, data: { auditId: audit.id } })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } }))
        .toMatchObject({ status: 'QUEUED', dispatchState: 'SENT', dispatchAttempts: 2, failureCode: null })
    } finally { acknowledgement.mockRestore() }
  })

  it('publishes an independent Audit while another publication is waiting on the broker', async () => {
    const audits = await Promise.all([0, 1].map(index => prisma.audit.create({
      data: { url: 'https://example.com/', dispatchNextAt: new Date(index) },
    })))
    auditIds.push(...audits.map(audit => audit.id))
    let started!: (id: string) => void, release!: () => void
    const firstPublication = new Promise<string>(resolve => { started = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const queue = dispatch.queues.get('audit')!
    const paused = vi.spyOn(queue, 'add').mockImplementationOnce(async (_name, data) => {
      started(data.auditId)
      await gate
      throw new Error('Controlled broker failure')
    })
    const sweep = dispatchPendingAudits(2)
    let delayed: string
    try {
      delayed = await firstPublication
      const peer = audits.find(audit => audit.id !== delayed)!
      await vi.waitFor(async () => expect(await queue.getJob(peer.id)).toMatchObject({ data: { auditId: peer.id } }),
        { timeout: 2_000, interval: 25 })
      expect(await queue.getJob(delayed)).toBeUndefined()
    } finally { release(); await sweep; paused.mockRestore() }
    expect(await sweep).toBe(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: delayed } })).toMatchObject({
      dispatchState: 'PENDING', dispatchAttempts: 1, dispatchLeaseUntil: null, status: 'QUEUED',
      dispatchError: 'Queue admission is temporarily unavailable.',
    })
    await prisma.audit.update({ where: { id: delayed }, data: { dispatchNextAt: new Date(0) } })
    expect(await dispatchPendingAudits(1)).toBe(1)
  })

  it.each(['not-delivered', 'claimed', 'started', 'superseded'] as const)('settles expired Audit dispatch only while it still owns admission: %s', async phase => {
    const userId = 'dispatch-owner-' + randomUUID()
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test' } })
    const project = await prisma.project.create({ data: { userId, name: 'Dispatch ownership fixture', url: 'https://example.com/', canonicalHost: 'example.com' } })
    const spec = { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: project.url,
      environment: 'production', checks: { 'no-https': 1 }, outcomes: [], verificationTarget: null }
    const audit = await prisma.audit.create({ data: { projectId: project.id, userId, url: project.url,
      recoveryUntil: new Date(0), dispatchNextAt: new Date(0), executionSpec: spec } })
    auditIds.push(audit.id)
    const run = await prisma.runRequest.create({ data: { projectId: project.id, auditId: audit.id, source: 'WATCH',
      idempotencyKey: randomUUID(), executionSpec: spec, leaseUntil: new Date(Date.now() + 60_000) } })
    const queue = dispatch.queues.get('audit')!, add = queue.add.bind(queue)
    let worker: Worker | undefined
    let claimedAudit: Audit | null = null
    if (phase === 'started') {
      const connection = createWorkerRedis(); connections.push(connection)
      worker = new Worker(queue.name, async job => {
        if (job.data.auditId !== audit.id) return
        // Exercise the real execution claim and fenced commit. This consumer
        // stops after admission, before physical website collection.
        const owner = await claimExecution(audit.id, { resume: true })
        if (!owner) throw new Error('Controlled worker could not claim its Audit')
        await withExecutionOwnership(owner, () => executionWrite(tx => tx.audit.update({ where: { id: audit.id },
          data: { status: 'CAPTURING', startedAt: new Date() } })))
        claimedAudit = await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })
      }, { connection })
      workers.push(worker)
      await worker.waitUntilReady()
    }
    const response = vi.spyOn(queue, 'add').mockImplementation(async (...args) => {
      if (phase === 'started') {
        await add(...args)
        await vi.waitFor(() => expect(claimedAudit).not.toBeNull(), { timeout: 10_000, interval: 25 })
      } else if (phase === 'claimed') {
        expect(await claimExecution(audit.id, { resume: true })).toBeTruthy()
        claimedAudit = await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })
      } else if (phase === 'superseded') {
        await prisma.audit.update({ where: { id: audit.id }, data: { dispatchLeaseUntil: new Date(Date.now() + 120_000) } })
      }
      throw new Error('Controlled producer acknowledgement unavailable')
    })
    try {
      expect(await dispatchAudit(audit.id)).toBe(false)
      const saved = await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })
      const request = await prisma.runRequest.findUniqueOrThrow({ where: { id: run.id } })
      if (phase === 'not-delivered') {
        expect(saved).toMatchObject({ status: 'FAILED', dispatchState: 'FAILED', failureCode: 'QUEUE_ENQUEUE_FAILED' })
        expect(request).toMatchObject({ status: 'FAILED', errorCode: 'QUEUE_ENQUEUE_FAILED' })
      } else {
        expect(saved).toMatchObject({ status: phase === 'started' ? 'CAPTURING' : 'QUEUED', failureCode: null, dispatchState: 'PENDING' })
        expect(request).toEqual(run)
        if (phase === 'started' || phase === 'claimed') expect(saved).toEqual(claimedAudit)
      }
      expect(await prisma.outcomeAssessment.count({ where: { runRequestId: run.id } })).toBe(0)
    } finally {
      response.mockRestore()
      await worker?.close()
      await prisma.audit.deleteMany({ where: { id: audit.id } })
      await prisma.user.deleteMany({ where: { id: userId } })
    }
  })

  it.each([false, true])('shares a fresh reconciliation for overlapping completions (earlier read failed: %s)', async failEarlierRead => {
    const sourceCount = 6
    const { audit, tasks } = await admission([...Array<TaskKind>(sourceCount + 1).fill('http'), 'check'])
    const sources = tasks.slice(0, sourceCount), first = sources[0]
    const [httpDependent, evaluationDependent] = tasks.slice(sourceCount)
    await prisma.auditExecutionTask.update({ where: { id: httpDependent.id },
      data: { workState: 'WAITING', workDependencies: [first.targetKey.slice(5)] } })
    await prisma.auditExecutionTask.update({ where: { id: evaluationDependent.id },
      data: { workState: 'WAITING', workDependencies: sources.map(task => task.targetKey.slice(5)) } })

    const finishFirst = Promise.withResolvers<void>(), finishOthers = Promise.withResolvers<void>()
    const releaseRead = Promise.withResolvers<void>(), releaseBroker = Promise.withResolvers<void>()
    const started = new Set<string>()
    const sourceIds = sources.map(task => task.id)
    const selected = new Map<string, TaskHandler>([['http', { ...handlers.get('http')!, timeoutMs: 10_000,
      async evaluate(context) {
        started.add(context.task.id)
        await (context.task.id === first.id ? finishFirst.promise : finishOthers.promise)
        return serializeArtifact('http', { observed: true })
      },
    }]])
    let graphReads = 0, brokerEntered = false
    const queryRaw = prisma.$queryRaw
    const read = vi.spyOn(prisma, '$queryRaw').mockImplementation(async function(this: typeof prisma, query, ...values) {
      const rows = await queryRaw.call(this, query, ...values)
      if (Array.isArray(rows) && rows.some(row => row?.id === first.id && 'workDependencies' in row) && ++graphReads === 1) {
        await releaseRead.promise
        if (failEarlierRead) throw new Error('Controlled completion reconciliation failure')
      }
      return rows
    })
    const queue = dispatch.queues.get('http')!, add = queue.add.bind(queue)
    const publish = vi.spyOn(queue, 'add').mockImplementation(async (...args) => {
      if (args[1].taskId === httpDependent.id) {
        brokerEntered = true
        await releaseBroker.promise
      }
      return add(...args)
    })
    const executions = sources.map(task => executeTask({ auditId: audit.id, taskId: task.id, generation: 1 }, selected))
    const finished = Promise.allSettled(executions)
    try {
      await vi.waitFor(() => expect(started.size).toBe(sourceCount), { timeout: 5000, interval: 25 })
      finishFirst.resolve()
      await vi.waitFor(() => expect(graphReads).toBe(1), { timeout: 3000, interval: 25 })
      finishOthers.resolve()
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({
        where: { id: { in: sourceIds }, workState: 'COMPLETED', workLeaseUntil: new Date(0) },
      })).toBe(sourceCount), { timeout: 5000, interval: 25 })
      // Let every scope's lease cleanup return while the first graph read is held.
      await new Promise<void>(resolve => setImmediate(resolve))
      releaseRead.resolve()
      await vi.waitFor(() => expect(brokerEntered).toBe(true), { timeout: 3000, interval: 25 })
      await vi.waitFor(async () => expect(await dispatch.queues.get('evaluate')!.getJob(evaluationDependent.id + '-g1'))
        .toMatchObject({ data: { auditId: audit.id, taskId: evaluationDependent.id, generation: 1 } }), { timeout: 3000, interval: 25 })
      expect(await queue.getJob(httpDependent.id + '-g1')).toBeUndefined()
      releaseBroker.resolve()
      const [firstResult, ...peers] = await finished
      if (failEarlierRead) expect(firstResult).toMatchObject({ status: 'rejected', reason: new Error('Controlled completion reconciliation failure') })
      else expect(firstResult.status).toBe('fulfilled')
      expect(peers.every(result => result.status === 'fulfilled')).toBe(true)
      expect(await queue.getJob(httpDependent.id + '-g1')).toBeDefined()
      console.info('Local completion reconciliation reads', { settledTasks: sourceCount, graphReads })
      expect(graphReads).toBe(2)
    } finally {
      finishFirst.resolve(); finishOthers.resolve(); releaseRead.resolve(); releaseBroker.resolve()
      await finished
      read.mockRestore(); publish.mockRestore()
    }
  }, 15_000)

  it('releases a ready cohort without per-task readiness writes', async () => {
    const width = 64
    const { audit, tasks } = await admission(['http', ...Array<TaskKind>(width).fill('check')])
    const [dependency, ...cohort] = tasks
    await prisma.auditExecutionTask.update({ where: { id: dependency.id }, data: { workState: 'COMPLETED', status: 'COMPLETED' } })
    await prisma.auditExecutionTask.updateMany({ where: { id: { in: cohort.map(task => task.id) } },
      data: { workState: 'WAITING', workDependencies: [dependency.targetKey.slice(5)] } })
    const individualWrites = vi.spyOn(prisma.auditExecutionTask, 'updateMany')
    const transactions = vi.spyOn(prisma, '$transaction')
    try {
      expect(await reconcileTasks(audit.id)).toEqual(cohort.map(task => task.id))
      expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workState: 'READY', workAttempts: 0 } })).toBe(width)
      console.info('Local cohort readiness writes', { tasks: width, individualWrites: individualWrites.mock.calls.length,
        readinessTransactions: transactions.mock.calls.length })
      expect(individualWrites).not.toHaveBeenCalled()
      expect(transactions).toHaveBeenCalledOnce()
    } finally { individualWrites.mockRestore(); transactions.mockRestore() }
  })

  it('settles expired coverage once under concurrent reconciliation without one transaction per task', async () => {
    const width = 64
    const audit = await prisma.audit.create({ data: { url: 'https://example.com/', status: 'CHECKING', startedAt: new Date() } })
    auditIds.push(audit.id)
    const input = { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }
    const keys = Array.from({ length: width }, (_, index) => 'expired-' + index)
    await persistTaskPlan(audit.id, [
      ...keys.map((key, position) => ({ key, kind: 'check' as const, scope: 'page:' + position,
        input: { ...input, pageUrl: audit.url + position, module: 'metadata' }, dependencies: [] })),
      { key: 'independent', kind: 'http', scope: 'page:independent', input, dependencies: [] },
      { key: 'finalize', kind: 'finalize', scope: 'site', input, dependencies: keys },
    ])
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, workKind: 'check' }, data: { workRecoveryUntil: new Date(0) } })
    const transactions = vi.spyOn(prisma, '$transaction')
    const startedAt = Date.now()
    try {
      await Promise.all(Array.from({ length: 4 }, () => reconcileTasks(audit.id)))
      const ready = await reconcileTasks(audit.id)
      const tasks = await loadTaskGraph(audit.id)
      expect(tasks.filter(task => task.workKind === 'check')).toHaveLength(width)
      expect(tasks.filter(task => task.workKind === 'check').every(task => task.workState === 'EXHAUSTED' &&
        task.workErrorCode === 'RECOVERY_EXHAUSTED' && task.workAttempts === 0 && task.workToken === null)).toBe(true)
      expect(ready).toEqual(expect.arrayContaining(tasks.filter(task => task.workKind !== 'check').map(task => task.id)))
      const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id } })
      expect(receipts).toHaveLength(width)
      expect(new Set(receipts.map(receipt => receipt.taskId)).size).toBe(width)
      for (const receipt of receipts) expect(receipt).toMatchObject({ status: 'FAILED',
        detail: { module: 'metadata', complete: false, passed: false, failed: true },
        evidenceReference: { reason: 'RECOVERY_EXHAUSTED' } })
      expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, event: 'projection_changed',
        detail: { path: ['state'], equals: 'EXHAUSTED' } } })).toBe(width)
      expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, event: 'task_recovery_expired', attempt: 0,
        detail: { path: ['dispatchState'], equals: 'PENDING' } } })).toBe(width)
      console.info('Local expired-cohort reconciliation', { tasks: width, callers: 4,
        transactions: transactions.mock.calls.length, elapsedMs: Date.now() - startedAt })
      expect(transactions.mock.calls.length).toBeLessThanOrEqual(24)
    } finally { transactions.mockRestore() }
  })

  it.each(['analysis', 'task'] as const)('frees expired %s reservations and refuses their queued deliveries before collection', async boundary => {
    const width = taskDeliveryWindow('pagespeed')
    const expired = await admission(Array<TaskKind>(width + 1).fill('pagespeed'))
    const live = await admission(['pagespeed'])
    const [sent, pending] = expired.tasks
    const deadline = new Date(Date.now() - 60_000)
    if (boundary === 'analysis') await prisma.audit.update({ where: { id: expired.audit.id }, data: { recoveryUntil: deadline } })
    await prisma.auditExecutionTask.updateMany({ where: { auditId: expired.audit.id }, data: {
      workDispatchState: 'SENT', ...(boundary === 'task' ? { workRecoveryUntil: deadline } : {}),
    } })
    await prisma.auditExecutionTask.update({ where: { id: sent.id }, data: { workErrorCode: 'QUEUE_UNAVAILABLE' } })
    await prisma.auditExecutionTask.update({ where: { id: pending.id }, data: { workDispatchState: 'PENDING' } })
    expect(await dispatchTask(pending.id)).toBe(false)
    expect(await dispatchTask(live.tasks[0].id)).toBe(true)

    const evaluate = vi.fn(async () => serializeArtifact('pagespeed', {}))
    const selected = new Map<string, TaskHandler>([['pagespeed', {
      kind: 'pagespeed', replay: 'read_only', timeoutMs: 1000, evaluate, validateResult: () => {},
    }]])
    await executeTask({ auditId: expired.audit.id, taskId: sent.id, generation: 1 }, selected,
      async id => { await reconcileTasks(id) })
    expect(evaluate).not.toHaveBeenCalled()
    expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: sent.id } }))
      .toMatchObject({ workState: 'EXHAUSTED', workGeneration: 0, workAttempts: 0, workErrorCode: 'RECOVERY_EXHAUSTED' })
    const receipts = await prisma.auditPipelineEvent.findMany({ where: { auditId: expired.audit.id, event: 'task_recovery_expired' } })
    expect(receipts).toHaveLength(width + 1)
    expect(receipts).toEqual(expect.arrayContaining([
      expect.objectContaining({ executionId: sent.id, attempt: 0, detail: expect.objectContaining({ priorState: 'READY',
        dispatchState: 'SENT', priorErrorCode: 'QUEUE_UNAVAILABLE', generation: 0, deadline: deadline.toISOString() }) }),
      expect.objectContaining({ executionId: pending.id, attempt: 0, detail: expect.objectContaining({ dispatchState: 'PENDING' }) }),
    ]))
  })

  it.each(['renewed', 'replaced', 'completed'] as const)('preserves %s work committed after an expired graph snapshot', async phase => {
    const { audit, tasks } = await admission(['check', 'http'])
    const [expired, independent] = tasks
    await prisma.auditExecutionTask.update({ where: { id: expired.id }, data: { workRecoveryUntil: new Date(0),
      workInput: { pageUrl: audit.url, position: 0, primary: true, role: 'primary', module: 'metadata' } } })
    const future = new Date(Date.now() + 60_000)
    const update = phase === 'renewed' ? { workRecoveryUntil: future }
      : phase === 'replaced' ? { workGeneration: 1, workState: 'RUNNING' as const, workToken: 'replacement', workLeaseUntil: future }
        : { workState: 'COMPLETED' as const, status: 'COMPLETED' as const }
    const queryRaw = prisma.$queryRaw.bind(prisma)
    let changed = false
    const read = vi.spyOn(prisma, '$queryRaw').mockImplementation(async (query, ...values) => {
      const rows = await queryRaw(query, ...values)
      if (!changed && Array.isArray(rows) && rows.some(row => row?.id === expired.id && row?.targetKey === expired.targetKey)) {
        changed = true
        await prisma.auditExecutionTask.update({ where: { id: expired.id }, data: update })
      }
      return rows
    })
    try {
      expect(await reconcileTasks(audit.id)).toContain(independent.id)
      expect(changed).toBe(true)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: expired.id } })).toMatchObject(update)
      expect(await prisma.auditVerificationReceipt.count({ where: { auditId: audit.id } })).toBe(0)
      expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id,
        detail: { path: ['state'], equals: 'EXHAUSTED' } } })).toBe(0)
      expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, event: 'task_recovery_expired' } })).toBe(0)
    } finally {
      read.mockRestore()
      // The replacement lease is synthetic and has no worker to drain it.
      await prisma.auditExecutionTask.deleteMany({ where: { id: expired.id, workToken: 'replacement' } })
    }
  })

  it('defers releases whose dependencies or retry time changed after the graph read', async () => {
    const { audit, tasks } = await admission(['http', 'check', 'http', 'finalize'])
    const [dependency, independent, retry, finalizer] = tasks
    const key = (task: (typeof tasks)[number]) => task.targetKey.slice(5)
    await prisma.auditExecutionTask.update({ where: { id: dependency.id }, data: { workState: 'COMPLETED', status: 'COMPLETED' } })
    await prisma.auditExecutionTask.updateMany({ where: { id: { in: [independent.id, finalizer.id] } },
      data: { workState: 'WAITING', workDependencies: [key(dependency)] } })
    await prisma.auditExecutionTask.update({ where: { id: retry.id }, data: { workState: 'RETRY_WAIT', workRetryAt: new Date(0) } })
    const input = { pageUrl: audit.url, position: 0, primary: true, role: 'primary' }
    const lateKey = 'p4:http'
    const retryAt = new Date(Date.now() + 60_000)
    const queryRaw = prisma.$queryRaw.bind(prisma)
    let expanded = false
    const read = vi.spyOn(prisma, '$queryRaw').mockImplementation(async (query, ...values) => {
      const rows = await queryRaw(query, ...values)
      if (!expanded && Array.isArray(rows) && rows.some(row => row?.id === finalizer.id && row?.workState === 'WAITING')) {
        expanded = true
        await persistTaskPlan(audit.id, [
          { kind: 'http', key: lateKey, scope: 'page:4', input, dependencies: [] },
          { kind: 'finalize', key: key(finalizer), scope: finalizer.scopeKey, input, dependencies: [lateKey] },
        ])
        await prisma.auditExecutionTask.update({ where: { id: retry.id }, data: { workRetryAt: retryAt } })
      }
      return rows
    })
    try {
      expect(await reconcileTasks(audit.id)).toEqual([independent.id])
      expect(expanded).toBe(true)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: retry.id } }))
        .toMatchObject({ workState: 'RETRY_WAIT', workRetryAt: retryAt })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: finalizer.id } }))
        .toMatchObject({ workState: 'WAITING', workDependencies: [key(dependency), lateKey] })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: audit.id, targetKey: 'task:' + lateKey },
        data: { workState: 'COMPLETED', status: 'COMPLETED' } })
      expect(await reconcileTasks(audit.id)).toContain(finalizer.id)
    } finally { read.mockRestore() }
  })

  it.each(['expired', 'crashed', 'retryable-crash'] as const)('reconciles %s dependencies before releasing a dependent that precedes them in stored order', async phase => {
    const { audit, tasks } = await admission(['http', 'finalize'])
    const source = tasks.find(task => task.workKind === 'http')!, dependent = tasks.find(task => task.workKind === 'finalize')!
    await prisma.auditExecutionTask.update({ where: { id: dependent.id }, data: {
      workState: 'WAITING', workDependencies: [source.targetKey.slice(5)], createdAt: new Date(0),
    } })
    await prisma.auditExecutionTask.update({ where: { id: source.id }, data: phase === 'expired'
      ? { workRecoveryUntil: new Date(0) }
      : { workState: 'RUNNING', workToken: 'lost-worker', workGeneration: 1, workAttempts: phase === 'crashed' ? 3 : 1, workLeaseUntil: new Date(0) } })
    const ready = await reconcileTasks(audit.id)
    if (phase === 'retryable-crash') {
      expect(ready).not.toContain(dependent.id)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: source.id } }))
        .toMatchObject({ workState: 'RETRY_WAIT', workErrorCode: 'WORKER_INTERRUPTED' })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: dependent.id } })).toMatchObject({ workState: 'WAITING' })
    } else {
      expect(ready).toContain(dependent.id)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: source.id } }))
        .toMatchObject({ workState: 'EXHAUSTED', workErrorCode: phase === 'expired' ? 'RECOVERY_EXHAUSTED' : 'WORKER_INTERRUPTED' })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: dependent.id } })).toMatchObject({ workState: 'READY' })
    }
  })

  it.each(['known page', 'unreadable page'] as const)('recovers independent work when an expired legacy task has %s scope', async scope => {
    const { audit, tasks } = await admission(['check', 'http', 'finalize'])
    const [legacy, independent, finalization] = tasks
    await prisma.audit.update({ where: { id: audit.id }, data: { executionSpec: executionSpecSchema.parse({
      engine: 'progressive-v1', version: 1, targetUrl: audit.url, scope: 'DIAGNOSTIC', environment: 'production',
      checks: { 'broken-internal-links': 1 }, outcomes: [], verificationTarget: null,
    }) } })
    await prisma.auditExecutionTask.update({ where: { id: legacy.id }, data: {
      workInput: { module: 'seo', ...(scope === 'known page' ? { pageUrl: audit.url } : {}) },
      workRecoveryUntil: new Date(0),
    } })
    await prisma.auditExecutionTask.update({ where: { id: finalization.id }, data: {
      workState: 'WAITING', workDependencies: [legacy.targetKey.slice(5), independent.targetKey.slice(5)],
    } })
    const worker = await startHttpWorker()
    const connection = createWorkerRedis()
    connections.push(connection)
    const lifecycle = new Map(lifecycleHandlers.map(handler => [handler.kind, handler]))
    const finalizer = new Worker(dispatch.queues.get('evaluate')!.name, job => executeTask(job.data, lifecycle), { connection })
    workers.push(finalizer)
    try {
      await finalizer.waitUntilReady()
      expect(await reconcileTasks(audit.id)).toEqual([independent.id])
      expect(await dispatchTask(independent.id)).toBe(true)
      await completed(independent.id)
      await completed(finalization.id)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } }))
        .toMatchObject({ status: 'COMPLETED', reportCompleteness: 'PARTIAL', failedModules: expect.arrayContaining(['check']) })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: legacy.id } }))
        .toMatchObject({ workState: 'EXHAUSTED', workAttempts: 0, workErrorCode: 'RECOVERY_EXHAUSTED' })
      const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id } })
      if (scope === 'unreadable page') expect(receipts).toEqual([])
      else expect(receipts).toMatchObject([{ taskId: legacy.id, targetKey: 'module:seo', pageUrl: audit.url,
        status: 'FAILED', detail: { complete: false, passed: false, failed: true, assertions: [] } }])
    } finally { await Promise.all([worker.close(), finalizer.close()]) }
  })

  it.each(['acknowledged', 'uncertain'] as const)('preserves a fast worker retry after an %s producer response', async response => {
    const { tasks } = await admission(['http'])
    const task = tasks[0], queue = dispatch.queues.get('http')!
    const retryHandlers = new Map(handlers)
    retryHandlers.set('http', { ...handlers.get('http')!, evaluate: async () => { throw new TaskFailure('PROVIDER_QUOTA', true, 120_000) } })
    const worker = await startHttpWorker(retryHandlers)
    const add = queue.add.bind(queue)
    const delayedResponse = vi.spyOn(queue, 'add').mockImplementation(async (...args) => {
      const job = await add(...args)
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ workState: 'RETRY_WAIT' })
      }, { timeout: 10_000, interval: 25 })
      if (response === 'uncertain') throw new Error('Redis acknowledgement lost')
      return job
    })
    try {
      expect(await dispatchTask(task.id)).toBe(response === 'acknowledged')
      const saved = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } })
      expect(saved).toMatchObject({ workState: 'RETRY_WAIT', workGeneration: 1, workAttempts: 1,
        workDispatchState: 'PENDING', workDispatchLeaseUntil: null, workErrorCode: 'PROVIDER_QUOTA' })
      expect(saved.workRetryAt!.getTime()).toBeGreaterThan(Date.now() + 100_000)
    } finally { delayedResponse.mockRestore(); await worker.close() }
  })
})
