import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { decryptSecret } from '@/lib/security/crypto'
import { pendingSchema, releaseConfig, verifyInstallation } from '@/lib/integrations/release-app'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'
import { getAppUrl } from '@/lib/get-app-url'

export async function GET(req: NextRequest) {
  const config = releaseConfig()
  const userId = (await auth.api.getSession({ headers: req.headers }))?.user.id
  const url = new URL('/dashboard', getAppUrl())
  const finish = (ok: boolean) => {
    url.searchParams.set('release', ok ? 'connected' : 'failed')
    const response = NextResponse.redirect(url)
    response.cookies.set('ff-release-authorization', '', { path: '/api/integrations/release/callback', maxAge: 0 })
    return response
  }
  try {
    const pending = pendingSchema.parse(JSON.parse(decryptSecret(req.cookies.get('ff-release-authorization')?.value ?? '')))
    if (!config || !userId || pending.user !== userId || pending.until <= Date.now() ||
      pending.state !== req.nextUrl.searchParams.get('state')) return finish(false)
    url.pathname = '/sites/' + encodeURIComponent(pending.site)
    url.searchParams.set('view', 'integrations')
    const code = req.nextUrl.searchParams.get('code')
    if (!code) return finish(false)
    const grant = await verifyInstallation(config, pending, code)
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${pending.site} AND "userId" = ${userId} FOR UPDATE`
      const project = await tx.project.findFirstOrThrow({ where: { id: pending.site, userId, ...uptimeProjectWhere(new Date()) },
        select: { url: true } })
      await tx.releaseBinding.create({ data: { projectId: pending.site, userId, origin: new URL(project.url).origin, ...grant } })
    })
    return finish(true)
  } catch { return finish(false) }
}
