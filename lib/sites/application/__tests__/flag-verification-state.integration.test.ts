import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { loadCurrentFlagVerifications, loadSiteFlagVerification } from '../flag-verification-state'
import { loadSiteRecord } from '@/lib/sites/ensure-site'
import { loadSiteFlagDetail, loadSiteFlags } from '@/lib/sites/flags'
import { getOwnedRun } from '../run-queries'

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip
run('current admitted Flag verification', () => {
  let ownerId: string, projectId: string, sourceId: string, flagId: string, improvementId: string
  const observedAt = new Date('2026-11-01T00:00:00Z')
  beforeEach(async () => {
    const database = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname))
      throw new Error('Use the disposable execution verifier')
    ownerId = 'verification-state-' + randomUUID()
    await prisma.user.create({ data: { id: ownerId, email: ownerId + '@example.test' } })
    projectId = (await prisma.project.create({ data: { userId: ownerId, canonicalHost: 'example.com', url: 'https://example.com/', name: 'Verification state' } })).id
    sourceId = (await prisma.audit.create({ data: { userId: ownerId, projectId, url: 'https://example.com/', status: 'COMPLETED', completedAt: observedAt } })).id
    flagId = (await prisma.flag.create({ data: { auditId: sourceId, checkId: 'title-missing', fingerprint: 'title',
      source: 'DETERMINISTIC', rubric: 'REACH', severity: 'IMPORTANT', problem: 'Page title is missing', evidence: 'The captured title is empty.',
      whyItMatters: 'The page is difficult to identify.', fix: 'Add a descriptive title.', pageUrl: 'https://example.com/', confidence: 1, position: 0,
      createdAt: observedAt } })).id
    improvementId = (await prisma.improvement.create({ data: { projectId, fingerprint: 'title', title: 'Page title is missing',
      judgment: 'The title is empty.', expectedBenefit: 'Identify the page.', recommendedChange: 'Add its title.', successCondition: 'A title is captured.',
      status: 'READY_TO_VERIFY', occurrences: { create: { auditId: sourceId, flagId, kind: 'OBSERVED', createdAt: observedAt } } } })).id
  })
  afterEach(async () => { vi.restoreAllMocks(); await prisma.user.deleteMany({ where: { id: ownerId } }) })
  const targets = () => [{ id: flagId, auditId: sourceId, improvementId, createdAt: observedAt }]
  async function check(createdAt = new Date('2026-11-02T00:00:00Z'), parentId = sourceId,
    scope: { sourceFlagIds?: string[]; handoffReference?: string } = {}) {
    const audit = await prisma.audit.create({ data: { userId: ownerId, projectId, parentId, url: 'https://example.com/', status: 'CHECKING', createdAt } })
    const attempt = await prisma.improvementAttempt.create({ data: { improvementId, sourceAuditId: sourceId, sourceFlagIds: [flagId],
      builder: 'CUSTOM', verificationAuditId: audit.id, handoffReference: 'flag:' + flagId, createdAt: observedAt, ...scope } })
    return { audit, attempt }
  }

  it('reads the exact admitted check through the visible Flag ID and its captured source ID', async () => {
    const { audit } = await check()
    const site = (await loadSiteRecord(projectId))!
    const expected = await loadSiteFlagVerification(site, flagId, audit.id)
    expect(expected).toMatchObject({ auditId: audit.id, verifying: true })
    expect(await loadSiteFlagVerification(site, improvementId, audit.id)).toEqual(expected)
    await check(new Date('2026-11-03T00:00:00Z'))
    const laterSource = await prisma.audit.create({ data: { userId: ownerId, projectId, url: 'https://example.com/' } })
    const laterFlag = await prisma.flag.create({ data: { auditId: laterSource.id, source: 'DETERMINISTIC', rubric: 'REACH', severity: 'IMPORTANT',
      problem: 'Page title is missing', evidence: 'Later observation', whyItMatters: '', fix: '', confidence: 1, position: 0 } })
    await prisma.improvementOccurrence.create({ data: { improvementId, auditId: laterSource.id, flagId: laterFlag.id, kind: 'REGRESSED' } })
    expect(await loadSiteFlagVerification(site, improvementId, audit.id)).toEqual(expected)
    const legacy = await check(new Date('2026-11-04T00:00:00Z'), sourceId, { sourceFlagIds: [] })
    expect(await loadSiteFlagVerification(site, improvementId, legacy.audit.id))
      .toEqual(await loadSiteFlagVerification(site, flagId, legacy.audit.id))
    const unrelated = await check(new Date('2026-11-05T00:00:00Z'), sourceId, { sourceFlagIds: [], handoffReference: 'flag:unrelated' })
    expect(await loadSiteFlagVerification(site, improvementId, unrelated.audit.id)).toBeNull()
  })

  it('keeps visible Flag aliases bound to the original source, Site, owner and admitted parent', async () => {
    const { audit } = await check()
    const site = (await loadSiteRecord(projectId))!
    expect(await loadSiteFlagVerification(site, improvementId, audit.id)).toMatchObject({ auditId: audit.id })
    const foreignProject = await prisma.project.create({ data: { userId: ownerId, canonicalHost: 'other.example', url: 'https://other.example/', name: 'Other Site' } })
    expect(await loadSiteFlagVerification((await loadSiteRecord(foreignProject.id))!, improvementId, audit.id)).toBeNull()
    await expect(loadSiteFlagVerification({ ...site, userId: 'other-owner' }, improvementId, audit.id)).rejects.toThrow('Site not found')
    expect(await loadSiteFlagVerification(site, improvementId, sourceId)).toBeNull()
    const wrongFlags = await check(new Date('2026-11-03T00:00:00Z'), sourceId, { sourceFlagIds: ['unrelated'] })
    expect(await loadSiteFlagVerification(site, improvementId, wrongFlags.audit.id)).toBeNull()
    const later = await prisma.audit.create({ data: { userId: ownerId, projectId, url: 'https://example.com/' } })
    const wrongParent = await check(new Date('2026-11-04T00:00:00Z'), later.id)
    expect(await loadSiteFlagVerification(site, improvementId, wrongParent.audit.id)).toBeNull()
  })

  it('keeps an admitted check visible beyond twelve newer copied tasks and retains the display history', async () => {
    const { audit, attempt } = await check()
    await prisma.improvementAttempt.createMany({ data: Array.from({ length: 20 }, (_, index) => ({ improvementId, sourceAuditId: sourceId,
      sourceFlagIds: [flagId], builder: 'CUSTOM', createdAt: new Date(observedAt.getTime() + 60_000 + index) })) })
    const site = (await loadSiteRecord(projectId))!
    expect(await loadSiteFlags(site)).toMatchObject([{ sourceFlagId: flagId, verificationState: 'verifying' }])
    const detail = (await loadSiteFlagDetail(site, flagId))!
    expect(detail).toMatchObject({ verifying: true, verificationState: 'verifying' })
    expect(detail.attempts).toHaveLength(12)
    expect(detail.attempts.some(row => row.id === attempt.id)).toBe(false)
    await prisma.audit.update({ where: { id: audit.id }, data: { status: 'COMPLETED', completedAt: new Date('2026-11-02T00:01:00Z') } })
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: { outcome: 'UNCHANGED', comparable: true, verificationReason: 'native_failure' } })
    expect(await loadSiteFlagDetail(site, flagId)).toMatchObject({ verifying: false, verificationFeedback: { result: 'still_open' } })
    const recurrence = await prisma.audit.create({ data: { userId: ownerId, projectId, url: 'https://example.com/' } })
    const original = await prisma.flag.findUniqueOrThrow({ where: { id: flagId } })
    const laterFlag = await prisma.flag.create({ data: { auditId: recurrence.id, checkId: original.checkId,
      source: original.source, rubric: original.rubric, severity: original.severity, problem: original.problem,
      evidence: original.evidence, whyItMatters: original.whyItMatters, fix: original.fix, pageUrl: original.pageUrl,
      confidence: 1, position: 0, createdAt: new Date('2026-11-03T00:00:00Z') } })
    await prisma.improvementOccurrence.create({ data: { improvementId, auditId: recurrence.id, flagId: laterFlag.id,
      kind: 'REGRESSED', createdAt: laterFlag.createdAt } })
    expect(await loadSiteFlagDetail(site, flagId)).toMatchObject({ latestOccurrenceAt: observedAt.toISOString(),
      verificationFeedback: { result: 'still_open' } })
    expect(await prisma.improvementAttempt.count({ where: { improvementId } })).toBe(21)
  })

  it('shows the settled result on its exact new occurrence without lending it to a sibling', async () => {
    const { audit, attempt } = await check()
    const completedAt = new Date('2026-11-02T00:01:00Z')
    await prisma.audit.update({ where: { id: audit.id }, data: { status: 'COMPLETED', completedAt } })
    const createdAt = new Date(completedAt.getTime() + 500)
    const targets = []
    for (const position of [0, 1]) {
      const next = await prisma.flag.create({ data: { auditId: audit.id, checkId: 'title-missing', source: 'DETERMINISTIC',
        rubric: 'REACH', severity: 'IMPORTANT', problem: 'Page title is missing', evidence: 'No title',
        whyItMatters: 'Find this page', fix: 'Add a title', confidence: 1, position, createdAt } })
      await prisma.improvementOccurrence.create({ data: { improvementId, flagId: next.id, auditId: audit.id, kind: 'CONFIRMED', createdAt } })
      targets.push({ id: next.id, improvementId, auditId: audit.id, createdAt })
    }
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: {
      outcome: 'UNCHANGED', comparable: true, evidenceReference: {
        beforeAuditId: sourceId, beforeFlagId: flagId, afterAuditId: audit.id, afterFlagId: targets[0].id,
      },
    } })
    const current = await loadCurrentFlagVerifications(projectId, targets)
    expect(current.get(targets[0].id)?.feedback).toEqual({ result: 'still_open', checkedAt: completedAt.toISOString() })
    expect(current.has(targets[1].id)).toBe(false)
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: { comparable: false } })
    expect((await loadCurrentFlagVerifications(projectId, targets)).size).toBe(0)
  })

  it('orders actual checks independently of when their repair drafts were created', async () => {
    const earlier = await check(new Date('2026-11-02T00:00:00Z'))
    await prisma.audit.update({ where: { id: earlier.audit.id }, data: { status: 'FAILED', completedAt: new Date('2026-11-02T00:01:00Z') } })
    const later = await check(new Date('2026-11-03T00:00:00Z'))
    await prisma.improvementAttempt.update({ where: { id: later.attempt.id }, data: { createdAt: new Date('2026-10-31T00:00:00Z') } })
    expect((await loadCurrentFlagVerifications(projectId, targets())).get(flagId)).toEqual({ auditId: later.audit.id, verifying: true, feedback: null })
    await prisma.audit.update({ where: { id: later.audit.id }, data: { status: 'FAILED', completedAt: new Date('2026-11-03T00:01:00Z') } })
    expect((await loadCurrentFlagVerifications(projectId, targets())).get(flagId))
      .toMatchObject({ verifying: false, feedback: { result: 'could_not_verify', checkedAt: '2026-11-03T00:01:00.000Z' } })
  })

  it('follows an exact repair after collection and after newer checks arrive', async () => {
    const { audit, attempt } = await check()
    const site = (await loadSiteRecord(projectId))!
    const read = () => loadSiteFlagVerification(site, flagId, audit.id)
    expect(await read()).toMatchObject({ auditId: audit.id, verifying: true })
    const completedAt = new Date('2026-11-02T00:01:00Z')
    await prisma.audit.update({ where: { id: audit.id }, data: { status: 'COMPLETED', completedAt } })
    const task = await prisma.auditExecutionTask.create({ data: { auditId: audit.id, targetKey: 'task:finalize',
      source: 'SYSTEM', status: 'RUNNING', workKind: 'finalize', workState: 'RUNNING' } })
    expect(await read()).toMatchObject({ verifying: true })
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: { outcome: 'UNCHANGED', comparable: true } })
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { status: 'COMPLETED', workState: 'COMPLETED' } })
    const newer = await check(new Date('2026-11-03T00:00:00Z'))
    const detail = await loadSiteFlagDetail(site, flagId)
    expect(detail).toMatchObject({ verifying: true, activeVerificationAuditId: newer.audit.id })
    expect(detail?.attempts.find(item => item.id === attempt.id)?.checkedAt).toBe(completedAt.toISOString())
    expect(detail?.attempts.find(item => item.id === newer.attempt.id)?.checkedAt).toBeNull()
    expect(await read()).toMatchObject({ auditId: audit.id, verifying: false })
    expect(await loadSiteFlagVerification(site, flagId, sourceId)).toBeNull()
    expect(await loadSiteFlagVerification(site, 'unrelated-flag', audit.id)).toBeNull()
    await expect(loadSiteFlagVerification({ ...site, userId: 'other-owner' }, flagId, audit.id)).rejects.toThrow('Site not found')
  })

  it('keeps pending finalization active and refuses unrelated parents, later occurrences and foreign Sites', async () => {
    const { audit } = await check()
    await prisma.audit.update({ where: { id: audit.id }, data: { status: 'COMPLETED', completedAt: new Date('2026-11-02T00:01:00Z') } })
    const finalizer = await prisma.auditExecutionTask.create({ data: { auditId: audit.id, targetKey: 'task:finalize', source: 'EXECUTION',
      workKind: 'finalize', workState: 'RETRY_WAIT', status: 'FAILED' } })
    expect((await loadCurrentFlagVerifications(projectId, targets())).get(flagId)?.verifying).toBe(true)
    await prisma.auditExecutionTask.update({ where: { id: finalizer.id }, data: { workState: 'COMPLETED', status: 'COMPLETED' } })
    expect((await loadCurrentFlagVerifications(projectId, targets())).get(flagId)?.verifying).toBe(false)
    const laterSource = await prisma.audit.create({ data: { userId: ownerId, projectId, url: 'https://example.com/' } })
    await prisma.audit.update({ where: { id: audit.id }, data: { parentId: laterSource.id, status: 'CHECKING' } })
    expect(await loadCurrentFlagVerifications(projectId, targets())).toEqual(new Map())
    await prisma.audit.update({ where: { id: audit.id }, data: { parentId: sourceId } })
    expect(await loadCurrentFlagVerifications('foreign-site', targets())).toEqual(new Map())
    expect(await loadCurrentFlagVerifications(projectId, [{ ...targets()[0], id: 'later-flag' }])).toEqual(new Map())
  })

  it.each(['IMPROVED', 'INCONCLUSIVE'] as const)('keeps the run and Flag pending until the exact %s comparison settles', async outcome => {
    const { audit, attempt } = await check()
    const target = { kind: 'DIAGNOSTIC', attemptId: attempt.id, parentAuditId: sourceId,
      checkId: 'title-missing', pageUrl: 'https://example.com/' }
    const spec = { version: 1, engine: 'progressive-v1', scope: 'DIAGNOSTIC', targetUrl: target.pageUrl,
      environment: 'production', checks: { 'title-missing': 1 }, outcomes: [], verificationTarget: target }
    await prisma.audit.update({ where: { id: audit.id }, data: { status: 'COMPLETED', completedAt: new Date(), executionSpec: spec } })
    const request = await prisma.runRequest.create({ data: { projectId, requestedByUserId: ownerId, auditId: audit.id,
      source: 'WEB', status: 'COMPLETED', completedAt: new Date(), idempotencyKey: randomUUID(), executionSpec: spec } })
    const finalizer = await prisma.auditExecutionTask.create({ data: { auditId: audit.id, targetKey: 'task:finalize', source: 'EXECUTION',
      workKind: 'finalize', workState: 'RETRY_WAIT', status: 'FAILED' } })
    expect(await getOwnedRun(ownerId, request.id, projectId)).toMatchObject({ status: 'RUNNING', result: null,
      summary: null, completionState: 'PENDING', completedAt: null })
    expect((await loadCurrentFlagVerifications(projectId, targets())).get(flagId)?.verifying).toBe(true)
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: { outcome, comparable: outcome === 'IMPROVED',
      evidenceReference: { beforeAuditId: sourceId, afterAuditId: audit.id } } })
    await prisma.auditExecutionTask.update({ where: { id: finalizer.id }, data: { workState: 'COMPLETED', status: 'COMPLETED' } })
    expect(await getOwnedRun(ownerId, request.id, projectId)).toMatchObject({ status: 'COMPLETED',
      result: outcome === 'IMPROVED' ? 'CLEAR' : 'COULD_NOT_VERIFY', completionState: outcome === 'IMPROVED' ? 'FULL' : 'PARTIAL' })
    expect(await getOwnedRun(ownerId, request.id)).toEqual(await getOwnedRun(ownerId, request.id, projectId))
    expect((await loadCurrentFlagVerifications(projectId, targets())).get(flagId)?.verifying).toBe(false)
  })

  it('reads only scalar current state beside a large immutable comparison snapshot', async () => {
    const { attempt } = await check()
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: { sourceObservations: { recorded: 'x'.repeat(2_000_000) } } })
    const read = vi.fn(prisma.$queryRaw.bind(prisma))
    expect((await loadCurrentFlagVerifications(projectId, targets(), { $queryRaw: read } as Pick<typeof prisma, '$queryRaw'>)).get(flagId)?.verifying).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(await read.mock.results[0].value))).toBeLessThan(2000)
    expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).toMatchObject({ sourceObservations: { recorded: expect.any(String) } })
  })

  it('recognizes grouped captures from different source Audits without expanding a legacy single-Flag handoff', async () => {
    const { attempt } = await check()
    const peerSource = await prisma.audit.create({ data: { userId: ownerId, projectId, url: 'https://example.com/pricing' } })
    const original = await prisma.flag.findUniqueOrThrow({ where: { id: flagId } })
    const peer = await prisma.flag.create({ data: { auditId: peerSource.id, checkId: original.checkId,
      source: original.source, rubric: original.rubric, severity: original.severity, problem: original.problem,
      evidence: original.evidence, whyItMatters: original.whyItMatters, fix: original.fix, pageUrl: peerSource.url,
      confidence: 1, position: 0 } })
    const sameSourcePeer = await prisma.flag.create({ data: { auditId: sourceId, checkId: 'description-missing',
      source: original.source, rubric: original.rubric, severity: original.severity, problem: 'Description is missing',
      evidence: 'No description was captured.', whyItMatters: 'Identify the page.', fix: 'Add the description.', pageUrl: original.pageUrl,
      confidence: 1, position: 1 } })
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: { sourceFlagIds: [flagId, peer.id] } })
    const selected = [...targets(), { id: peer.id, auditId: peerSource.id, improvementId },
      { id: sameSourcePeer.id, auditId: sourceId, improvementId }]
    const grouped = await loadCurrentFlagVerifications(projectId, selected)
    expect([...grouped.keys()].sort()).toEqual([flagId, peer.id].sort())
    expect([...grouped.values()].every(value => value.verifying)).toBe(true)
    await prisma.improvementAttempt.update({ where: { id: attempt.id }, data: { sourceFlagIds: [] } })
    expect([...(await loadCurrentFlagVerifications(projectId, selected)).keys()]).toEqual([flagId])
  })
})
