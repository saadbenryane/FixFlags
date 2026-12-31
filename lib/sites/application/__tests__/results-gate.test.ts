import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ capacity: vi.fn(), audit: vi.fn(), parent: vi.fn(), receipts: vi.fn() }))
vi.mock('@/lib/billing/product-capacity', () => ({ loadSiteCapacity: mocks.capacity }))
vi.mock('@/lib/db', () => ({ prisma: { audit: { findUnique: mocks.audit, findFirst: mocks.parent }, auditVerificationReceipt: { findMany: mocks.receipts } } }))
import { loadSiteResultsGate, siteResultsGateState } from '../results-gate'
import type { SiteRecord } from '@/lib/sites/types'

const site = { siteId: 'p_visitor', kind: 'provisional', url: 'https://www.example.com/', canonicalHost: 'www.example.com', name: 'Example',
  projectId: null, provisionalSiteId: 'visitor', primaryAuditId: 'audit-1', watchInterval: null, watchNextRunAt: null, watchPausedAt: null,
  watchLastRunAt: null, watchLastError: null, watchConsecutiveFailures: 0, userId: null } satisfies SiteRecord

beforeEach(() => { vi.resetAllMocks(); mocks.receipts.mockResolvedValue([]) })

describe('Site results gate', () => {
  it('only exposes complete, admitted HTTP security evidence and keeps diagnostics private', async () => {
    mocks.audit.mockResolvedValue({ status: 'COMPLETED', url: site.url })
    const execution = { auditId: 'audit-1', taskId: 'security-1', checkVersion: 1, source: 'http',
      collectedAt: '2026-12-30T12:00:00Z', checkVersions: { 'security-certificate-invalid': 1 } }
    const assertion = { key: 'tls-certificate', name: 'Certificate', expected: 'Trusted', observed: 'Private', complete: true, passed: false }
    const receipt = (source = execution, assertions = [assertion]) => ({
      taskId: execution.taskId, targetKey: 'module:security', task: { targetKey: 'task:p0:security' },
      detail: { kind: 'site-module-check', version: 1, module: 'security', passed: false, applicable: true,
        pageUrl: site.url, execution: source, assertions },
    })
    mocks.receipts.mockResolvedValue([receipt()])
    const expected = [{ check: 'tls-certificate', result: 'attention' }]
    expect((await loadSiteResultsGate(site, false)).observations).toEqual(expected)
    for (const row of [receipt({ ...execution, source: 'rendered-dom' }), receipt(execution, [assertion, assertion]),
      receipt(execution, [{ ...assertion, complete: false }]), receipt(execution, [{ ...assertion, key: 'https' }])]) {
      mocks.receipts.mockResolvedValue([row])
      expect((await loadSiteResultsGate(site, false)).observations).toEqual([])
    }
    mocks.audit.mockResolvedValue({ status: 'COMPLETED', url: site.url, previewArchive: { observations: [], securityObservations: expected } })
    expect((await loadSiteResultsGate(site, false)).observations).toEqual(expected)
  })

  it('returns only the stage while a check is queued', async () => {
    mocks.audit.mockResolvedValue({ status: 'QUEUED' })
    expect(await loadSiteResultsGate(site, false)).toEqual({ kind: 'results_gate', siteId: 'p_visitor', host: 'example.com',
      state: 'running', stage: 0, continuation: 'sign_in', startedAt: null, lastActivityAt: null, queued: true,
      observations: [], limitedCoverage: false })
    expect(mocks.receipts).not.toHaveBeenCalled()
  })

  it('uses request time only while queued and never invents a check start from a later event', async () => {
    const createdAt = new Date('2026-12-19T09:00:00Z')
    const startedAt = new Date('2026-12-19T09:04:00Z')
    const occurredAt = new Date('2026-12-19T09:06:00Z')
    mocks.audit.mockResolvedValue({ status: 'QUEUED', createdAt })
    expect((await loadSiteResultsGate(site, false)).startedAt).toBe(createdAt.toISOString())
    mocks.audit.mockResolvedValue({ status: 'COMPLETED', createdAt, startedAt, pipelineEvents: [{ occurredAt }] })
    expect(await loadSiteResultsGate(site, false)).toMatchObject({ startedAt: startedAt.toISOString(), lastActivityAt: occurredAt.toISOString() })
    mocks.audit.mockResolvedValue({ status: 'FAILED', createdAt })
    expect((await loadSiteResultsGate(site, false)).startedAt).toBeNull()
  })

  it.each([null, 'missing-audit'])('stops at an unavailable result when its primary execution is missing (%s)', async primaryAuditId => {
    mocks.audit.mockResolvedValue(null)
    expect(await loadSiteResultsGate({ ...site, primaryAuditId }, false))
      .toMatchObject({ state: 'unavailable', stage: 0, queued: false, observations: [] })
    expect(mocks.receipts).not.toHaveBeenCalled()
  })

  it('projects only complete primary-page assertions from a current public receipt', async () => {
    const pageUrl = 'https://www.example.com/?key=secret'
    mocks.audit.mockResolvedValue({ status: 'CHECKING', url: pageUrl })
    const assertion = { name: 'Name', expected: 'Expected', observed: 'private diagnostic content', complete: true }
    const execution = { auditId: 'audit-1', taskId: 'metadata-1', checkVersion: 1, source: 'rendered-dom', collectedAt: '2026-11-29T12:00:00Z' }
    let metadata = { kind: 'site-module-check', version: 1, module: 'metadata', passed: false, applicable: true, pageUrl,
      complete: false, execution, assertions: [
        { ...assertion, key: 'title-presence', passed: false },
        { ...assertion, key: 'description-presence', passed: false, complete: false },
        { ...assertion, key: 'viewport-presence', passed: true },
        { ...assertion, key: 'language-presence', passed: true },
      ] }
    const receipt = (detail: unknown) => ({ taskId: 'metadata-1', targetKey: 'module:metadata', task: { targetKey: 'task:p0:metadata' }, detail })
    mocks.receipts.mockResolvedValue([receipt(metadata)])
    const view = await loadSiteResultsGate(site, false)
    expect(view.observations).toEqual([{ check: 'title-presence', result: 'attention' }, { check: 'viewport-presence', result: 'passed' }])
    expect(JSON.stringify(view)).not.toMatch(/private\.example|secret|diagnostic content|metadata-1/)
    expect(mocks.receipts).toHaveBeenCalledWith(expect.objectContaining({ take: 5, where: expect.objectContaining({
      auditId: 'audit-1', audit: { userId: null, projectId: null, scanAccessEncrypted: null, auditMode: 'SINGLE', isPublic: false,
        OR: [{ parentId: null }, { parentId: { not: null }, executionSpec: { path: ['publicPreviewRetry'], equals: 'v1' } }] },
      pageUrl, OR: expect.arrayContaining(['check', 'discovery'].map(workKind => expect.objectContaining({
        task: { is: expect.objectContaining({ pageUrl, workKind, workState: 'COMPLETED', status: 'COMPLETED' }) },
      }))),
    }) }))
    metadata = { ...metadata, execution: { ...execution, auditId: 'different-audit' } }
    mocks.receipts.mockResolvedValue([receipt(metadata)])
    expect((await loadSiteResultsGate(site, false)).observations).toEqual([])
    mocks.receipts.mockResolvedValue([receipt({ ...metadata, execution, pageUrl: 'https://www.example.com/other' })])
    expect((await loadSiteResultsGate(site, false)).observations).toEqual([])
  })

  it('only projects the numeric response fact from a qualifying HTTP receipt', async () => {
    const pageUrl = 'https://www.example.com/landing?private=1'
    mocks.audit.mockResolvedValue({ status: 'CHECKING', url: pageUrl })
    const assertion = { key: 'page-response', name: 'Public page response', expected: 'Available',
      observed: 'Private diagnostic content', complete: true, passed: false, pageResponse: { kind: 'http_error', status: 503 } }
    const execution = { auditId: 'audit-1', taskId: 'page-response-1', checkVersion: 1, source: 'http', collectedAt: '2026-11-29T12:00:00Z' }
    const receipt = (assertionDetail: unknown, source = 'http') => ({
      taskId: execution.taskId, targetKey: 'module:page-response', task: { targetKey: 'task:p0:page-response' },
      detail: { kind: 'site-module-check', version: 1, module: 'page-response', passed: false, applicable: true, pageUrl,
        execution: { ...execution, source }, assertions: [assertionDetail] },
    })
    mocks.receipts.mockResolvedValue([receipt(assertion)])
    const view = await loadSiteResultsGate(site, false)
    expect(view.observations).toEqual([{ check: 'page-response', result: 'attention', pageResponse: { kind: 'http_error', status: 503 } }])
    expect(JSON.stringify(view)).not.toMatch(/private=1|Private diagnostic content|page-response-1/)
    mocks.receipts.mockResolvedValue([receipt({ ...assertion, complete: false })])
    expect((await loadSiteResultsGate(site, false)).observations).toEqual([])
    mocks.receipts.mockResolvedValue([receipt({ ...assertion, pageResponse: undefined })])
    expect((await loadSiteResultsGate(site, false)).observations).toEqual([{ check: 'page-response', result: 'attention' }])
    mocks.receipts.mockResolvedValue([receipt(assertion, 'rendered-dom')])
    expect((await loadSiteResultsGate(site, false)).observations).toEqual([{ check: 'page-response', result: 'attention' }])
  })

  it('offers recovery for the failed private root and keeps repeat failures terminal', async () => {
    const audit = { url: site.url, status: 'FAILED', parentId: null, userId: null, projectId: null,
      scanAccessEncrypted: null, auditMode: 'SINGLE', isPublic: false }
    mocks.audit.mockResolvedValueOnce(audit).mockResolvedValueOnce({ ...audit, parentId: 'original' })
    expect(await loadSiteResultsGate(site, false)).toMatchObject({ retryAuditId: 'audit-1', state: 'failed' })
    expect(await loadSiteResultsGate(site, false)).not.toHaveProperty('retryAuditId')
  })

  it('keeps read access separate from the signed save proof and available website capacity', async () => {
    mocks.audit.mockResolvedValue({ status: 'COMPLETED', parentId: 'original' })
    const viewer = { userId: 'viewer-id', anonAuditIds: ['audit-1'] }
    expect((await loadSiteResultsGate(site, false)).continuation).toBe('sign_in')
    const expired = await loadSiteResultsGate(site, { ...viewer, anonAuditIds: ['another'] })
    expect(expired.continuation).toBe('preview_only')
    const unsigned = { userId: null, anonAuditIds: [] }
    mocks.audit.mockResolvedValueOnce({ status: 'FAILED', parentId: null, userId: null, projectId: null,
      scanAccessEncrypted: null, auditMode: 'SINGLE', isPublic: false })
    const readable = await loadSiteResultsGate(site, unsigned)
    expect(readable.continuation).toBe('preview_only')
    expect(readable).not.toHaveProperty('retryAuditId')
    expect((await loadSiteResultsGate(site, { ...unsigned, anonAuditIds: ['audit-1'] })).continuation).toBe('sign_in')
    expect(mocks.capacity).not.toHaveBeenCalled()
    mocks.capacity.mockResolvedValueOnce({ atLimit: true }).mockResolvedValue({ atLimit: false })
    const full = await loadSiteResultsGate(site, viewer)
    expect(full).toMatchObject({ state: 'ready', continuation: 'at_capacity' })
    expect(JSON.stringify(full)).not.toMatch(/viewer-id|audit-1/)
    expect(mocks.capacity).toHaveBeenCalledWith(viewer.userId)
    expect((await loadSiteResultsGate(site, viewer)).continuation).toBe('claim')
    expect((await loadSiteResultsGate(site, { ...viewer, anonAuditIds: ['original'] })).continuation).toBe('claim')
  })

  it.each([
    { auditStatus: 'COMPLETED', state: 'ready', reportCompleteness: 'PARTIAL', descriptionConfirmed: true, limitedCoverage: false },
    { auditStatus: 'COMPLETED', state: 'ready', reportCompleteness: 'FULL', descriptionConfirmed: false, limitedCoverage: true },
    { auditStatus: 'FAILED', state: 'failed', reportCompleteness: 'PARTIAL', descriptionConfirmed: true, limitedCoverage: false },
  ])('uses the visible receipts to assess coverage for $auditStatus and $reportCompleteness', async ({
    auditStatus, state, reportCompleteness, descriptionConfirmed, limitedCoverage,
  }) => {
    mocks.audit.mockResolvedValue({ url: site.url, status: auditStatus, reportCompleteness })
    function receipt(module: 'page-response' | 'metadata' | 'security', checks: Array<{ key: string; complete: boolean }>) {
      const taskId = `${module}-task`
      return { taskId, targetKey: `module:${module}`, task: { targetKey: `task:p0:${module}` },
        detail: { kind: 'site-module-check', version: 1, module, applicable: true, passed: false, pageUrl: site.url,
          execution: { auditId: 'audit-1', taskId, checkVersion: 1, source: module === 'metadata' ? 'rendered-dom' : 'http',
            ...(module === 'security' ? { checkVersions: { 'no-https': 1 } } : {}), collectedAt: '2026-12-02T02:51:52Z' },
          assertions: checks.map(check => ({ ...check, name: check.key, expected: 'Expected', observed: 'Observed',
            passed: check.key !== 'title-presence' && check.key !== 'https', ...(check.key === 'page-response' ? { pageResponseQualified: true } : {}) })) } }
    }
    mocks.receipts.mockResolvedValue([
      receipt('security', [{ key: 'https', complete: true }]),
      receipt('page-response', [{ key: 'page-response', complete: true }]),
      receipt('metadata', [{ key: 'title-presence', complete: true }, { key: 'description-presence', complete: descriptionConfirmed },
        { key: 'viewport-presence', complete: true }]),
    ])
    const view = await loadSiteResultsGate(site, false)
    expect(view).toMatchObject({ state, limitedCoverage })
    expect(view.observations).toContainEqual({ check: 'title-presence', result: 'attention' })
    expect(view.observations.some(row => row.check === 'description-presence')).toBe(descriptionConfirmed)
    expect(view.observations.some(row => row.check === 'indexing-directive')).toBe(false)
  })

  it('dates activity from a durable projection notice, independently of background audit writes', async () => {
    mocks.audit.mockResolvedValue({ status: 'CHECKING', createdAt: new Date('2026-11-12T10:00:00Z'),
      startedAt: new Date('2026-11-12T10:01:00Z'), updatedAt: new Date('2026-11-12T11:00:00Z'),
      pipelineEvents: [{ occurredAt: new Date('2026-11-12T10:02:00Z') }] })
    expect(await loadSiteResultsGate(site, false)).toMatchObject({ startedAt: '2026-11-12T10:01:00.000Z', lastActivityAt: '2026-11-12T10:02:00.000Z' })
  })

  it('maps every status to running, ready or failed', () => {
    expect(['QUEUED', 'CAPTURING', 'CHECKING', 'JUDGING', 'FINALIZING'].map(siteResultsGateState)).toEqual(Array(5).fill('running'))
    expect([undefined, null, 'unrecognized'].map(siteResultsGateState)).toEqual(Array(3).fill('unavailable'))
    expect(siteResultsGateState('COMPLETED')).toBe('ready')
    expect(siteResultsGateState('FAILED')).toBe('failed')
  })
})

