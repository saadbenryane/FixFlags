import { evaluatorHandlers } from '../progressive/evaluators'
import { readArtifact, serializeArtifact } from '../progressive/contracts'
import { checkArtifactSchema } from '../progressive/results'
import type { TaskContext } from '../progressive/registry'
import { closeParserWorker } from '../progressive/cpu'
import { readPublicPreviewObservations } from '../checks/public-site-preview'
import { discoveryObservations } from '../progressive/discovery'
import { loadSiteResultsGate } from '@/lib/sites/application/results-gate'
import type { SiteRecord } from '@/lib/sites/types'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { runPreviewArchives } from '../preview-archive/worker'
import { archiveSelect, privateArchives, PreviewUnavailable, type ArchiveStore } from '../preview-archive/storage'
import { captureEvidence } from '../preview-archive/evidence'
import { claimTransaction } from '../preview-archive/claim'
import { runPreviewRetention } from '../preview-retention'

const database = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip

database('private preview archives on disposable PostgreSQL', () => {
  const ids: string[] = []
  const objects = new Map<string, Buffer>()
  const store: ArchiveStore = {
    put: async (key, bytes) => { objects.set(key, bytes) },
    read: async ref => objects.get(ref.id) ?? null,
    remove: async key => { objects.delete(key) },
  }
  const now = () => new Date(Date.now() + 120_000)
  const later = () => new Date(Date.now() + 2 * 3_600_000)
  beforeAll(() => {
    const url = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(url.pathname))
      throw new Error('Use the disposable execution verifier')
  })
  afterAll(() => closeParserWorker())
  afterEach(async () => {
    vi.restoreAllMocks()
    await prisma.audit.deleteMany({ where: { id: { in: ids.splice(0) } } })
    await prisma.previewArchive.deleteMany({ where: { auditId: null } })
    objects.clear()
  })

  async function seed() {
    const audit = await prisma.audit.create({ data: {
      url: 'https://preview.example.test/', isPublic: false, auditMode: 'SINGLE', includeAi: false,
      status: 'COMPLETED', anonymousClaimExpiresAt: new Date(Date.now() + 86_400_000), previewArchiveAfter: new Date(),
      executionSpec: { scope: 'SITE', environment: 'production', checks: { version: 3 } },
      htmlMetadata: { title: 'Original' }, performanceData: { score: 92 },
      consoleErrors: [{ message: 'Original console' }], evidenceCoverage: { desktop: true },
      pages: { create: { url: 'https://preview.example.test/', normalizedUrl: 'https://preview.example.test/',
        role: 'entry', position: 0, htmlMetadata: { pageText: 'text '.repeat(1000) },
        performanceData: { score: 89 }, consoleErrors: [{ message: 'Page console' }] } },
      pipelineEvents: { create: { executionId: 'check', traceId: 'trace', attempt: 1, stage: 'checking',
        occurredAt: new Date(), event: 'projection_changed', status: 'completed' } },
    } })
    ids.push(audit.id)
    const task = await prisma.auditExecutionTask.create({ data: { auditId: audit.id, targetKey: 'task:p0:check',
      source: 'EXECUTION', status: 'COMPLETED', workKind: 'check', workState: 'COMPLETED',
      workResult: { data: { example: 'Proof of an earlier result' } } } })
    await prisma.auditVerificationReceipt.create({ data: { auditId: audit.id, targetKey: 'fixture', source: 'DETERMINISTIC',
      taskId: task.id, status: 'COMPLETED', detail: { evidence: true } } })
    return audit.id
  }

  const restore = (id: string, interrupt = false) => claimTransaction(async (tx, restoreReports) => {
    const report = await tx.audit.findUniqueOrThrow({ where: { id }, select: {
      id: true, userId: true, projectId: true, url: true, previewArchive: { select: archiveSelect },
    } })
    await restoreReports([report])
    if (interrupt) throw new Error('Claim interrupted')
  })

  it('keeps verified transport outcomes through compaction without exposing raw URLs to preview readers', async () => {
    const auditId = await seed()
    const pageUrl = 'https://preview.example.test/'
    const task = await prisma.auditExecutionTask.create({ data: { auditId, pageUrl, targetKey: 'task:p0:security',
      source: 'EXECUTION', status: 'COMPLETED', workKind: 'check', workState: 'COMPLETED' } })
    const body = '<script src="http://assets.example.test/app.js?token=private"></script>'
    const collectedAt = new Date().toISOString()
    const document = { url: pageUrl, finalUrl: pageUrl, status: 200, headers: { 'content-type': 'text/html' },
      body, collectedAt, complete: true, reason: null, redirects: [] }
    const context = { audit: { id: auditId, executionSpec: { version: 1, targetUrl: pageUrl,
      environment: 'production', scope: 'SITE', outcomes: [], verificationTarget: null,
      checks: { 'no-https': 1, 'security-certificate-invalid': 1, 'security-mixed-content': 1 } } },
      task: { id: task.id }, input: { pageUrl, position: 0, role: 'primary', primary: true, module: 'security' },
      deadline: Date.now() + 10_000, dependencies: new Map([['http', { workKind: 'http', workState: 'COMPLETED',
        workResult: serializeArtifact('http', { document, metadata: null }) }]]) } as unknown as TaskContext
    const artifact = await evaluatorHandlers.find(handler => handler.kind === 'check')!.evaluate(context)
    const { receipt, flags } = checkArtifactSchema.parse(readArtifact(artifact, 'check').data)
    expect(flags).toMatchObject([{ checkId: 'security-mixed-content' }])
    await prisma.auditVerificationReceipt.create({ data: { auditId, pageUrl, targetKey: 'module:security',
      source: 'DETERMINISTIC', taskId: task.id, status: 'COMPLETED', detail: receipt } })
    const expected = [{ check: 'tls-certificate', result: 'passed' }, { check: 'resource-transport', result: 'attention' }]
    const read = () => readPublicPreviewObservations(prisma, { auditId, pageUrl })
    expect(await read()).toEqual(expected)
    expect(await runPreviewArchives({ now: now(), store })).toMatchObject({ archived: 1 })
    const archive = await prisma.previewArchive.findUniqueOrThrow({ where: { auditId } })
    expect(archive.observations).toEqual([])
    expect(archive.securityObservations).toEqual(expected)
    vi.spyOn(privateArchives, 'read').mockImplementation(store.read)
    await restore(auditId)
    expect(await read()).toEqual(expected)
  })

  it('keeps only the confirmed action and response across compaction and report restoration', async () => {
    const auditId = await seed()
    const pageUrl = 'https://preview.example.test/'
    const url = pageUrl + 'join?token=private'
    const task = await prisma.auditExecutionTask.create({ data: { auditId, pageUrl, targetKey: 'task:discovery',
      source: 'EXECUTION', status: 'PENDING', workKind: 'discovery', workState: 'READY' } })
    const execution = { auditId, taskId: task.id, collectedAt: new Date().toISOString(), checkVersions: { 'broken-internal-links': 1 } }
    const [{ receipt }] = discoveryObservations([{ kind: 'destination', url, sources: [pageUrl],
      confirmFailure: true, actions: [{ pageUrl, action: 'Get started' }] }],
      [{ url, outcome: 'not_found', status: 404, shouldFlagDead: true,
        repeat: { initial: 'not_found', initialStatus: 404, outcome: 'not_found', status: 404 } }], execution)
    await prisma.auditVerificationReceipt.create({ data: { auditId, pageUrl, targetKey: 'module:seo',
      scopeKey: 'page:' + pageUrl + ':public-links:first:batch:0', source: 'DETERMINISTIC',
      taskId: task.id, status: 'COMPLETED', detail: receipt } })
    const read = () => readPublicPreviewObservations(prisma, { auditId, pageUrl })
    expect(await read()).toEqual([])
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { status: 'COMPLETED', workState: 'COMPLETED' } })
    const expected = [{ check: 'link-failure', result: 'attention',
      linkFailure: { action: 'Get started', response: { kind: 'not_found', status: 404 } } }]
    expect(await read()).toEqual(expected)
    expect(await runPreviewArchives({ now: now(), store })).toMatchObject({ archived: 1 })
    const archive = await prisma.previewArchive.findUniqueOrThrow({ where: { auditId } })
    expect(archive.observations).toEqual([])
    const site: SiteRecord = { kind: 'provisional', primaryAuditId: auditId, url: pageUrl, siteId: 'p_preview',
      name: 'Preview', canonicalHost: 'preview.example.test', projectId: null, provisionalSiteId: 'preview', userId: null,
      watchInterval: null, watchNextRunAt: null, watchPausedAt: null, watchLastRunAt: null, watchLastError: null, watchConsecutiveFailures: 0 }
    expect((await loadSiteResultsGate(site, false)).observations).toEqual(expected)
    vi.spyOn(privateArchives, 'read').mockImplementation(store.read)
    await restore(auditId)
    expect(await read()).toEqual(expected)
  })

  it('leaves a ready preview intact until the last worker releases its task', async () => {
    const auditId = await seed()
    await prisma.auditExecutionTask.updateMany({ where: { auditId }, data: { workState: 'RUNNING' } })
    const original = await captureEvidence(prisma, auditId)
    expect(await runPreviewArchives({ now: now(), store })).toMatchObject({ archived: 0, failed: 0 })
    expect(objects.size).toBe(0)
    expect(await captureEvidence(prisma, auditId)).toEqual(original)
    await prisma.auditExecutionTask.updateMany({ where: { auditId }, data: { workState: 'COMPLETED' } })
    expect(await runPreviewArchives({ now: now(), store })).toMatchObject({ archived: 1, failed: 0 })
    expect(await prisma.previewArchive.count({ where: { auditId } })).toBe(1)
  })

  it('restores the exact original evidence atomically and deletes the object only after commit', async () => {
    const id = await seed()
    const original = await captureEvidence(prisma, id)
    vi.spyOn(privateArchives, 'read').mockImplementation(store.read)
    expect(await runPreviewArchives({ now: now(), store })).toMatchObject({ archived: 1 })
    expect(await prisma.auditPage.findFirstOrThrow({ where: { auditId: id } }))
      .toMatchObject({ htmlMetadata: null, performanceData: null, consoleErrors: null })
    expect(await prisma.auditExecutionTask.count({ where: { auditId: id } })).toBe(0)
    expect(await runPreviewArchives({ now: later(), store })).toEqual({ archived: 0, failed: 0, removed: 0 })
    await expect(restore(id, true)).rejects.toThrow('Claim interrupted')
    expect(await prisma.auditExecutionTask.count({ where: { auditId: id } })).toBe(0)
    vi.mocked(privateArchives.read).mockResolvedValueOnce(Buffer.from('invalid'))
    await expect(restore(id)).rejects.toBeInstanceOf(PreviewUnavailable)
    expect(await prisma.previewArchive.count({ where: { auditId: id } })).toBe(1)
    await restore(id)
    expect(await captureEvidence(prisma, id)).toEqual(original)
    expect(objects.size).toBe(1)
    expect(await runPreviewArchives({ now: later(), store })).toMatchObject({ removed: 1 })
    expect(objects.size).toBe(0)
  })

  it('rolls the whole claim back if a referenced page is missing', async () => {
    const id = await seed()
    vi.spyOn(privateArchives, 'read').mockImplementation(store.read)
    expect(await runPreviewArchives({ now: now(), store })).toMatchObject({ archived: 1 })
    await prisma.auditPage.deleteMany({ where: { auditId: id } })
    await expect(restore(id)).rejects.toThrow('Missing preview page')
    expect(await prisma.previewArchive.count({ where: { auditId: id } })).toBe(1)
    expect(await prisma.audit.findUniqueOrThrow({ where: { id } })).toMatchObject({ htmlMetadata: null })
  })

  it('keeps evidence when a write fails, a read is corrupt or evidence changes in flight', async () => {
    const id = await seed()
    const original = await captureEvidence(prisma, id)
    expect(await runPreviewArchives({ now: now(), store: { ...store, put: async () => { throw new Error('offline') } } }))
      .toMatchObject({ failed: 1 })
    expect(await runPreviewArchives({ now: later(), store: { ...store, read: async () => Buffer.from('truncated') } }))
      .toMatchObject({ failed: 1 })
    expect(await captureEvidence(prisma, id)).toEqual(original)
    const changed = { ...store, put: async (key: string, bytes: Buffer) => {
      objects.set(key, bytes)
      await prisma.audit.update({ where: { id }, data: { htmlMetadata: { title: 'Newer' } } })
    } }
    const result = await runPreviewArchives({ now: new Date(+later() + 3_600_000), store: changed })
    expect(result.archived).toBe(0)
    expect(await prisma.auditExecutionTask.count({ where: { auditId: id } })).toBe(1)
    expect(await prisma.audit.findUnique({ where: { id } })).toMatchObject({ htmlMetadata: { title: 'Newer' } })
  })

  it('leaves a report claimed during the upload intact and collects the orphan', async () => {
    const id = await seed()
    const before = await captureEvidence(prisma, id)
    const changed = { ...store, put: async (key: string, bytes: Buffer) => {
      objects.set(key, bytes)
      await prisma.audit.update({ where: { id }, data: { anonymousClaimExpiresAt: null, previewArchiveAfter: null } })
    } }
    expect(await runPreviewArchives({ now: now(), store: changed })).toMatchObject({ archived: 0 })
    expect(await captureEvidence(prisma, id)).toEqual(before)
    expect(await runPreviewArchives({ now: later(), store })).toMatchObject({ removed: 1 })
  })

  it('detaches on expiry and retries an interrupted deletion independently', async () => {
    const id = await seed()
    expect(await runPreviewArchives({ now: now(), store })).toMatchObject({ archived: 1 })
    const expired = new Date(Date.now() + 2 * 86_400_000)
    await runPreviewRetention({ now: expired, removeAssets: async () => {} })
    expect(await prisma.audit.findUnique({ where: { id } })).toBeNull()
    expect(await runPreviewArchives({ now: expired, store: { ...store, remove: async () => { throw new Error('offline') } } }))
      .toMatchObject({ failed: 1 })
    expect(await runPreviewArchives({ now: new Date(+expired + 3600_000), store })).toMatchObject({ removed: 1 })
    expect(objects.size).toBe(0)
  })
})
