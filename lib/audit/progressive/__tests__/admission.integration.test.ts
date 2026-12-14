import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { createServer } from 'node:http'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { getAuditTaskQueue, isAuditTaskTransportReady } from '@/lib/queue/client'
import { CHECK_REGISTRY } from '@/lib/audit/check-registry'
import type { ExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { coordinateProgressiveAudit, recoverPendingCoordinators, recoverProgressiveAudits, startProgressiveWorkers } from '../runtime'
import { loadTaskGraph, loadTasks, persistTaskPlan, recoverActiveTaskGraphs } from '../engine'
import { httpArtifactSchema } from '../snapshots'
import { readArtifact, taskKindSchema } from '../contracts'
import { TASK_QUEUES, taskDeliveryWindow, queueForTask, deliveryResourceSql } from '../queues'
import { reservedDeliveryQuery } from '../delivery-window'
import { progressiveRecoveryQuery } from '../recovery-claim'
import { openDeliveryRecoverySql, taskRecoveryEndsAt } from '../recovery-window'

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip

run('bounded progressive graph admission across independent resource queues', () => {
  const audits: string[] = []
  const origin = 'https://example.com'
  const requests: string[] = []
  let legacyDocumentPath: string | undefined
  const server = createServer((request, response) => {
    requests.push(request.url!)
    response.setHeader('content-type', 'text/html')
    if (request.url === legacyDocumentPath) {
      response.end('<!doctype html><title>Café hours</title><main>Opening\0hours</main>')
      return
    }
    response.end('<!doctype html><html lang="en"><head><title>Admission fixture</title></head><body><main>Public page</main></body></html>')
  })
  let workers: ReturnType<typeof startProgressiveWorkers> | undefined

  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname))
      throw new Error('Use the disposable execution verifier')
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const nativeFetch = globalThis.fetch
    const transport = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    // Replace transport only. Collection, parsing, evaluation, ownership and queues are real.
    vi.stubGlobal('fetch', (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (url.origin !== origin) throw new Error('External provider unavailable in this fixture')
      return nativeFetch(transport + url.pathname, options)
    })
    await getAuditTaskQueue('pagespeed').pause()
    await getAuditTaskQueue('browser').pause()
    workers = startProgressiveWorkers()
  })

  afterEach(async () => {
    await vi.waitFor(async () => {
      expect(await prisma.auditExecutionTask.count({ where: { auditId: { in: audits }, workState: 'RUNNING' } })).toBe(0)
    })
    await prisma.audit.deleteMany({ where: { id: { in: audits.splice(0) } } })
  })

  afterAll(async () => {
    await workers?.close()
    const queues = (Object.keys(TASK_QUEUES) as Array<keyof typeof TASK_QUEUES>).map(getAuditTaskQueue)
    const clients = await Promise.all(queues.map(queue => queue.client))
    await Promise.all(queues.map(queue => queue.close()))
    new Set(clients).forEach(client => client.disconnect())
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    vi.unstubAllGlobals()
    await prisma.$disconnect()
  })

  async function createAudit(checkId = 'lcp-critical') {
    const pageUrl = origin + '/' + randomUUID()
    const spec: ExecutionSpec = { version: 1, engine: 'progressive-v1', targetUrl: pageUrl,
      environment: 'production', scope: 'DIAGNOSTIC', checks: { [checkId]: CHECK_REGISTRY[checkId].version }, outcomes: [],
      verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId, attemptId: 'fixture-attempt', parentAuditId: 'fixture-source' } }
    const audit = await prisma.audit.create({ data: { url: pageUrl, executionSpec: JSON.parse(JSON.stringify(spec)), dispatchNextAt: new Date(0) } })
    audits.push(audit.id)
    return audit
  }

  it('routes delivery accounting and actual execution through the same resource rules', async () => {
    const variants = taskKindSchema.options.flatMap(kind => [undefined, 'HTTP_AVAILABILITY', 'search-canonical',
      'og-image', 'auth-checkout', 'seo', 'search-indexing', 'unrecognized'].map(module => ({ kind,
      input: { pageUrl: origin, position: 0, primary: true, role: 'primary', ...(module ? { module } : {}) } })))
    const rows = await prisma.$queryRaw<Array<{ kind: string; input: typeof variants[number]['input']; resource: string }>>(Prisma.sql`
      SELECT delivery."workKind" AS kind, delivery."workInput" AS input, (${deliveryResourceSql}) AS resource FROM
      (VALUES ${Prisma.join(variants.map(item => Prisma.sql`(${item.kind}, ${JSON.stringify(item.input)}::jsonb)`))})
      AS delivery("workKind", "workInput")`)
    expect(rows.map(row => row.resource)).toEqual(variants.map(item => queueForTask(item.kind, item.input)))
  })

  it('uses the same recovery boundary for queue capacity and worker admission', async () => {
    const now = new Date('2026-12-01T12:00:00Z')
    const time = (offset: number) => new Date(now.getTime() + offset)
    const cases = [
      { kind: 'pagespeed', auditAge: -10_000, auditDeadline: -1, taskAge: -9_000, taskDeadline: null },
      { kind: 'pagespeed', auditAge: -10_000, auditDeadline: 10_000, taskAge: -9_000, taskDeadline: 0 },
      { kind: 'pagespeed', auditAge: -3_700_000, auditDeadline: null, taskAge: -1000, taskDeadline: null },
      { kind: 'pagespeed', auditAge: -3_700_000, auditDeadline: 10_000, taskAge: -1000, taskDeadline: null },
      { kind: 'prescription', auditAge: -3_700_000, auditDeadline: -1, taskAge: -1000, taskDeadline: null },
      { kind: 'prescription', auditAge: -7_400_000, auditDeadline: -1, taskAge: -3_600_000, taskDeadline: null },
      { kind: 'finalize', auditAge: -3_700_000, auditDeadline: -1, taskAge: -1000, taskDeadline: -1 },
    ].map((entry, index) => ({ index, task: { workKind: entry.kind, createdAt: time(entry.taskAge),
      workRecoveryUntil: entry.taskDeadline === null ? null : time(entry.taskDeadline) },
    audit: { createdAt: time(entry.auditAge), recoveryUntil: entry.auditDeadline === null ? null : time(entry.auditDeadline) } }))
    const rows = await prisma.$queryRaw<Array<{ position: number; open: boolean }>>`
      SELECT test.position, (${openDeliveryRecoverySql(now)}) IS TRUE AS open FROM (VALUES
      ${Prisma.join(cases.map(({ index, task, audit }) => Prisma.sql`(${index}::int, ${task.workKind}::text, ${task.createdAt}::timestamp,
        ${task.workRecoveryUntil}::timestamp, ${audit.createdAt}::timestamp, ${audit.recoveryUntil}::timestamp)`))}
      ) test(position, kind, task_date, task_deadline, audit_date, audit_deadline)
      CROSS JOIN LATERAL (SELECT test.kind AS "workKind", test.task_date AS "createdAt", test.task_deadline AS "workRecoveryUntil") delivery
      CROSS JOIN LATERAL (SELECT test.audit_date AS "createdAt", test.audit_deadline AS "recoveryUntil") a
      ORDER BY test.position`
    expect(rows.map(row => row.open)).toEqual(cases.map(({ audit, task }) => taskRecoveryEndsAt(audit, task) > now.getTime()))
    expect(rows.map(row => row.open)).toEqual([false, false, false, true, true, false, true])
  })

  it('recovers both kinds of unfinished work without scanning historical tasks', async () => {
    const finished = await createAudit()
    const finalizing = await createAudit()
    const prescribing = await createAudit()
    await prisma.audit.updateMany({ where: { id: { in: audits } }, data: { status: 'COMPLETED', startedAt: new Date() } })
    await prisma.$executeRaw`INSERT INTO audit_execution_tasks
      (id, "auditId", "targetKey", source, status, "workKind", "workState", "updatedAt")
      SELECT ${finished.id} || '-' || n, ${finished.id}, 'task:' || n, 'EXECUTION', 'COMPLETED',
        CASE n % 3 WHEN 0 THEN 'finalize' WHEN 1 THEN 'prescription' ELSE 'http' END,
        (ARRAY['COMPLETED','BLOCKED','EXHAUSTED'])[1 + (n / 3) % 3]::"AuditWorkState", now()
      FROM generate_series(1, 16000) n`
    await prisma.auditExecutionTask.createMany({ data: [
      { auditId: finished.id, workKind: 'http', targetKey: 'task:http' },
      { auditId: finalizing.id, workKind: 'finalize', targetKey: 'task:finalize' },
      { auditId: prescribing.id, workKind: 'prescription', targetKey: 'task:prescription' },
    ].map(task => ({ ...task, source: 'EXECUTION', status: 'PENDING' as const, workState: 'READY' as const })) })
    await prisma.$executeRaw`ANALYZE audit_execution_tasks`
    const query = progressiveRecoveryQuery('graph', new Date(), 25)
    const rows = await prisma.$queryRaw<Array<{ id: string }>>(query)
    expect(rows.map(row => row.id).sort()).toEqual([finalizing.id, prescribing.id].sort())
    type Plan = {
      'Node Type': string; 'Actual Loops': number; 'Index Name'?: string; 'Relation Name'?: string; Plans?: Plan[]
    }
    const [result] = await prisma.$queryRaw<Array<{ 'QUERY PLAN': Array<{ Plan: Plan }> }>>(
      Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${query}`)
    const executed = (node: Plan): Plan[] => node['Actual Loops'] > 0
      ? [node, ...(node.Plans ?? []).flatMap(executed)] : []
    const steps = executed(result['QUERY PLAN'][0].Plan)
    expect(steps.filter(step => step['Index Name'] === 'audit_pending_graph_recovery_idx').length).toBeGreaterThanOrEqual(2)
    expect(steps.filter(step => step['Node Type'] === 'Seq Scan' && step['Relation Name'] === 'audit_execution_tasks')).toEqual([])
  })

  it('keeps reservation lookup independent of a large unclaimed and historical task backlog', async () => {
    const audit = await createAudit()
    await prisma.$executeRaw`INSERT INTO audit_execution_tasks
      (id, "auditId", "targetKey", source, status, "workKind", "workState", "workDispatchState", "updatedAt")
      SELECT ${audit.id} || '-work-' || n, ${audit.id}, 'task:work-' || n, 'EXECUTION',
        CASE WHEN n <= 8008 THEN 'PENDING'::"VerifierExecutionStatus" ELSE 'COMPLETED'::"VerifierExecutionStatus" END, 'http',
        CASE WHEN n <= 8008 THEN 'READY'::"AuditWorkState" ELSE 'COMPLETED'::"AuditWorkState" END,
        CASE WHEN n <= 8 THEN 'SENT'::"AuditDispatchState" ELSE 'PENDING'::"AuditDispatchState" END, now()
      FROM generate_series(1, 24008) n`
    await prisma.$executeRaw`ANALYZE audit_execution_tasks`
    const query = reservedDeliveryQuery('http', 'excluded-task', new Date())
    expect(await prisma.$queryRaw(query)).toHaveLength(8)
    const [plan] = await prisma.$queryRaw<Array<{ 'QUERY PLAN': unknown }>>(Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${query}`)
    const serialized = JSON.stringify(plan)
    expect(serialized).toContain('audit_verifier_delivery_window_idx')
    expect(serialized).not.toContain('"Node Type":"Seq Scan","Parallel Aware":false,"Async Capable":false,"Relation Name":"audit_execution_tasks"')
  })

  it('collects and evaluates another Site while earlier provider work still owns the legacy audit capacity', async () => {
    const cohort = await Promise.all(Array.from({ length: 8 }, () => createAudit()))
    for (const held of cohort) await coordinateProgressiveAudit(held.id)
    const blocked = cohort[0]
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: blocked.id } })).toMatchObject({ startedAt: expect.any(Date) })
    expect((await loadTaskGraph(blocked.id)).find(task => task.workKind === 'pagespeed'))
      .toMatchObject({ workState: 'READY', workDispatchState: 'SENT', workAttempts: 0 })

    const independent = await createAudit('security-headers-missing')
    await coordinateProgressiveAudit(independent.id)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: independent.id } })).toMatchObject({ startedAt: expect.any(Date) })
    await vi.waitFor(async () => {
      const task = (await loadTasks(independent.id)).find(task => task.workKind === 'http')
      expect(task).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
      const document = httpArtifactSchema.parse(readArtifact(task!.workResult, 'http').data).document
      expect(document).toMatchObject({ url: independent.url, status: 200, complete: true })
      expect(await prisma.flag.findFirst({ where: { auditId: independent.id, checkId: 'security-headers-missing' } })).not.toBeNull()
      expect((await loadTaskGraph(independent.id)).find(task => task.workKind === 'finalize')).toMatchObject({ workState: 'COMPLETED' })
    }, { timeout: 15_000, interval: 50 })
    expect(requests).toContain(new URL(independent.url).pathname)
    expect((await loadTaskGraph(blocked.id)).find(task => task.workKind === 'pagespeed'))
      .toMatchObject({ workState: 'READY', workAttempts: 0 })
    expect(await getAuditTaskQueue('pagespeed').isPaused()).toBe(true)
  })

  it('publishes an HTTP observation with a legacy text separator on the first attempt', async () => {
    const audit = await createAudit('security-headers-missing')
    legacyDocumentPath = new URL(audit.url).pathname
    try {
      await coordinateProgressiveAudit(audit.id)
      await vi.waitFor(async () => {
        const task = (await loadTasks(audit.id)).find(item => item.workKind === 'http')
        expect(task).toMatchObject({ workState: 'COMPLETED', workAttempts: 1, workErrorCode: null })
        const { document } = httpArtifactSchema.parse(readArtifact(task!.workResult, 'http').data)
        expect(document).toMatchObject({ url: audit.url, status: 200, complete: true,
          body: expect.stringContaining('Café hours</title><main>Opening\ufffdhours') })
        expect(await prisma.flag.findFirst({ where: { auditId: audit.id, checkId: 'security-headers-missing' } })).not.toBeNull()
      }, { timeout: 12_000, interval: 75 })
    } finally { legacyDocumentPath = undefined }
  }, 20_000)

  it('bounds concurrent resource deliveries while admitting independent graphs and recovering waiting work', async () => {
    const window = taskDeliveryWindow('pagespeed')
    const pending = await Promise.all(Array.from({ length: window + 2 }, () => createAudit()))
    await Promise.all(pending.map(audit => coordinateProgressiveAudit(audit.id)))
    const started = await prisma.audit.findMany({ where: { id: { in: audits }, startedAt: { not: null } } })
    expect(started).toHaveLength(pending.length)
    const delivered = await prisma.auditExecutionTask.findMany({ where: { auditId: { in: audits }, workKind: 'pagespeed', workDispatchState: 'SENT' } })
    expect(delivered).toHaveLength(window)
    const waiting = pending.filter(audit => !delivered.some(task => task.auditId === audit.id))
    expect(waiting).toHaveLength(2)
    for (const audit of waiting) expect((await loadTaskGraph(audit.id)).find(task => task.workKind === 'pagespeed'))
      .toMatchObject({ workState: 'READY', workDispatchState: 'PENDING', workAttempts: 0 })

    // Replaying a coordinator preserves its admitted task identities.
    const before = await loadTaskGraph(started[0].id)
    await coordinateProgressiveAudit(started[0].id)
    expect((await loadTaskGraph(started[0].id)).map(task => task.id)).toEqual(before.map(task => task.id))

    await prisma.audit.update({ where: { id: delivered[0].auditId }, data: { status: 'FAILED' } })
    await prisma.auditExecutionTask.updateMany({ where: { auditId: { in: waiting.map(audit => audit.id) }, workKind: 'pagespeed' }, data: { workRetryAt: new Date(0) } })
    await recoverProgressiveAudits(window + 2)
    expect(await prisma.auditExecutionTask.count({ where: { auditId: { in: waiting.map(audit => audit.id) }, workKind: 'pagespeed', workDispatchState: 'SENT' } })).toBe(1)
  })

  it('keeps availability independent when another resource delivery window is full', async () => {
    for (let index = 0; index < taskDeliveryWindow('pagespeed'); index++) await coordinateProgressiveAudit((await createAudit()).id)
    const available = await createAudit()
    const spec: ExecutionSpec = { version: 1, engine: 'progressive-v1', targetUrl: available.url,
      environment: 'production', scope: 'OUTCOMES', checks: {}, verificationTarget: null,
      outcomes: [{ id: 'availability', kind: 'AVAILABILITY', expectation: null, bindingPolicy: 'ALL_REQUIRED',
        bindings: [{ key: 'http', version: 1, mechanism: 'HTTP_AVAILABILITY', required: true, config: {} }] }] }
    await prisma.audit.update({ where: { id: available.id }, data: { executionSpec: JSON.parse(JSON.stringify(spec)) } })
    await getAuditTaskQueue('availability').pause()
    await coordinateProgressiveAudit(available.id)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id: available.id } })).toMatchObject({ startedAt: expect.any(Date) })
    expect((await loadTaskGraph(available.id)).find(task => task.workKind === 'bindings'))
      .toMatchObject({ workState: 'READY', workDispatchState: 'SENT', workAttempts: 0 })
  })

  it('recovers an older queued coordinator while an earlier Audit is locked and leaves fresh Audits to normal delivery', async () => {
    const fresh = await createAudit('security-headers-missing')
    const lockedAudit = await createAudit('security-headers-missing')
    const due = await createAudit('security-headers-missing')
    await prisma.audit.updateMany({ where: { id: { in: [lockedAudit.id, due.id] } }, data: { createdAt: new Date(Date.now() - 60_000) } })
    await prisma.audit.update({ where: { id: due.id }, data: { dispatchNextAt: new Date(1) } })
    let locked!: () => void, release!: () => void
    const ready = new Promise<void>(resolve => { locked = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const holder = prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM audits WHERE id = ${lockedAudit.id} FOR NO KEY UPDATE`
      locked()
      await gate
    }, { timeout: 10_000 })
    let recovery: Promise<void> | undefined
    try {
      await ready
      recovery = recoverPendingCoordinators(1)
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: due.id } }))
        .toMatchObject({ startedAt: expect.any(Date) }), { timeout: 2_000, interval: 25 })
      await recovery
      expect(await loadTaskGraph(due.id)).toEqual(expect.arrayContaining([expect.objectContaining({ workKind: 'http' })]))
      expect(await loadTaskGraph(fresh.id)).toHaveLength(0)
      expect(await loadTaskGraph(lockedAudit.id)).toHaveLength(0)
    } finally { release(); await holder; await recovery }
    await recoverPendingCoordinators(1)
    expect(await loadTaskGraph(lockedAudit.id)).toEqual(expect.arrayContaining([expect.objectContaining({ workKind: 'http' })]))
  })

  it('admits plans and settles expired work with the Redis producer disconnected, then delivers from PostgreSQL', async () => {
    const queued = await createAudit('security-headers-missing')
    const interrupted = await createAudit('security-headers-missing')
    await prisma.audit.update({ where: { id: queued.id }, data: { createdAt: new Date(Date.now() - 60_000) } })
    await prisma.audit.update({ where: { id: interrupted.id }, data: { status: 'CAPTURING', startedAt: new Date() } })
    await persistTaskPlan(interrupted.id, [{ key: 'p0:http', kind: 'http', scope: 'page:' + interrupted.url, dependencies: [],
      input: { pageUrl: interrupted.url, primary: true, position: 0, role: 'primary' } }])
    const [expired] = await loadTaskGraph(interrupted.id)
    await prisma.auditExecutionTask.update({ where: { id: expired.id }, data: { workState: 'RUNNING', workAttempts: 1,
      workLeaseUntil: new Date(0), workRecoveryUntil: new Date(0), workToken: randomUUID() } })

    const queue = getAuditTaskQueue('http'), redis = await queue.client
    const publisher = vi.spyOn(queue, 'getJob')
    redis.disconnect()
    try {
      await vi.waitFor(() => expect(redis.status).toBe('end'))
      expect(isAuditTaskTransportReady()).toBe(false)
      await recoverPendingCoordinators(1)
      const tasks = await loadTaskGraph(queued.id)
      expect(tasks.find(task => task.workKind === 'http')).toMatchObject({ workState: 'READY', workDispatchState: 'PENDING', workAttempts: 0 })
      expect(publisher).not.toHaveBeenCalled()
      await prisma.audit.update({ where: { id: queued.id }, data: { dispatchNextAt: new Date(0) } })
      expect(await recoverActiveTaskGraphs(2, isAuditTaskTransportReady)).toBe(0)
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: expired.id } }))
        .toMatchObject({ workState: 'EXHAUSTED', workErrorCode: 'RECOVERY_EXHAUSTED', workToken: null, workAttempts: 1, workResult: null })
      expect(await loadTaskGraph(queued.id)).toEqual(tasks)
      expect(publisher).not.toHaveBeenCalled()
    } finally {
      publisher.mockRestore()
      if (redis.status !== 'ready') await redis.connect()
      // The synthetic lease has no worker to drain it if an assertion failed.
      await prisma.auditExecutionTask.deleteMany({ where: { id: expired.id, workState: 'RUNNING' } })
    }
    expect(isAuditTaskTransportReady()).toBe(true)
    await prisma.audit.update({ where: { id: queued.id }, data: { dispatchNextAt: new Date(0) } })
    expect(await recoverActiveTaskGraphs(1, isAuditTaskTransportReady)).toBeGreaterThan(0)
    await vi.waitFor(async () => expect((await loadTaskGraph(queued.id)).find(task => task.workKind === 'http'))
      .toMatchObject({ workState: 'COMPLETED', workAttempts: 1 }), { timeout: 10_000, interval: 50 })
  })
})
