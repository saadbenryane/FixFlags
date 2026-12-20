'use client'

import { AfterCheckPasskeyPrompt } from '@/components/auth/AfterCheckPasskeyPrompt'


import { AuditFailurePanel } from '@/components/audit/AuditFailurePanel'
import { MONITORING_COPY } from '@/lib/marketing/copy/monitoring'
import { siteViewerManages } from '@/lib/sites/viewer-actions'
import { SiteAnalysisDetails } from '@/components/layout/AnalysisDetails'
import { ProductBoardCard } from '@/components/sites/BoardCard'
import { SiteOverview } from '@/components/sites/SiteOverview'
import { DetectedToolsCard } from '@/components/sites/DetectedToolsCard'
import { SiteTopProblem, detectedBuilder, topProblem } from '@/components/sites/SiteTopProblem'
import { SiteBuilderQuestion } from '@/components/sites/SiteBuilderQuestion'
import { liveActivityLine } from '@/lib/sites/live-activity'
import { GettingStarted } from './GettingStarted'
import { SiteMonitoringAction } from './SiteMonitoringAction'
import { SiteOverviewWorkspace } from '@/components/sites/SiteOverviewWorkspace'
import { OutcomeSummaryCard } from '@/components/sites/OutcomeSummaryCard'
import { SiteActivityPanel } from '@/components/sites/SiteActivityPanel'
import { SiteMonitoringHistory } from '@/components/sites/SiteMonitoringHistory'
import { hasFlagTrend } from '@/lib/sites/monitoring-history'
import { SitePromptCopyButton } from '@/components/sites/SitePromptCopyButton'
import { SiteFixBundleButton } from './SiteFixBundleButton'
import { SitePages } from './SitePages'
import { SiteShell } from '@/components/sites/SiteShell'
import { SiteActionRecovery } from './SiteActionFeedback'
import { SiteActionContinuation } from './SiteActionContinuation'
import { Button } from '@/components/ui/button'
import { UptimeCard } from '@/components/uptime/UptimeCard'
import { useMe } from '@/hooks/useMe'
import { SiteResourceBoundary, useSharedSiteResource } from './SiteResourceBoundary'
import { SITE_BOARD_COPY,WATCH_ALERT_DELIVERY } from '@/lib/marketing/copy-barrel'
import { BOARD_PREVIEW_COPY as B } from '@/lib/marketing/copy/board-preview'
import { SITE_ROUTES } from './SiteWorkspaceNavigation'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import type { SiteHomeView } from '@/lib/sites/application/queries'
import { outcomeCardFreshness,projectSiteBoard } from '@/lib/sites/board-view'
import { type SiteCardArea } from '@/lib/sites/card-areas'
import { cardExecution } from '@/lib/sites/card-execution'
import { siteCheckNotice, siteReviewNote } from '@/lib/sites/check-notice'
import { executeSiteAction } from '@/lib/sites/client-actions'
import { useSiteAction } from '@/hooks/useSiteAction'
import { isDefaultAvailability, outcomeCoverageLabel,UNASSESSED_OUTCOME_SUMMARY } from '@/lib/sites/outcome-state'
import { siteDetailContextHref } from '@/lib/sites/workspace-location'
import { helpHrefForFailureCode } from '@/lib/help/contextual'
import { recoveryReplacesRecheck } from '@/lib/sites/execution-recovery'
import { runBanner } from '@/lib/sites/presentation'
import { formatAlertDate,NO_ALERT_DELIVERY,siteWatchAlertNotice } from '@/lib/sites/watch-alert-notice'
import { ArrowRight, CheckCircle2, RefreshCw } from 'lucide-react'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import type { Route } from 'next'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRef, useState } from 'react'
import { useSiteWorkspaceNavigation } from '@/hooks/useSiteWorkspaceNavigation'
import { SiteCategoryDetails } from './SiteCategoryDetails'
import { SiteFlagPanel } from './SiteFlagPanel'
import { SiteWorkspaceLocationProvider } from './SiteWorkspaceLocation'
import type { SiteBoardView } from '@/lib/sites/workspace-location'

const SiteReleases = dynamic(() => import('./SiteReleases').then(module => module.SiteReleases))
const SiteIntegrationsControls = dynamic(() => import('./SiteIntegrationsControls').then(module => module.SiteIntegrationsControls), {
  loading: () => <p role="status" className="text-sm text-muted-foreground">{SITE_ACTION_COPY.loading}</p>,
})

