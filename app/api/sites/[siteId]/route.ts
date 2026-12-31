import { SITE_ERRORS } from '@/lib/marketing/copy/errors'
import { NextResponse } from 'next/server'
import { loadSiteHome } from '@/lib/sites/application/queries'
import { requireSiteAccess } from '@/lib/sites/request-access'
import { handleRouteError, apiError } from '@/lib/api/errors'
import { removeSite, siteRemovalSchema } from '@/lib/sites/application/settings-commands'
import { readSiteEvidence } from '@/lib/sites/application/site-evidence-read'
import { loadSiteResultsGate } from '@/lib/sites/application/results-gate'
import { isPreviewSecurityCheck, SITE_PREVIEW_VERSION, SITE_PREVIEW_VERSION_HEADER } from '@/lib/sites/results-gate-contract'

export async function GET(
  request: Request,
  context: { params: Promise<{ siteId: string }> }
) {
  let response: Response
  try {
    response = await readSite(request, context)
  } catch (error) {
    response = handleRouteError(error)
  }
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

async function readSite(request: Request, context: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await context.params
  const access = await requireSiteAccess(siteId)
  if (!access.ok) return apiError(access.message, access.status)
  const scope = new URL(request.url).searchParams.get('scope')
  if (scope === 'identity') {
    // Echo the authorized request alias, which can survive a provisional claim.
    const identity = await readSiteEvidence(access.decision.site, async () => ({ siteId,
      hostname: new URL(access.decision.site.url).hostname.replace(/^www\./, '') }))
    return NextResponse.json(identity)
  }
  // The provisional visitor gets the public page preview through the same read as the page.
  if (access.decision.role === 'provisional_session') {
    const current = await loadSiteResultsGate(access.decision.site, access.previewViewer ?? false)
    const version = request.headers.get(SITE_PREVIEW_VERSION_HEADER)
    if (version === SITE_PREVIEW_VERSION) return NextResponse.json(current)
    const view = current.continuation === 'at_capacity' || current.continuation === 'preview_only'
      ? { ...current, continuation: 'claim' as const } : current
    if (version === '5') return NextResponse.json(view)
    // Older tabs reject unknown observation keys.
    const legacy = view.observations?.filter(item => !isPreviewSecurityCheck(item.check))
    if (version === '4') return NextResponse.json({ ...view, observations: legacy })
    const observations = legacy?.filter(item => item.check !== 'link-failure')
    if (version === '3') return NextResponse.json({ ...view, observations })
    return NextResponse.json({ ...view, observations, previousPage: undefined,
      retryAuditId: version === '2' || view.state !== 'ready' ? view.retryAuditId : undefined })
  }
  if (scope === 'preview') {
    const ownerSignal = await readSiteEvidence(access.decision.site, async () => ({ kind: 'site_owned', siteId }))
    return NextResponse.json(ownerSignal)
  }
  if (scope === 'settings' && access.decision.role !== 'owner') return apiError(SITE_ERRORS.notFound, 404)
  const home = await loadSiteHome(access.decision.site.siteId, { ownerEvidence: true, viewerRole: access.decision.role, viewerAuthenticated: access.decision.authenticated, site: access.decision.site,
    readScope: scope === 'settings' ? 'settings' : 'overview' })
  return home ? NextResponse.json(home) : apiError(SITE_ERRORS.notFound, 404)
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ siteId: string }> }
) {
  try {
    const { siteId } = await context.params
    const access = await requireSiteAccess(siteId)
    if (!access.ok) return apiError(access.message, access.status)
    const projectId = access.decision.site.projectId
    if (access.decision.role !== 'owner' || !projectId) return apiError('Claim this Site first.', 403)
    const raw = await request.text()
    let body: unknown
    try { body = raw ? JSON.parse(raw) : {} }
    catch { return apiError('Choose valid Site removal options.', 400) }
    const parsed = siteRemovalSchema.safeParse(body)
    if (!parsed.success) return apiError('Choose valid Site removal options.', 400)
    const result = await removeSite({ projectId, userId: access.decision.site.userId! }, parsed.data)
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return handleRouteError(error, 'Could not remove Site')
  }
}
