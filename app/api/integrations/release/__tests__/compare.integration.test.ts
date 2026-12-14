import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { PUBLIC_LINK_VERIFICATION_RULE, publicLinkContext } from '@/lib/audit/checks/destination-evidence'
import { POST } from '../compare/route'

const { session, compare } = vi.hoisted(() => ({ session: vi.fn(), compare: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: session } } }))
vi.mock('@/lib/security/rate-limit', () => ({ enforceRateLimit: vi.fn() }))
vi.mock('@/lib/integrations/release-app', () => ({ releaseConfig: () => ({}), compareRelease: compare }))

describe.skipIf(process.env.DEFAULT_MONITORING_DB_REQUIRED !== 'true')('deployment comparison', () => {
  it('requires both deployment receipts and drops results when another deployment arrives', async () => {
    const target = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(target.pathname))
      throw new Error('Use the disposable execution verifier')
    const userId = randomUUID()
    const origin = 'https://fixflags.example'
    const url = 'https://atelier.example/'
    const base = 'a'.repeat(40), head = 'b'.repeat(40)
    const now = Date.now()
    const owner = await prisma.user.create({ data: { id: userId, email: userId + '@example.test', plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    try {
      vi.stubEnv('NEXT_PUBLIC_APP_URL', origin)
      const { id: projectId } = await prisma.project.create({ data: { userId, url, canonicalHost: 'atelier.example', name: 'Review', watchInterval: 'WEEKLY' } })
      const { id: bindingId } = await prisma.releaseBinding.create({ data: { projectId, userId, origin: new URL(url).origin,
        installationId: '12', repositoryId: '20', repository: 'atelier/shop' } })
      async function record(deploymentId: string, revision: string, at: number) {
        const { id: auditId } = await prisma.audit.create({ data: { userId, projectId, url, status: 'COMPLETED', completedAt: new Date(at), includeAi: false } })
        const { id: runId } = await prisma.runRequest.create({ data: { projectId, auditId, requestedByUserId: userId,
          source: 'DEPLOYMENT', context: { releaseBinding: bindingId, deployment: 'github:' + deploymentId },
          idempotencyKey: randomUUID(), status: 'COMPLETED', completedAt: new Date(at) } })
        const { id } = await prisma.releaseCheck.create({ data: { bindingId, runId, deploymentId, revision,
          reportedAt: new Date(at - 1000), status: 'admitted' } })
        return { id, auditId, runId }
      }
      const before = await record('10', base, now - 30000)
      const after = await record('11', head, now - 10000)
      const request = (id = after.id) => POST(new NextRequest(origin + '/api/integrations/release/compare?site=' + projectId,
        { method: 'POST', headers: { origin }, body: JSON.stringify({ before: before.id, after: id, directory: '' }) }))
      session.mockResolvedValue({ user: { id: 'other' } })
      expect((await request()).status).toBe(403)
      session.mockResolvedValue({ user: owner })
      expect(await (await request('old')).json()).toEqual({ status: 'stale' })
      expect(await (await request()).json()).toEqual({ status: 'noDestination' })
      const { id: flagId } = await prisma.flag.create({ data: { auditId: after.auditId, source: 'DETERMINISTIC',
        checkId: 'broken-internal-links', fingerprint: 'quote', rubric: 'REACH', severity: 'IMPORTANT', pageUrl: url,
        problem: 'Link missing', evidence: url + 'quote (not_found 404)', whyItMatters: 'No quote', fix: 'Restore', confidence: 1,
        position: 0, verificationRule: PUBLIC_LINK_VERIFICATION_RULE, evidenceTargets: [{ context: publicLinkContext(url, url + 'quote?key=secret') }] } })
      expect(await (await request()).json()).toEqual({ status: 'noDestination' })
      await prisma.flag.update({ where: { id: flagId }, data: { evidenceTargets: [{ context: publicLinkContext(url, url + 'quote') }] } })
      await prisma.releaseCheck.update({ where: { id: after.id }, data: { runId: before.runId } })
      expect(await (await request()).json()).toEqual({ status: 'incomplete' })
      await prisma.releaseCheck.update({ where: { id: after.id }, data: { runId: after.runId } })
      expect(compare).not.toHaveBeenCalled()
      const diff = { status: 'ahead', total_commits: 1, merge_base_commit: { sha: base },
        files: [{ filename: 'contact.tsx', patch: '+<a href="/quote">' }] }
      compare.mockResolvedValueOnce(diff)
      expect(await (await request()).json()).toEqual({ status: 'compared', before: before.id, after: after.id, base, head,
        files: ['contact.tsx'], markersMatched: false })
      compare.mockImplementationOnce(async () => { await record('12', head, now); return diff })
      expect(await (await request()).json()).toEqual({ status: 'stale' })
    } finally {
      vi.unstubAllEnvs()
      await prisma.user.delete({ where: { id: userId } })
    }
  })
})
