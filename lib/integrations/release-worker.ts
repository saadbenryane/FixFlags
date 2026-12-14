import { prisma } from '@/lib/db'
import { deploySiteKey, requestDeployCheck } from '@/lib/sites/application/deploy-check'
import { SiteRunRefusal } from '@/lib/sites/application/run-refusal'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'
import { parseReleaseEvent } from './release-events'
import { recordReleaseEvent } from './release-intake'
import { recentDeployments, releaseConfig } from './release-app'

// Retention remains active while intake and checks are switched off.
export async function expireReleaseHistory(now = new Date()) {
  const cutoff = new Date(now.getTime() - 30 * 86400_000)
  await prisma.releaseCheck.deleteMany({ where: { receivedAt: { lt: cutoff } } })
  await prisma.releaseBinding.updateMany({ where: { lastPushAt: { lt: cutoff } }, data: { lastPushAt: null, lastPushSha: null } })
  await prisma.$executeRaw`DELETE FROM release_bindings AS b USING projects AS p
    WHERE b."projectId" = p.id AND (p."deletedAt" IS NOT NULL OR b."userId" IS DISTINCT FROM p."userId")`
}

export async function reconcileReleases(now = new Date()) {
  const config = releaseConfig()
  if (!config) return
  const due = { nextSyncAt: { lte: now }, project: uptimeProjectWhere(now) }
  const batch = await prisma.releaseBinding.findMany({ where: due, orderBy: { nextSyncAt: 'asc' }, take: 3,
    include: { project: { select: { userId: true, url: true } } } })
  for (const binding of batch) {
    if (binding.userId !== binding.project.userId || new URL(binding.project.url).origin !== binding.origin) {
      await prisma.releaseBinding.updateMany({ where: { id: binding.id },
        data: { syncFailedAt: now, nextSyncAt: new Date(now.getTime() + 30 * 60_000) } })
      continue
    }
    const nextSyncAt = new Date(now.getTime() + 30 * 60_000)
    const { count } = await prisma.releaseBinding.updateMany({ where: { ...due, id: binding.id,
      project: { ...due.project, userId: binding.userId, url: binding.project.url } }, data: { nextSyncAt } })
    if (!count) continue
    const where = { id: binding.id, nextSyncAt }
    try {
      const events = await recentDeployments(config, binding, now)
      for (const raw of events) {
        const event = parseReleaseEvent('deployment_status', raw)
        if (event?.kind === 'release') await recordReleaseEvent(event, now, binding.id)
      }
      await prisma.releaseBinding.updateMany({ where, data: { syncFailedAt: null } })
    } catch {
      await prisma.releaseBinding.updateMany({ where, data: { syncFailedAt: now } })
    }
  }
}

// Claim using a bounded lease. Replaying the same deployment key recovers a lost response.
export async function dispatchReleases(now = new Date()) {
  if (!releaseConfig()) return
  const due = { status: 'pending', nextAttemptAt: { lte: now } }
  const jobs = await prisma.releaseCheck.findMany({ where: due, orderBy: { reportedAt: 'desc' }, take: 10,
    include: { binding: { include: { project: { select: { userId: true, url: true } } } } } })
  for (const job of jobs) {
    const { binding } = job
    const attempts = job.attempts + 1
    if (!(await prisma.releaseCheck.updateMany({ where: { ...due, id: job.id, attempts: job.attempts },
      data: { attempts, nextAttemptAt: new Date(Date.now() + 120_000) } })).count) continue
    const where = { id: job.id, attempts, status: 'pending' }
    const deployment = 'github:' + job.deploymentId
    // A process can stop between recording the billable request and attaching it
    // to this release. Recover only this binding's own receipt, even after expiry.
    if (job.attempts > 0 && binding.userId === binding.project.userId) {
      const recorded = await prisma.runRequestKey.findFirst({ where: {
        projectId: binding.projectId, requestedByUserId: binding.userId, source: 'DEPLOYMENT',
        idempotencyKey: deploySiteKey(deployment),
        runRequest: { requestedByUserId: binding.userId, source: 'DEPLOYMENT', environment: 'production',
          AND: [{ context: { path: ['releaseBinding'], equals: binding.id } },
            { context: { path: ['deployment'], equals: deployment } }] },
      }, select: { runRequestId: true } })
      if (recorded) {
        await prisma.releaseCheck.updateMany({ where, data: { runId: recorded.runRequestId, status: 'admitted' } })
        continue
      }
    }
    const superseded = await prisma.releaseCheck.findFirst({ where: { bindingId: job.bindingId, OR: [
      { reportedAt: { gt: job.reportedAt } }, { reportedAt: job.reportedAt, id: { not: job.id } },
    ] }, select: { id: true } })
    if (superseded || (binding.acceptAfter && job.reportedAt < binding.acceptAfter) || binding.userId !== binding.project.userId || new URL(binding.project.url).origin !== binding.origin ||
        now.getTime() - job.reportedAt.getTime() > 3600_000) {
      await prisma.releaseCheck.updateMany({ where, data: { status: 'skipped' } })
      continue
    }
    try {
      const result = await requestDeployCheck({ userId: binding.userId, url: binding.project.url,
        deployment, binding: { id: binding.id, projectId: binding.projectId } })
      await prisma.releaseCheck.updateMany({ where, data: { runId: result.runId, status: 'admitted' } })
    } catch (error) {
      const code = error instanceof SiteRunRefusal ? error.status : null
      const status = code === 403 || code === 429 ? 'skipped' : attempts >= 5 ? 'unavailable' : 'pending'
      await prisma.releaseCheck.updateMany({ where, data: { status, nextAttemptAt: new Date(Date.now() + 30_000 * attempts) } })
    }
  }
}
