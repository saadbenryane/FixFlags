'use client'

import { type MouseEvent, type ReactNode } from 'react'
import type { Route } from 'next'
import Link from 'next/link'
import { AnalysisDetails, LiveSiteAnalysisDetails } from '@/components/layout/AnalysisDetails'
import { Logo } from '@/components/brand/Logo'
import { useMe } from '@/hooks/useMe'
import { useSiteNavigationContinuity } from '@/hooks/useSiteNavigationContinuity'
import { useSiteDocumentTitle } from '@/hooks/useSiteDocumentTitle'
import type { SiteHomeView } from '@/lib/sites/application/queries'
import { cn } from '@/lib/utils'
import { customerMobileBarClass } from '@/components/layout/customer-frame'
import { type SitePresentation } from '@/lib/sites/presentation'
import styles from './SiteShell.module.css'
import { SupportProvider } from '@/components/live-support/SupportProvider'
import { LazySiteChat } from './LazySiteChat'
import { SiteMonitoringMenu } from './SiteMonitoringMenu'
import { SiteResourceBoundary } from './SiteResourceBoundary'
import { watchNextCheck } from '@/lib/sites/monitoring-schedule'
import { MONITORING_COPY, MONITORING_SCHEDULE_COPY } from '@/lib/marketing/copy/monitoring'
import { watchFirstCheckPending } from '@/lib/sites/watch-state'
import { siteContinuationHref, siteViewerManages, type SiteViewerActions } from '@/lib/sites/viewer-actions'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import { BRAND } from '@/lib/marketing/copy/brand'
import { ReportAuthGateProvider, useReportAuthGate } from '@/components/auth/ReportAuthGate'
import { ReportMobileNav } from '@/components/layout/ReportAppRail'

import { SiteWorkspaceNavigation, SITE_ROUTES as routes, type SiteRoute } from './SiteWorkspaceNavigation'
import { siteDetailContextHref, siteWorkspaceHref } from '@/lib/sites/workspace-location'
import { SiteWorkspaceHeader } from './SiteWorkspaceHeader'
import { SiteWorkspaceFrame } from './SiteWorkspaceFrame'
// Help lives in the app's own navigation; the Site tabs stay on this Site.

function routeHref(siteId: string, route: SiteRoute): Route {
  return siteWorkspaceHref(siteId, route) as Route
}

export function SiteShell(props: Parameters<typeof SiteShellContent>[0]) {
  const content = <ReportAuthGateProvider auditId={props.auditId ?? props.analysisView?.audit.id ?? undefined}><SupportProvider><SiteShellContent {...props} /></SupportProvider></ReportAuthGateProvider>
  return props.analysisView ? <SiteResourceBoundary siteId={props.siteId} initial={props.analysisView}>{content}</SiteResourceBoundary> : content
}

