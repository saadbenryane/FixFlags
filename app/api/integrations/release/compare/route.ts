import { NextRequest, NextResponse } from 'next/server'
import { checkedRelease, observedReleases } from '@/lib/integrations/release-observations'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { compareRelease, releaseConfig } from '@/lib/integrations/release-app'
import { compareRequest, type CompareResult } from '@/lib/integrations/release-contract'
import { failedLinkPaths, matchingFiles } from '@/lib/integrations/release-comparison'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'
import { getAppUrl } from '@/lib/get-app-url'
import { enforceRateLimit } from '@/lib/security/rate-limit'
import { handleRouteError } from '@/lib/api/errors'

export async function POST(req: NextRequest) {
  const config = releaseConfig()
  if (!config || req.headers.get('origin') !== new URL(getAppUrl()).origin) return new NextResponse(null, { status: 403 })
  const userId = (await auth.api.getSession({ headers: req.headers }))?.user.id
  if (!userId) return new NextResponse(null, { status: 401 })
  const projectId = req.nextUrl.searchParams.get('site')
  const input = compareRequest.safeParse(await req.json().catch(() => null))
  if (!projectId || !input.success) return new NextResponse(null, { status: 400 })
  const reply = (result: CompareResult) => NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  try {
    await enforceRateLimit({ scope: 'release-compare', identifier: userId, onRedisDown: 'reject', limit: 10, windowSeconds: 600 })
    const current = () => prisma.releaseBinding.findFirst({ where: { projectId, userId, project: { ...uptimeProjectWhere(new Date()), userId } },
      include: { project: { select: { url: true } }, releases: { orderBy: { reportedAt: 'desc' }, take: 3 } } })
    const binding = await current()
    if (!binding || new URL(binding.project.url).origin !== binding.origin) return new NextResponse(null, { status: 403 })
    const [after, before, older] = binding.releases
    if (after?.id !== input.data.after || before?.id !== input.data.before) return reply({ status: 'stale' })
    if (!after.runId || !before.runId) return reply({ status: 'incomplete' })
    if (after.revision === before.revision || after.reportedAt <= before.reportedAt ||
        older && older.reportedAt >= before.reportedAt) return reply({ status: 'ambiguous' })
    const serving = await observedReleases(binding.id, userId, [before.id, after.id])
    if (serving.get(before.id) === 'different' || serving.get(after.id) === 'different') return reply({ status: 'different' })

    const previous = await prisma.runRequest.findFirst({ where: checkedRelease(binding, before), select: { completedAt: true } })
    if (!previous?.completedAt) return reply({ status: 'incomplete' })
    if (previous.completedAt >= after.reportedAt) return reply({ status: 'ambiguous' })
    const run = await prisma.runRequest.findFirst({ where: checkedRelease(binding, after),
      select: { audit: { select: { flags: { where: { checkId: 'broken-internal-links', source: 'DETERMINISTIC',
        status: { in: ['OPEN', 'REGRESSED'] } },
        select: { evidence: true, pageUrl: true, verificationRule: true, evidenceTargets: true }, take: 21 } } } } })
    if (!run?.audit) return reply({ status: 'incomplete' })
    if (run.audit.flags.length > 20) return reply({ status: 'limited' })
    const paths = failedLinkPaths(run.audit.flags, binding.origin)
    if (!paths.length) return reply({ status: 'noDestination' })
    let files: string[] | null
    try { files = matchingFiles(await compareRelease(config, binding, before.revision, after.revision), before.revision, paths, input.data.directory) }
    catch { return new NextResponse(null, { status: 503 }) }
    if (!files) return reply({ status: 'limited' })
    const fresh = await current()
    if (fresh?.id !== binding.id || fresh.project.url !== binding.project.url || fresh.repository !== binding.repository ||
        fresh.releases[0]?.id !== after.id || fresh.releases[1]?.id !== before.id ||
        fresh.releases[0].runId !== after.runId || fresh.releases[1].runId !== before.runId ||
        fresh.releases[2]?.reportedAt && fresh.releases[2].reportedAt >= before.reportedAt) return reply({ status: 'stale' })
    return reply({ status: 'compared', files, before: before.id, after: after.id, base: before.revision, head: after.revision,
      markersMatched: serving.get(before.id) === 'matched' && serving.get(after.id) === 'matched' })
  } catch (error) { return handleRouteError(error) }
}
