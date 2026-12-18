import { notFound, redirect } from 'next/navigation'
import { releaseConfig } from '@/lib/integrations/release-app'
import { loadSiteHome } from '@/lib/sites/application/queries'
import { requireSitePageAccess } from '@/lib/sites/page-access'
import { SiteBoard } from '@/components/sites/SiteBoard'
import { readWorkspaceLocation } from '@/lib/sites/workspace-location'
import { loadSiteResultsGate } from '@/lib/sites/application/results-gate'
import { SiteResultsGate } from '@/components/sites/SiteResultsGate'
import { MarketingShell } from '@/components/layout/marketing-shell'

export default async function SiteDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ siteId: string }>
  searchParams: Promise<{ view?: string | string[]; category?: string | string[]; flag?: string | string[] }>
}) {
  const { siteId } = await params
  const { view, category, flag } = await searchParams
  const access = await requireSitePageAccess(siteId, `/sites/${encodeURIComponent(siteId)}`)

  // Owner visits use the claimed project. The browser that started the scan
  // stays on the provisional board, which is the only one that visitor can open.
  const resolvedId = access.decision.site.siteId
  // The starting visitor sees a scoped preview. Claiming preserves the Site and evidence.
  if (access.decision.role === 'provisional_session') {
    const gate = await loadSiteResultsGate(access.decision.site, Boolean(access.decision.authenticated))
    return <MarketingShell focused footer="minimal"><SiteResultsGate initial={gate} /></MarketingShell>
  }
  if (view === 'flags') redirect(`/sites/${resolvedId}#website-checks`)
  if (view === 'monitoring') redirect(`/sites/${resolvedId}?view=timeline#timeline`)
  const home = await loadSiteHome(resolvedId, {
    ownerEvidence: true,
    viewerRole: access.decision.role,
    viewerAuthenticated: access.decision.authenticated,
    site: access.decision.site,
  })
  if (!home) notFound()

  const paramsView = new URLSearchParams()
  for (const [key, value] of Object.entries({ view, category, flag })) if (typeof value === 'string') paramsView.set(key, value)
  const location = readWorkspaceLocation(paramsView)
  return <SiteBoard siteId={resolvedId} initial={home} releaseHistory={access.decision.role === 'owner' && Boolean(releaseConfig())} viewMode={location.viewMode} initialCategory={location.selectedCard} initialFlag={location.selectedFlag} />
}