it.each([{ userId: 'owner' }, { projectId: 'project' }])('stops projecting preview data when a check moves to an account', async ownership => {
  mocks.audit.mockResolvedValue({ ...ownership, url: site.url, status: 'COMPLETED', createdAt: new Date() })
  expect(await loadSiteResultsGate(site, false)).toEqual({
    kind: 'results_gate', siteId: site.siteId, host: 'example.com', state: 'saved', stage: 0,
    observations: [], limitedCoverage: false, continuation: 'sign_in',
  })
  expect(mocks.receipts).not.toHaveBeenCalled()
})

it('reads a private retry and its original from compact evidence without exposing either URL or parent identifier', async () => {
  const url = 'https://example.com/?token=private'
  const original = { kind: 'http_error', status: 503 }
  const archived = (pageResponse: object, result: string) => ({ observations: [{ check: 'page-response', result, pageResponse }] })
  const child = { url, status: 'COMPLETED', parentId: 'initial-report', startedAt: new Date('2026-12-19T10:00:00Z'),
    previewArchive: archived({ kind: 'success', status: 200 }, 'passed') }
  mocks.audit.mockResolvedValue(child)
  mocks.parent.mockResolvedValueOnce({ url, startedAt: new Date('2026-12-19T09:00:00Z'), previewArchive: archived(original, 'attention') })
  const view = await loadSiteResultsGate(site, false)
  expect(view.previousPage).toEqual({ startedAt: '2026-12-19T09:00:00.000Z', response: original })
  expect(JSON.stringify(view)).not.toMatch(/token|initial-report/)
  const privatePage = { url, userId: null, projectId: null, scanAccessEncrypted: null, auditMode: 'SINGLE', isPublic: false }
  expect(mocks.parent).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
    ...privatePage, id: 'initial-report', parentId: null, startedAt: { lt: child.startedAt },
    monitoringAudits: { some: { ...privatePage, id: site.primaryAuditId, executionSpec: { path: ['publicPreviewRetry'], equals: 'v1' } } },
  }) }))
  expect(mocks.receipts).not.toHaveBeenCalled()
  expect(await loadSiteResultsGate(site, false)).not.toHaveProperty('previousPage')
  mocks.audit.mockResolvedValue({ ...child, status: 'CHECKING' })
  expect(await loadSiteResultsGate(site, false)).not.toHaveProperty('previousPage')
  expect(mocks.parent).toHaveBeenCalledTimes(2)
})
