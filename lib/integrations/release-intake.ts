import { signalWorker } from '@/lib/queue/wake'
import { prisma } from '@/lib/db'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'
import { releaseConfig } from './release-app'
import type { parseReleaseEvent } from './release-events'

type Report = Exclude<ReturnType<typeof parseReleaseEvent>, null | { kind: 'remove' }>

export async function recordReleaseEvent(event: Report, now: Date, bindingId?: string) {
  if (!releaseConfig() || event.at.getTime() > now.getTime() + 60_000 || event.at.getTime() < now.getTime() - 3600_000) return
  const where = { ...event.scope, ...(bindingId ? { id: bindingId } : {}),
    AND: [{ OR: [{ acceptAfter: null }, { acceptAfter: { lte: event.at } }] }], connectedAt: { lte: event.at }, project: uptimeProjectWhere(now) }
  if (event.kind === 'push') {
    const candidates = await prisma.releaseBinding.findMany({ where,
      select: { id: true, userId: true, project: { select: { userId: true } } } })
    const ids = candidates.filter(b => b.userId === b.project.userId).map(b => b.id)
    await prisma.releaseBinding.updateMany({ where: { ...where, id: { in: ids }, OR: [{ lastPushAt: null }, { lastPushAt: { lt: event.at } }] },
      data: { lastPushAt: event.at, lastPushSha: event.sha } })
    return
  }
  const bindings = await prisma.releaseBinding.findMany({ where: { ...where, origin: event.origin },
    select: { id: true, userId: true, project: { select: { url: true, userId: true } } } })
  const rows = bindings.filter(b => b.userId === b.project.userId && new URL(b.project.url).origin === event.origin)
    .map(b => ({ bindingId: b.id, deploymentId: event.deploymentId, reportedAt: event.at, revision: event.sha }))
  if (rows.length) {
    const inserted = await prisma.releaseCheck.createMany({ data: rows, skipDuplicates: true })
    if (inserted?.count) await signalWorker()
  }
}
