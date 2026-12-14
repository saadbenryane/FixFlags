import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { observedReleases } from '@/lib/integrations/release-observations'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { encryptSecret } from '@/lib/security/crypto'
import { releaseConfig, repoName, startAuthorization } from '@/lib/integrations/release-app'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'
import { getAppUrl } from '@/lib/get-app-url'
import { enforceRateLimit } from '@/lib/security/rate-limit'
import { handleRouteError } from '@/lib/api/errors'

const siteKey = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
async function handle(req: NextRequest) {
  const site = siteKey.safeParse(req.nextUrl.searchParams.get('site'))
  if (!site.success) return new NextResponse(null, { status: 400 })
  if (req.method !== 'GET' && req.headers.get('origin') !== new URL(getAppUrl()).origin)
    return new NextResponse(null, { status: 403 })
  const userId = (await auth.api.getSession({ headers: req.headers }))?.user.id
  if (!userId) return new NextResponse(null, { status: 401 })
  const owner = { id: site.data, userId, deletedAt: null, user: { lifecycleStatus: 'ACTIVE' as const } }
  const config = releaseConfig()
  const where = { projectId: site.data, userId, project: owner }
  if (req.method === 'DELETE') {
    const binding = siteKey.safeParse((await req.json().catch(() => null))?.binding)
    if (!binding.success) return new NextResponse(null, { status: 400 })
    const removed = await prisma.releaseBinding.deleteMany({ where: { ...where, id: binding.data } })
    if (!removed.count) return new NextResponse(null, { status: 409 })
    return NextResponse.json({ disconnected: true })
  }
  if (req.method === 'GET') {
    const binding = await prisma.releaseBinding.findFirst({ where, select: {
      id: true, repository: true, syncFailedAt: true, lastPushAt: true, lastPushSha: true,
      releases: { take: 6, orderBy: { reportedAt: 'desc' }, select: {
        id: true, reportedAt: true, revision: true, status: true, runId: true,
      } },
    } })
    const runs = binding ? await prisma.runRequest.findMany({ where: { projectId: site.data, requestedByUserId: userId,
      id: { in: binding.releases.flatMap(row => row.runId ? [row.runId] : []) } }, select: { id: true, status: true } }) : []
    const serving = binding ? await observedReleases(binding.id, userId, binding.releases.map(row => row.id)) : null
    const eligible = config && await prisma.project.findFirst({ where: { ...owner, ...uptimeProjectWhere(new Date()) }, select: { id: true } })
    const authorized = binding
      ? await prisma.releaseBinding.findFirst({ where: { ...where, id: binding.id }, select: { id: true } })
      : await prisma.project.findFirst({ where: owner, select: { id: true } })
    if (!authorized) return new NextResponse(null, { status: 404 })
    return NextResponse.json({ slug: eligible ? config?.slug : null, binding: binding && {
      id: binding.id, repository: binding.repository, syncFailed: Boolean(binding.syncFailedAt), lastPushAt: binding.lastPushAt, lastPushSha: binding.lastPushSha,
      releases: binding.releases.map(({ runId, ...row }) => ({ ...row, serving: serving?.get(row.id), run: runs.find(r => r.id === runId)?.status })) } },
      { headers: { 'Cache-Control': 'private, no-store' } })
  }
  if (!config) return new NextResponse(null, { status: 503 })
  const repository = repoName.safeParse((await req.json().catch(() => null))?.repository)
  if (!repository.success) return new NextResponse(null, { status: 400 })
  if (!await prisma.project.findFirst({ where: { ...owner, ...uptimeProjectWhere(new Date()) }, select: { id: true } }))
    return new NextResponse(null, { status: 403 })
  await enforceRateLimit({ scope: 'release-bind', identifier: userId, onRedisDown: 'reject', limit: 6, windowSeconds: 60 })
  const { href, pending } = startAuthorization(config, site.data, repository.data, userId)
  const response = NextResponse.json({ href })
  response.cookies.set('ff-release-authorization', encryptSecret(JSON.stringify(pending)), { httpOnly: true,
    secure: config.callback.startsWith('https:'), sameSite: 'lax', maxAge: 600, path: '/api/integrations/release/callback' })
  return response
}
async function route(req: NextRequest) {
  try { return await handle(req) } catch (error) { return handleRouteError(error) }
}
export const GET = route
export const POST = route
export const DELETE = route
