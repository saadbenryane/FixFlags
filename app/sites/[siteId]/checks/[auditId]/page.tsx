import type { Route } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { SiteTimelineEvent } from '@/components/sites/SiteMonitoringHistory'
import { SiteShell } from '@/components/sites/SiteShell'
import { BOARD_PREVIEW_COPY } from '@/lib/marketing/copy/board-preview'
import { SITE_DASHBOARD_COPY } from '@/lib/marketing/copy/site-dashboard'
import { SITE_PRESENTATION_COPY } from '@/lib/marketing/copy/terminology'
import { SITE_WORKSPACE_COPY } from '@/lib/marketing/copy/workspace'
import { loadRecordedSiteCheck } from '@/lib/sites/application/monitoring-history'
import { SiteRunRefusal } from '@/lib/sites/application/run-refusal'
import { projectTimelineCheck } from '@/lib/sites/board-view'
import { requireSiteOwnerPage } from '@/lib/sites/page-access'
import { siteViewerActions } from '@/lib/sites/viewer-actions'
import { siteRecordedCheckHref, siteWorkspaceHref } from '@/lib/sites/workspace-location'

export default async function RecordedSiteCheckPage({ params }: { params: Promise<{ siteId: string; auditId: string }> }) {
  const { siteId, auditId } = await params
  const access = await requireSiteOwnerPage(siteId, siteRecordedCheckHref(siteId, auditId))
  const site = access.decision.site
  const check = await loadRecordedSiteCheck(site, auditId).catch(error => {
    if (error instanceof SiteRunRefusal && error.status === 404) notFound()
    throw error
  })
  if (!check) notFound()

  return <SiteShell siteId={site.siteId} actions={siteViewerActions(true)} activeRoute="timeline"
    title={BOARD_PREVIEW_COPY.history.recordedCheck} description="" recordedIdentity={{ host: site.canonicalHost, name: site.name }}>
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <Link href={siteWorkspaceHref(site.siteId, 'timeline') as Route} className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground">
        {SITE_DASHBOARD_COPY.backTo(SITE_WORKSPACE_COPY.navigation.timeline)}
      </Link>
      <div className="rounded-card bg-muted/20 p-5 sm:p-6">
        {check.state === 'recorded' ? <SiteTimelineEvent event={projectTimelineCheck(check.entry, site.siteId)} />
          : <p className="text-sm font-medium">{check.queued ? SITE_PRESENTATION_COPY.run.queued : SITE_PRESENTATION_COPY.run.running}</p>}
      </div>
    </div>
  </SiteShell>
}
