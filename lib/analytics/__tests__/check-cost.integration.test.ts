import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'
import { loadCheckCostSummary } from '../check-cost'

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip

run('physical check cost cohorts', () => {
  it('attributes physical checks to their original admission inside the period', async () => {
    const database = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname))
      throw new Error('Use the disposable execution verifier')
    const userId = randomUUID()
    const url = 'https://cost-cohorts.example/'
    const since = new Date('2091-11-25T00:00:00Z')
    const until = new Date('2091-12-25T00:00:00Z')
    await prisma.user.create({ data: { id: userId, email: `${userId}@cost-cohorts.example` } })
    const site = await prisma.project.create({ data: { userId, url, canonicalHost: 'cost-cohorts.example', name: 'Cost cohort' } })
    const peer = await prisma.project.create({ data: { userId, url: 'https://peer.example/', canonicalHost: 'peer.example', name: 'Peer' } })
    const owned = { userId, projectId: site.id }
    const auditIds: string[] = []
    async function record(data: Omit<Parameters<typeof prisma.audit.create>[0]['data'], 'url' | 'createdAt'>,
      estimate: number | null, pricingBasis: 'CONFIGURED_ESTIMATE' | 'LEGACY_ESTIMATE' = 'CONFIGURED_ESTIMATE') {
      const audit = await prisma.audit.create({ data: { url, createdAt: since, status: 'COMPLETED', source: 'DASHBOARD', ...data } })
      auditIds.push(audit.id)
      if (estimate !== null) await prisma.auditRunCost.create({ data: { auditId: audit.id, durationMs: 10, estimatedCostUsd: estimate, pricingBasis,
        ...(pricingBasis === 'CONFIGURED_ESTIMATE' ? { browserCapacityMs: 10, browserCapacityComplete: true } : {}) } })
      return audit.id
    }
    const spec = (scope: 'SITE' | 'OUTCOMES', environment = 'production') => ({ version: 1, scope, targetUrl: url, environment, checks: {}, outcomes: [], verificationTarget: null })

    try {
      const broad = await record({ ...owned, executionSpec: spec('SITE') }, 0.6)
      const outcome = await record({ ...owned, status: 'FAILED', executionSpec: spec('OUTCOMES') }, null)
      await record({ ...owned, recheckTrigger: 'WATCH' }, 0.5)
      const manual = await record({ ...owned, executionSpec: spec('SITE') }, 0.25)
      const claimed = await record({ ...owned, auditMode: 'SINGLE', source: 'HOMEPAGE' }, 0.02)
      const unclaimed = await record({ auditMode: 'SINGLE', source: 'HOMEPAGE' }, 0.04)
      const operator = await record({ userId, projectId: peer.id, executionSpec: spec('SITE') }, 12)
      await record({ userId, projectId: peer.id, executionSpec: spec('SITE', 'staging') }, 15)
      const validation = await record({ userId, projectId: peer.id }, 16)
      const internal = await record({ userId, projectId: peer.id }, 8)
      const later = await record({ ...owned }, 9)
      await prisma.audit.update({ where: { id: later }, data: { createdAt: until } })
      await record({ ...owned, status: 'CHECKING' }, 1)
      await record({ source: 'SEED' }, 0.01, 'LEGACY_ESTIMATE')
      const elapsed = await record({ ...owned }, 0.09)
      await prisma.auditRunCost.update({ where: { auditId: elapsed }, data: { browserCapacityMs: null, browserCapacityComplete: false } })
      await prisma.auditRunCost.create({ data: { auditId: outcome, durationMs: 100, browserCapacityMs: 0, browserCapacityComplete: true,
        llmCostUsd: 0, pagespeedUsageComplete: false, pricingBasis: 'UNPRICED' } })

      await prisma.provisionalSite.createMany({ data: [
        { url, canonicalHost: 'cost-cohorts.example', sessionKey: randomUUID(), primaryAuditId: claimed, claimedProjectId: site.id },
        { url, canonicalHost: 'cost-cohorts.example', sessionKey: randomUUID(), primaryAuditId: unclaimed },
      ] })
      await prisma.runRequest.createMany({ data: [broad, broad, outcome].map(auditId => ({ projectId: site.id, auditId,
        source: 'WATCH', idempotencyKey: randomUUID(), requestedAt: since, status: auditId === outcome ? 'FAILED' : 'COMPLETED' })) })
      await prisma.runRequest.create({ data: { projectId: peer.id, auditId: manual, source: 'WATCH', idempotencyKey: randomUUID(), requestedAt: since, status: 'COMPLETED' } })
      const shared = await prisma.runRequest.create({ data: { projectId: site.id, auditId: manual, source: 'WEB', idempotencyKey: randomUUID(), requestedAt: since, status: 'COMPLETED' } })
      await prisma.runRequestKey.create({ data: { projectId: site.id, runRequestId: shared.id, source: 'WATCH', idempotencyKey: randomUUID() } })
      await prisma.runRequest.create({ data: { projectId: site.id, auditId: manual, source: 'WATCH', idempotencyKey: randomUUID(),
        requestedAt: new Date(since.getTime() + 60_000), status: 'COMPLETED' } })
      await prisma.runRequest.createMany({ data: [
        { projectId: peer.id, auditId: operator, source: 'WATCH', idempotencyKey: randomUUID(), requestedAt: since, status: 'COMPLETED',
          context: { adminOperationId: 'operator-proof' } },
        { projectId: peer.id, auditId: validation, source: 'WATCH', idempotencyKey: randomUUID(), requestedAt: since, status: 'COMPLETED', environment: 'staging' },
        { projectId: peer.id, auditId: internal, source: 'INTERNAL', idempotencyKey: randomUUID(), requestedAt: since, status: 'COMPLETED' },
      ] })

      expect(await loadCheckCostSummary(since, 30, until)).toMatchObject({
        anonymousFirstCheck: { count: 2, missing: 0, medianUsd: 0.02 },
        watchSiteCheck: { count: 1, missing: 0, medianUsd: 0.6, browser: { medianMs: 10, measured: 1 } },
        watchOutcomeCheck: { count: 1, missing: 1, browser: { medianMs: 0, measured: 1 }, gaps: { pageSpeedUsage: 1 } },
        watchOtherCheck: { count: 1, missing: 0, medianUsd: 0.5 },
        otherCheck: { count: 2, missing: 1, medianUsd: 0.25, browser: { medianMs: 10, measured: 1 } },
        internalCheck: { count: 5, missing: 1, medianUsd: 12, totalUsd: 51, gaps: { legacyEstimate: 1 } },
        perActiveSite: { count: 1, missing: 1, gaps: { browserUsage: 1, aiCost: 1, pageSpeedUsage: 1 } },
      })
    } finally {
      await prisma.provisionalSite.deleteMany({ where: { primaryAuditId: { in: auditIds } } })
      await prisma.audit.deleteMany({ where: { id: { in: auditIds } } })
      await prisma.user.delete({ where: { id: userId } })
    }
  })
})
