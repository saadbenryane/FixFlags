import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { prisma } from '@/lib/db'
import { preparePublishedSiteAssessment } from '@/lib/sites/application/recorded-assessment'
import { runFreeHistoryRetention } from '../free-history-retention'
import { FLAG_COMPARISON_TARGET } from '../flag-comparison'

const database = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip

database('private free history on a disposable database', () => {
  beforeAll(() => {
    const db = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(db.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(db.pathname))
      throw new Error('Requires a disposable execution database')
  })
  const url = 'https://example.test/'
  const spec = { version: 1, engine: 'progressive-v1', targetUrl: url, environment: 'production', scope: 'SITE',
    checks: { 'lcp-poor': 1 }, outcomes: [], verificationTarget: null }
  async function seed() {
    const user = await prisma.user.create({ data: { email: randomUUID() + '@example.test' } })
    onTestFinished(async () => {
      await prisma.audit.deleteMany({ where: { userId: user.id } })
      await prisma.user.delete({ where: { id: user.id } })
    })
    const site = await prisma.project.create({ data: { userId: user.id, url, canonicalHost: 'example.test', name: 'Retention' } })
    const audits = []
    for (const days of [45, 42, 36, 32, 20]) {
      const checkedAt = new Date(Date.now() - days * 86_400_000)
      const { id } = await prisma.audit.create({ data: { projectId: site.id, userId: user.id, url, executionSpec: spec,
        includeAi: false, status: 'COMPLETED', isPublic: false, planAtAdmission: 'FREE', createdAt: checkedAt, completedAt: checkedAt } })
      audits.push(id)
      const comparison = { kind: 'flag-comparison', version: 1, auditId: id, parentAuditId: null,
        summary: { fixed: [], unchanged: [], newIssues: [], regressed: [], inconclusive: [] } }
      const siteAssessment = await preparePublishedSiteAssessment(id, comparison)
      await prisma.auditVerificationReceipt.create({ data: { auditId: id, targetKey: FLAG_COMPARISON_TARGET,
        status: 'COMPLETED', source: 'PROJECTION', detail: { ...comparison, siteAssessment } } })
      for (const key of ['captures','check','browser']) {
        const task = await prisma.auditExecutionTask.create({ data: { auditId: id, targetKey: 'task:' + key,
          workKind: key, workState: 'COMPLETED', source: 'EXECUTION', status: 'COMPLETED' } })
        if (key !== 'captures') await prisma.auditVerificationReceipt.create({ data: { auditId: id, taskId: task.id,
          targetKey: key === 'check' ? 'module:seo' : 'observation:page', source: 'DETERMINISTIC', status: 'COMPLETED' } })
      }
    }
    return { user, audits }
  }

  it('retains the original publication, captures and dependencies and never touches the latest two', async () => {
    const { audits } = await seed()
    await prisma.shareLink.create({ data: { token: randomUUID(), auditId: audits[0] } })
    await prisma.audit.update({ where: { id: audits[1] }, data: { planAtAdmission: 'TEAM' } })
    const original = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: audits[2], targetKey: FLAG_COMPARISON_TARGET } })
    expect(await runFreeHistoryRetention()).toEqual({ summaries: 1, tasks: 1, receipts: 1, failed: 0 })
    expect(await prisma.auditVerificationReceipt.findUnique({ where: { id: original.id } })).toEqual(original)
    expect(await prisma.auditExecutionTask.count({ where: { auditId: { in: audits } } })).toBe(14)
    expect(await prisma.audit.count({ where: { id: { in: audits }, executionHistoryPrunedAt: null } })).toBe(4)
    expect(await prisma.auditExecutionTask.count({ where: { auditId: audits[2], workKind: 'check' } })).toBe(0)
    expect(await runFreeHistoryRetention()).toMatchObject({ summaries: 0 })
  })

  it('protects Flag sources and repair evidence even when a different module is retired', async () => {
    const { audits } = await seed()
    const auditId = audits[0]
    const flag = await prisma.flag.create({ data: { auditId, checkId: 'lcp-poor', pageUrl: url,
      source: 'DETERMINISTIC', rubric: 'EXPERIENCE', severity: 'IMPORTANT', confidence: 1,
      problem: 'Slow content', evidence: '3 seconds', whyItMatters: 'Visitors wait', fix: 'Optimize image', position: 1 } })
    const task = await prisma.auditExecutionTask.create({ data: { auditId, targetKey: 'task:performance',
      workKind: 'check', workState: 'COMPLETED', source: 'EXECUTION', status: 'COMPLETED' } })
    const receipt = await prisma.auditVerificationReceipt.create({ data: { auditId, taskId: task.id,
      targetKey: 'module:performance', source: 'DETERMINISTIC', status: 'COMPLETED' } })
    await prisma.flag.update({ where: { id: flag.id }, data: { status: 'FIXED', resolvedInId: audits[1] } })
    // A recently completed check can be superseded without becoming eligible yet.
    await prisma.audit.update({ where: { id: audits[2] }, data: { completedAt: new Date() } })
    expect(await runFreeHistoryRetention()).toEqual({ summaries: 1, tasks: 1, receipts: 1, failed: 0 })
    expect(await prisma.auditVerificationReceipt.findUnique({ where: { id: receipt.id } })).toEqual(receipt)
    expect(await prisma.auditExecutionTask.findUnique({ where: { id: task.id } })).toEqual(task)
    expect(await prisma.audit.count({ where: { id: { in: audits.slice(1) }, executionHistoryPrunedAt: null } })).toBe(4)
  })

  it('protects upgraded accounts, active tasks, invalid publications and public reports', async () => {
    const { user, audits } = await seed()
    await prisma.user.update({ where: { id: user.id }, data: { plan: 'BUILDER' } })
    expect(await runFreeHistoryRetention()).toMatchObject({ summaries: 0 })
    await prisma.user.update({ where: { id: user.id }, data: { plan: 'FREE' } })
    await prisma.audit.update({ where: { id: audits[0] }, data: { isPublic: true } })
    await prisma.auditExecutionTask.updateMany({ where: { auditId: audits[1] }, data: { workState: 'RUNNING' } })
    await prisma.auditVerificationReceipt.updateMany({ where: { auditId: audits[2], targetKey: FLAG_COMPARISON_TARGET },
      data: { detail: { siteAssessment: {} } } })
    expect(await runFreeHistoryRetention()).toEqual({ summaries: 0, tasks: 0, receipts: 0, failed: 1 })
    expect(await prisma.auditExecutionTask.count({ where: { auditId: { in: audits } } })).toBe(15)
  })
})