function SiteShellContent({
  siteId,
  actions,
  activeRoute,
  title,
  description,
  presentation,
  watch,
  recordedIdentity,
  statusMessage,
  headerAction,
  analysisStatus,
  analysisView,
  chatFlag,
  identityDetail,
  onWorkspaceNavigate,
  children,
}: {
  siteId: string
  auditId?: string
  actions: SiteViewerActions
  activeRoute: SiteRoute
  title: string
  description: string
  statusMessage?: string | null
  headerAction?: ReactNode
  analysisView?: SiteHomeView
  analysisStatus?: ReactNode
  chatFlag?: { id: string; title: string }
  /** A quiet line under the website name, such as the tools it is built with. */
  identityDetail?: ReactNode
  onWorkspaceNavigate?: (route: 'home' | 'pages' | 'timeline' | 'integrations') => void
  children: ReactNode
} & (
  | { presentation: SitePresentation; watch: SiteHomeView['watch']; recordedIdentity?: never }
  | { recordedIdentity: Pick<SitePresentation['identity'], 'host' | 'name'>; presentation?: never; watch?: never }
)) {
  const { user } = useMe()
  const gate = useReportAuthGate()
  useSiteNavigationContinuity(siteId)
  const signedIn = Boolean(user)
  const ownsSite = actions.ownership === 'owner'
  // Team members work on the Site; settings and Site questions stay with its owner.
  const managesSite = siteViewerManages(actions)
  const showSettings = managesSite || !ownsSite
  const navigationHref = (route: SiteRoute) => route === 'settings' && !ownsSite
    ? siteContinuationHref(actions.monitoring as 'sign_in' | 'claim', `/sites/${siteId}/settings`) as Route
    : routeHref(siteId, route)
  const identity = recordedIdentity ?? presentation.identity
  const host = identity.host
  const routeTitle = routes.find(([id]) => id === activeRoute)?.[1] ?? title
  const canvasTitle = recordedIdentity ? title : activeRoute === 'home' ? (title === host ? null : title) : routeTitle
  useSiteDocumentTitle([canvasTitle, host, BRAND.name].filter(Boolean).join(' · '))
  function openWorkspace(event: MouseEvent<HTMLAnchorElement>, route: SiteRoute, close?: () => void) {
    close?.()
    if (event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
    if (route === 'settings' && actions.monitoring === 'sign_in' && gate) {
      event.preventDefault()
      gate.open({ nextPath: `/sites/${siteId}/settings`, trigger: event.currentTarget })
      return
    }
    if (!onWorkspaceNavigate || route === 'settings') return
    event.preventDefault()
    onWorkspaceNavigate(route)
  }
  const navigation = (label: string, close?: () => void) => <SiteWorkspaceNavigation activeRoute={activeRoute} label={label} showSettings={showSettings} foldIntegrations className={styles.panelNavigation}
    renderItem={({ id, selected, className, content }) => <Link key={id} href={navigationHref(id)} prefetch={onWorkspaceNavigate && id !== 'settings' ? false : undefined} onClick={event => openWorkspace(event, id, close)} aria-current={selected ? 'page' : undefined} className={className}>{content}</Link>} />

  const run = presentation?.run
  const analyzing = run?.state === 'queued' || run?.state === 'running'
  const firstCheckPending = watch && watchFirstCheckPending(watch.state, watch.lastRunAt)

  return <SiteWorkspaceFrame current={{ id: siteId, host, name: ownsSite ? identity.name : host }} panelNavigation={navigation('Site')} mobileHeader={<><Logo variant="lockup" size="sm" href={signedIn ? '/dashboard' : '/'} />
      <ReportMobileNav showAdmin={user?.isAdmin} />
    </>} mobileNavigation={<SiteWorkspaceNavigation activeRoute={activeRoute} label="Mobile Site" showSettings={showSettings} foldIntegrations mobile className={cn(customerMobileBarClass, 'md:hidden')}
      renderItem={({ id, selected, className, content }) => <Link key={id} href={navigationHref(id)} prefetch={onWorkspaceNavigate && id !== 'settings' ? false : undefined} onClick={event => openWorkspace(event, id)} aria-current={selected ? 'page' : undefined} className={className}>{content}</Link>} />}
    overlay={<LazySiteChat key={`${siteId}:${chatFlag?.id ?? 'site'}:${managesSite}`} siteId={siteId}
      host={host} ownsSite={managesSite} ownerId={managesSite ? user?.id ?? null : null} flagId={chatFlag?.id} flagTitle={chatFlag?.title} />}>
        <SiteWorkspaceHeader identity={<>
        {canvasTitle == null ? <h1 tabIndex={-1} className={styles.siteTitle}><Link href={routeHref(siteId, 'home')} prefetch={onWorkspaceNavigate ? false : undefined} onClick={event => openWorkspace(event, 'home')} className={styles.domain}>{host}</Link></h1>
          : <Link href={routeHref(siteId, 'home')} prefetch={onWorkspaceNavigate ? false : undefined} onClick={event => openWorkspace(event, 'home')} className={styles.domain}>{host}</Link>}
        {identityDetail ? <div className={styles.identityDetail}>{identityDetail}</div> : null}
        </>} navigation={null}
          heading={canvasTitle ? <><h1 tabIndex={-1}>{canvasTitle}</h1>{description ? <p>{description}</p> : null}</> : null}
          // When it was checked sits with how often it is checked; the Site's actions follow on the right.
          actions={<><span className={styles.checkStatus}>{analysisStatus ?? (analysisView ? <LiveSiteAnalysisDetails siteId={siteId} /> : analyzing ? <AnalysisDetails statusLabel={run.label} active disconnected={false} /> : null)}</span>{watch ? <SiteMonitoringMenu label={watch.label}
            state={watch.state === 'delayed' || watch.state === 'quota' ? 'attention' : watch.state === 'watching' && !firstCheckPending ? 'healthy' : 'unknown'}
            nextCheck={firstCheckPending ? MONITORING_SCHEDULE_COPY.firstCheckPending : watchNextCheck(watch.state, watch.nextRunAt)}
            reviewRecovery={watch.reviewRecovery}
            priorityChecks={managesSite ? watch.priorityChecks?.map(check => ({
              ...check, href: siteDetailContextHref(`/sites/${encodeURIComponent(siteId)}/outcomes/${encodeURIComponent(check.id)}`,
                { siteId, viewMode: activeRoute === 'settings' ? 'home' : activeRoute, selectedCard: null }) as Route,
            })) : undefined}
            manageLabel={!ownsSite ? SITE_ACTION_COPY.access.monitoring : watch.eligible === false ? MONITORING_COPY.paidMenu : watch.interval ? undefined : SITE_BOARD_COPY.watchSetup}
            manageHref={managesSite ? `/sites/${siteId}/settings#watch` as Route : ownsSite ? undefined : siteContinuationHref(actions.monitoring as 'sign_in' | 'claim', `/sites/${siteId}/settings#watch`) as Route} /> : null}{headerAction}
          </>} />
        {statusMessage ? <p role="status" className="text-sm">{statusMessage}</p> : null}
        {children}
  </SiteWorkspaceFrame>
}
