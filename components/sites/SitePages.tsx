'use client'

import { discoveryCoverageNote, SITE_DASHBOARD_COPY as C } from '@/lib/marketing/copy/site-dashboard'
import type { SiteHomeView } from '@/lib/sites/site-home'
import { SiteFlagSelection } from './SiteFlagSelection'
import { SitePageResults, type PageResult } from './SitePageResults'
import { projectPageResults } from '@/lib/sites/page-results'
import { customerFindingLabel } from '@/lib/sites/finding-label'
import { SitePromptCopyButton } from './SitePromptCopyButton'
import { hasRepairGuidance } from '@/lib/improvements/repair-guidance'
import { useId } from 'react'
import { MONITORING_COPY } from '@/lib/marketing/copy/monitoring'
import { RecordedPageWatch } from './RecordedPageWatch'

export function SitePages({ siteId, view, readUnavailable, refresh, onOpenFlag }: {
  siteId: string; view: SiteHomeView; readUnavailable?: boolean; refresh: () => Promise<unknown>; onOpenFlag: (id: string, trigger?: HTMLElement) => void;
}) {
  const scopeId = useId()
  const checking = Boolean(view.audit?.status && !['COMPLETED', 'FAILED'].includes(view.audit.status))
  const coverageNote = discoveryCoverageNote(view.presentation.coverage.discovery)
  const watchable = new Map((view.actions.ownership === 'owner' && view.audit.id ? view.checkedPages ?? [] : [])
    .filter(page => page.watchEligible)
    .map(page => [page.url, page]))
  const pages: PageResult[] = projectPageResults(view.checkedPages ?? [], view.flags).map(page => ({ ...page,
    pageAction: view.audit.id && watchable.has(page.url) ? <RecordedPageWatch
      key={JSON.stringify([view.site.userId, view.audit.id, page.url])}
      siteId={siteId} auditId={view.audit.id} pageUrl={page.url} pageLabel={page.label} scopeId={scopeId}
      configured={watchable.get(page.url)?.watch} watchState={view.watch.state} readAt={view.readAt}
      unavailable={readUnavailable} refresh={refresh} /> : null,
    flags: page.flags.map(flag => ({ ...flag, title: customerFindingLabel(flag), href: `/sites/${siteId}/flags/${encodeURIComponent(flag.id)}`, onOpen: trigger => onOpenFlag(flag.id, trigger),
      copyAction: view.actions.copy !== 'available' || hasRepairGuidance(flag.fix) ? <SitePromptCopyButton siteId={siteId} flagId={flag.id} flagTitle={customerFindingLabel(flag)} availability={view.actions.copy} iconOnly preview={false} /> : null })) }))
  return <section aria-label={C.pages}>
    {coverageNote ? <p className="mb-4 text-sm text-muted-foreground">{coverageNote}</p> : null}
    {watchable.size ? <p id={scopeId} className="mb-4 text-sm text-muted-foreground">{MONITORING_COPY.pageWatch.scope}</p> : null}
    {pages.length ? <SiteFlagSelection siteId={siteId} flags={view.flags} availability={view.actions.copy} allOpen><SitePageResults density="comfortable" linkPages pages={pages} checking={checking} /></SiteFlagSelection> : <p role="status" className="text-sm text-muted-foreground">{checking ? C.noPages : C.noPagesRecorded}</p>}
  </section>
}