export type { SiteBoardView } from '@/lib/sites/workspace-location'

function restoreWorkspaceFocus(...targets: Array<HTMLElement | null | undefined>) {
  const target = targets.find(element => element?.isConnected)
    ?? document.querySelector<HTMLElement>('[data-site-content] main h1')
    ?? document.querySelector<HTMLElement>('[data-site-content] main')
  target?.focus({ preventScroll: true })
}

export function SiteBoard(props: Parameters<typeof SiteBoardContent>[0]) {
  return <SiteResourceBoundary siteId={props.siteId} initial={props.initial}><SiteBoardContent {...props} /></SiteResourceBoundary>
}

function SiteBoardContent({ siteId, releaseHistory = false, viewMode: initialViewMode = 'home', initialCategory = null, initialFlag = null }: { siteId: string; initial: SiteHomeView; releaseHistory?: boolean; viewMode?: SiteBoardView; initialCategory?: SiteCardArea | null; initialFlag?: string | null }) {
  const { user } = useMe()
  const signedIn = Boolean(user)
  const { view, refresh, disconnected: updatesDisconnected, readUnavailable } = useSharedSiteResource(siteId)
  const disconnected = updatesDisconnected || Boolean(view.recoveryUnavailable)
  const currentReadUnavailable = readUnavailable || Boolean(view.recoveryUnavailable)
  const ownsSite = view.actions.ownership === 'owner'
  const navigation = useSiteWorkspaceNavigation(siteId, {
    viewMode: initialViewMode, selectedCard: initialViewMode === 'home' ? initialCategory : null, selectedFlag: initialFlag,
  })
  const { viewMode, selectedCard, selectedFlag, openWorkspace, selectCategory, closeFlag } = navigation
  const flagOpener = useRef<HTMLElement | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const { busy, message: toast, error: actionError, submit: submitAction, requestKey, completeIntent } = useSiteAction({ namespace: `site:${siteId}` })
  function openFlag(id: string, trigger?: HTMLElement) {
    flagOpener.current = trigger ?? document.activeElement as HTMLElement
    navigation.openFlag(id)
  }
  const checking = view.presentation.run.state === 'queued' || view.presentation.run.state === 'running'
  /** When setup, connections or an explanation replace a plain recheck, where that recovery lives. */
  function recoveryLink(area?: SiteCardArea) {
    const recovery = area ? view.executionProgress?.categoryRecovery?.[area] : view.executionProgress?.recovery
    const limited = !area || Boolean(view.cards.find(card => card.id === area)?.incompleteReason)
    if (!ownsSite || !limited || !recovery || !recoveryReplacesRecheck(recovery)) return null
    const href = recovery.action === 'access' ? `/sites/${siteId}/settings#${recovery.reasons.some(code => code.includes('FIXTURE') || code === 'PROTECTED_EFFECT_UNRESOLVED' || code === 'ACCOUNT_CHECKS_NOT_ADMITTED') ? 'signup-setup' : 'scan-access'}` : recovery.action === 'connections' ? `/sites/${siteId}?view=integrations#integrations` : helpHrefForFailureCode(recovery.reasons[0])
    return { href, action: recovery.action }
  }
  /** On the overview an area offers only setup it needs; checking again is one action for the whole Site. */
  function categoryRecovery(area: SiteCardArea) {
    const recovery = recoveryLink(area)
    return recovery && recovery.action !== 'inspect' ? <Button asChild variant="ghost" size="sm"><Link href={recovery.href as Route}>{SITE_ACTION_COPY.recovery[recovery.action]}</Link></Button> : null
  }
  function checkAction(area?: SiteCardArea, identifyArea = false, iconOnly = false) {
    const name = area ? view.cards.find(card => card.id === area)?.name ?? area : undefined
    const categoryChecking = area && view.activeRuns.some(run => run.scope === 'CATEGORY' && run.targetLabel === name)
    const recovery = recoveryLink(area)
    // Explain partial coverage beside the summary and keep the recheck action available.
    if (recovery && recovery.action !== 'inspect') return <Button asChild variant="outline" size="sm"><Link href={recovery.href as Route}>{SITE_ACTION_COPY.recovery[recovery.action]}</Link></Button>
    if (recovery && area) return null
    // Compact rows show the short action; the area name stays in the accessible name.
    if (ownsSite) return <Button variant={iconOnly ? 'ghost' : 'outline'} size="sm" className="min-h-11" data-site-return-focus="check" data-site-compact-recheck={iconOnly || undefined} aria-label={name && identifyArea ? SITE_BOARD_COPY.checkAreaAgain(name) : undefined} aria-busy={busy || Boolean(categoryChecking) || undefined} disabled={busy || checking || Boolean(categoryChecking) || currentReadUnavailable} onClick={() => void refreshSiteEvidence(area)}>
      <RefreshCw className={`h-4 w-4${busy || categoryChecking ? ' motion-safe:animate-spin' : ''}`} aria-hidden /><span>{busy ? SITE_BOARD_COPY.starting : checking || categoryChecking ? SITE_BOARD_COPY.checking : name && identifyArea && !iconOnly ? SITE_BOARD_COPY.checkAreaAgain(name) : SITE_BOARD_COPY.checkAgain}</span>
    </Button>
    if (!ownsSite && !checking && view.audit.id) return <SiteActionContinuation
      availability={view.actions.check} destination={`/sites/${siteId}${area ? `?category=${area}` : ''}`} action="check" compact label={name && identifyArea ? SITE_BOARD_COPY.checkAreaAgain(name) : SITE_BOARD_COPY.checkAgain} icon={<RefreshCw aria-hidden />} />
    return null
  }
  const watch = view.watch
  // A view predating alert delivery has no evidence to report, which is
  // 'none' rather than a failure. Absent evidence is not a delivery problem.
  const alert = watch.alert ?? NO_ALERT_DELIVERY
  const notice = siteCheckNotice(view.audit)
  const unfinished = viewMode === 'home' && !checking && !disconnected && !currentReadUnavailable ? recoveryLink() : null
  const overviewNote = disconnected || currentReadUnavailable ? undefined
    : checking ? liveActivityLine(view.executionProgress?.tasks) ?? SITE_ACTION_COPY.execution.live
    : siteReviewNote(view.audit)
  // A Site can be checked on schedule and still never tell the customer anything.
  // The notice is stated rather than implied, because silence here reads as
  // "all clear" when it is the opposite.
  const alertNotice = siteWatchAlertNotice(alert)
  async function startWeeklyMonitoring() {
    await submitAction(signal => executeSiteAction(`/api/sites/${siteId}/watch/activate`, {
      signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ interval: 'weekly', initialTarget: view.site.url }),
    }, 'monitoringActivation'), result => result.firstCheck === 'unavailable'
      ? MONITORING_COPY.checkFailed : MONITORING_COPY.quickStartPending, refresh)
  }

  async function retryCheck() {
    if (!view.audit.id) return
    await submit(signal => executeSiteAction(`/api/reports/${view.audit.id}/retry`, { signal, method: 'POST' }, 'retry'))
  }

  async function verifyOutcome(outcomeId: string) {
    await submit(signal => executeSiteAction(`/api/sites/${siteId}/outcomes/${outcomeId}/verify`, {
        signal,
        method: 'POST', headers: { 'Idempotency-Key': requestKey(`outcome:${outcomeId}`) },
      }, 'run'), `outcome:${outcomeId}`)
  }

  async function refreshSiteEvidence(area?: SiteCardArea) {
    const category = area && !['site', 'uptime'].includes(area) ? area : null
    const intent = category ? `category:${siteId}:${category}` : `site:${siteId}`
    await submit(signal => executeSiteAction(`/api/sites/${siteId}/runs`, {
        signal,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': requestKey(intent),
        },
        body: JSON.stringify(category ? { scope: 'category', area: category } : { scope: 'site', outcomeIds: [] }),
      }, 'run'), intent)
  }

  async function submit(mutation: (signal: AbortSignal) => Promise<unknown>, intent?: string) {
    await submitAction(mutation, () => { if (intent) completeIntent(intent); return SITE_BOARD_COPY.checkStarted }, refresh)
  }

  const { selected, selectedFlags, findingPages, selectedRecommendations, cardsById, visibleCategories,
    confirmedOutcomes, pagesNeedingAttention, summaryItems, technologies, monitoringPoints, timelineEvents } =
    projectSiteBoard(view, siteId, signedIn, checking, selectedCard)
  const banner = runBanner({
    run: view.presentation.run,
    monitoring: view.presentation.monitoring,
    disconnected,
  })
  const primaryProblem = topProblem(view.flags)
  const recentFix = ownsSite ? view.recentVerifiedFix : undefined
  const [reportedBuilder, setReportedBuilder] = useState<string | null>(null)
  // Fix this first owns the one primary button when it shows; copying everything then follows quietly.
  const siteActions = <div role="group" aria-label={B.actions} className="flex flex-wrap items-center gap-2">{view.flags.length ? <SiteFixBundleButton key={siteId} siteId={siteId} availability={view.actions.copy} secondary={Boolean(primaryProblem) && !checking} reveal /> : null}{!checking ? checkAction() : null}</div>

  return (
    <SiteWorkspaceLocationProvider value={{ siteId, viewMode, selectedCard }}><SiteShell siteId={siteId} auditId={view.audit.id ?? undefined} actions={view.actions} activeRoute={viewMode} onWorkspaceNavigate={openWorkspace} title={view.actions.ownership === 'owner' ? view.presentation.identity.name : view.presentation.identity.host} description="" presentation={view.presentation} watch={watch} statusMessage={toast}
      analysisStatus={<SiteAnalysisDetails view={view} disconnected={disconnected} readUnavailable={readUnavailable} onRetry={refresh} />}
      headerAction={viewMode === 'pages' ? !checking ? checkAction() : null : siteActions}
      identityDetail={viewMode === 'home' ? <DetectedToolsCard items={technologies} inline /> : undefined}>
      {view.activeRuns.some(run => run.scope !== 'SITE') ? <section className="rounded-card bg-muted/20 p-4" aria-labelledby="scoped-run-heading">
        <h2 id="scoped-run-heading" className="text-sm font-semibold">{SITE_ACTION_COPY.scopedRun.title}</h2>
        <ul className="mt-2 space-y-1 text-sm">{view.activeRuns.filter(run => run.scope !== 'SITE').map(run => <li key={run.id}>
          {run.status === 'INTERRUPTED' ? SITE_ACTION_COPY.scopedRun.interrupted : run.status === 'RUNNING' ? SITE_ACTION_COPY.scopedRun.running : SITE_ACTION_COPY.scopedRun.queued}: {run.targetLabel ?? SITE_ACTION_COPY.scopedRun.unknown}
        </li>)}</ul>
        <p className="mt-2 text-sm text-muted-foreground">{SITE_ACTION_COPY.scopedRun.retained}</p>
      </section> : null}
      <SiteActionRecovery siteId={siteId} error={actionError} availability={view.actions.check} />
      {viewMode === 'home' && banner?.kind === 'paused' && !notice ? <SiteActivityPanel banner={banner} disconnected={disconnected} /> : null}
      {viewMode === 'home' && notice ? <AuditFailurePanel failureCode={view.audit.failureCode} onRetry={view.presentation.run.recoveryAction === 'retry' ? retryCheck : undefined} retryLoading={busy} /> : null}

      {viewMode === 'home' && alertNotice ? (
      <section className="rounded-card bg-background p-5 shadow-board" role="status">
          <h2 className="text-sm font-semibold">{alertNotice.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {WATCH_ALERT_DELIVERY.undeliveredBody(formatAlertDate(alertNotice.at), watch.covered)}
          </p>
          <Button asChild size="sm" variant="outline" className="mt-3">
            <Link href={alertNotice.actionHref as Route}>{alertNotice.actionLabel}</Link>
          </Button>
        </section>
      ) : null}

      {viewMode === 'home' ? <section id="website-checks" tabIndex={-1} aria-labelledby="website-cards-heading" className="space-y-3">
        <h2 id="website-cards-heading" className="sr-only">{SITE_BOARD_COPY.cardsHeading}</h2>
        <SiteOverviewWorkspace summary={<><SiteOverview host={view.presentation.identity.host}
          lead={primaryProblem ? <SiteTopProblem siteId={siteId} flag={primaryProblem} copyAvailability={view.actions.copy}
            copyReady={view.actions.copy !== 'available' || Boolean(primaryProblem.fix.trim())} technologies={technologies} reportedBuilder={reportedBuilder} onOpen={openFlag}
            // The answer points fix instructions at the owner's tool, so it is asked inside the fix card.
            builderQuestion={siteViewerManages(view.actions) && !detectedBuilder(technologies) ? <SiteBuilderQuestion siteId={siteId} onAnswer={setReportedBuilder} /> : null} /> : undefined} captures={view.captures ?? []} captureAvailability={view.captureAvailability} capturePriority summaryItems={summaryItems}
          notice={overviewNote}
          onSelectSummary={item => {
            if (item.id === 'pages') { openWorkspace('pages'); return }
            const target = document.querySelector<HTMLElement>('[data-attention="true"]') ?? document.getElementById('website-checks')
            target?.focus({ preventScroll: true }); target?.scrollIntoView({ behavior: 'instant', block: 'start' })
          }} />
          {unfinished?.action === 'inspect' && <p className="-my-3 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            {SITE_ACTION_COPY.recovery.inspectLead}
            <Link href={unfinished.href as Route} className="inline-flex min-h-11 items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline">
              {SITE_ACTION_COPY.recovery.inspect}<ArrowRight size={14} aria-hidden />
            </Link>
          </p>}
        </>}
          monitoringAction={!checking && !currentReadUnavailable && siteViewerManages(view.actions) && view.actions.monitoring === 'available'
            ? <SiteMonitoringAction siteId={siteId} watch={watch} site={view.site} busy={busy} onStart={startWeeklyMonitoring} />
            : null}
          recentFix={recentFix ? <section aria-label={B.recentVerifiedFix} className="flex items-start gap-3 rounded-card bg-muted/30 p-4">
            <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-success" aria-hidden />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{B.recentVerifiedFix} <time className="ml-1 inline-block" dateTime={recentFix.verifiedAt}>{formatEvidenceTimestamp(recentFix.verifiedAt)}</time></p>
              <Link href={siteDetailContextHref(`/sites/${encodeURIComponent(siteId)}/flags/${encodeURIComponent(recentFix.flagId)}`, { siteId, viewMode: 'home', selectedCard: null }) as Route} className="inline-flex min-h-11 max-w-full items-center gap-2 text-sm font-medium underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                <span className="min-w-0 [overflow-wrap:anywhere]">{recentFix.title}</span><ArrowRight size={14} className="shrink-0" aria-hidden />
              </Link>
            </div>
          </section> : null}
          trend={hasFlagTrend(monitoringPoints) ? <SiteMonitoringHistory variant="overview" points={monitoringPoints} events={timelineEvents} emptyMessage={B.noHistory} /> : null} uptime={ownsSite ? <div id="category-uptime" tabIndex={-1} className="rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"><UptimeCard siteId={siteId} inactive={watch.state === 'off'} summary={view.uptime ?? null} summaryReadAt={view.readAt}
          verification={confirmedOutcomes.filter(isDefaultAvailability).map(outcome => <OutcomeSummaryCard key={outcome.id}
            compact layout="row" name={SITE_ACTION_COPY.outcome.availability} expectation={outcome.expectation ?? outcome.summary} coverage={outcomeCoverageLabel(outcome.environment, outcome.bindings)} href={siteDetailContextHref(`/sites/${siteId}/outcomes/${encodeURIComponent(outcome.id)}`, { siteId, viewMode, selectedCard }) as Route}
            answer={outcome.summary !== UNASSESSED_OUTCOME_SUMMARY ? outcome.summary : undefined} freshness={outcomeCardFreshness(outcome)}
            state={outcome.state} validUntil={outcome.validUntil} running={outcome.running} />)} /></div> : null}
            items={visibleCategories.map((category) => {
              const card = cardsById.get(category.id)!
              const execution = checking ? cardExecution(card.id, view.executionProgress) : null
              const displayCard = {
                ...card,
                state: disconnected && category.state === 'checking' ? 'unknown' as const : category.state,
                status: execution?.status ?? category.status,
                activity: disconnected ? null : checking && view.executionProgress ? execution ? 'checking' as const : null : card.activity,
                answer: card.id === 'site' && checking && view.presentation.coverage.pagesReached === 0 && category.flagCount === 0
                  ? SITE_ACTION_COPY.execution.pagesChecking
                  : execution && card.id !== 'site' && !card.evidenced && category.flagCount === 0 ? SITE_ACTION_COPY.execution.areaChecking(card.name) : category.answer,
                detail: card.id === 'site' ? pagesNeedingAttention ? B.pagesNeedAttention(pagesNeedingAttention) : null : card.detail,
                openFlagCount: category.flagCount,
                ...(card.id === 'site' ? { facts: [], captureUrl: null, captureAlt: null } : {}),
              }
              return { id: card.id, flagCount: category.flagCount,
                render: (layout: 'card' | 'row') => {
                const Frame = layout === 'row' ? 'div' : 'article'
                return <Frame aria-label={layout === 'card' ? card.name : undefined} id={`category-${card.id}`} tabIndex={-1} className="rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" data-attention={category.flagCount > 0 ? "true" : undefined}><ProductBoardCard compact onOpenFlag={openFlag} layout={layout} card={displayCard} freshness={category.freshness} recoveryAction={card.incompleteReason ? categoryRecovery(card.id) : null} renderFlagCopy={flag => !ownsSite || flag.repairGuidanceReady === true ? <SitePromptCopyButton siteId={siteId} flagId={flag.id} flagTitle={flag.title} availability={view.actions.copy} iconOnly preview={false} /> : null} onOpen={trigger => {
                opener.current = trigger
                selectCategory(card.id)
              }} /></Frame> } }
            })} />
        {ownsSite && !currentReadUnavailable && watch.eligible !== undefined && !checking &&
          <GettingStarted siteId={siteId} flagId={primaryProblem?.id} paid={watch.eligible} />}
        {ownsSite && user && view.audit.status === 'COMPLETED' ? <AfterCheckPasskeyPrompt key={user.id} ownerId={user.id} /> : null}
      </section> : null}

      {viewMode === 'pages' ? <SitePages siteId={siteId} view={view} readUnavailable={currentReadUnavailable} refresh={refresh} onOpenFlag={openFlag} /> : null}
      {viewMode === 'timeline' ? <section id="timeline" aria-labelledby="timeline-heading"><h2 id="timeline-heading" className="sr-only">Timeline</h2>
        {ownsSite && releaseHistory && <SiteReleases key={`releases:${siteId}`} siteId={siteId} timeline />}
        <SiteMonitoringHistory points={monitoringPoints} events={timelineEvents.map(event => ({ ...event,
          onOpenEvidence: 'evidenceHref' in event && event.evidenceHref === `/sites/${siteId}#category-uptime` ? () => openWorkspace('home', 'category-uptime') : undefined,
          flags: 'flags' in event ? event.flags.map(flag => ({ ...flag, onOpen: (trigger: HTMLElement) => openFlag(flag.id, trigger),
          copyAction: view.flags.some(current => (current.id === flag.id || current.sourceFlagId === flag.id) && (view.actions.copy !== 'available' || current.fix.trim()))
            ? <SitePromptCopyButton siteId={siteId} flagId={flag.id} flagTitle={flag.title} availability={view.actions.copy} iconOnly preview={false} /> : null })) : undefined }))} emptyMessage={disconnected ? B.historyUnavailable : checking ? B.historyChecking : view.audit.id ? B.historyMissing : B.noHistory} />
      </section> : null}

      {viewMode === 'integrations' ? <section id="integrations" aria-labelledby="integrations-heading"><div><h2 id="integrations-heading" className="sr-only">Integrations</h2><p className="mt-1 text-sm text-muted-foreground">{B.integrationsBody}</p></div>{ownsSite && <SiteReleases key={`releases:${siteId}`} siteId={siteId} />}<SiteIntegrationsControls key={siteId} siteId={siteId} initial={view.settings} onRefresh={refresh} /></section> : null}

      {selected ? <SiteCategoryDetails selected={selected} selectedFlags={selectedFlags} selectedRecommendations={selectedRecommendations}
        confirmedOutcomes={confirmedOutcomes} findingPages={findingPages} siteId={siteId} view={view} busy={busy}
        checkAction={checkAction} verifyOutcome={verifyOutcome} onOpenFlag={openFlag} onClose={() => selectCategory(null)} restoreFocus={() => restoreWorkspaceFocus(opener.current, document.getElementById(`category-${selected.id}`))} /> : null}
      {selectedFlag ? <SiteFlagPanel siteId={siteId} flagId={selectedFlag} view={view} returnLabel={viewMode === 'home' && selected ? selected.name : SITE_ROUTES.find(([route]) => route === viewMode)?.[1]} onClose={closeFlag} restoreFocus={() => {
        restoreWorkspaceFocus(flagOpener.current, document.querySelector<HTMLElement>('[data-site-return-context="category"][data-state="open"] [data-dialog-title]'))
      }} /> : null}
    </SiteShell></SiteWorkspaceLocationProvider>
  )
}
