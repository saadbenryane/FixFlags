'use client'

import { Button } from '@/components/ui/button'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import { SITE_DASHBOARD_COPY as C } from '@/lib/marketing/copy/site-dashboard'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import type { SiteHomeView } from '@/lib/sites/site-home'
import { FlagEvidenceDetails } from './FlagEvidenceDetails'
import { MONITORING_COPY } from '@/lib/marketing/copy/monitoring'
import { SiteFlagActions } from './SiteFlagActions'
import { SitePromptAccessActions } from './SiteActionContinuation'
import { BoardDetails } from './BoardDetails'
import { FlagVerificationNotice } from './FlagVerificationNotice'
import { RecordedTime } from './RecordedTime'
import { MissingPageObservation } from './MissingPageObservation'
import { FLAG_PAGE_COPY } from '@/lib/marketing/copy/flag-page'
import { RecordedPageLink, recordedPathLabel } from './RecordedPageLink'

import type { useSiteFlagDetail } from '@/hooks/useSiteFlagDetail'

export function SiteFlagContent({ siteId, flagId, view, seed, resource }: {
  siteId: string; flagId: string | null; view: SiteHomeView; seed?: SiteHomeView['flags'][number]; resource: ReturnType<typeof useSiteFlagDetail>;
}) {
  const key = `${siteId}:${flagId}`
  const { data, failed, stale, refreshing, retry } = resource
  const flag = data?.flag
  // Retained detail owns its recorded evidence. During a lifecycle refresh,
  // the current Site snapshot owns status and verification activity.
  const current = stale && seed ? seed : flag
  const resolved = current?.status === 'FIXED' || current?.status === 'VERIFIED'
  const dismissed = current?.status === 'DISMISSED' || current?.status === 'IGNORED'
  const verifying = stale && seed ? seed.verificationState === 'verifying' : flag?.verifying
  const needsReview = current?.status === 'UNVERIFIED' && !verifying
  const sourceFlagId = current?.sourceFlagId ?? current?.id
  const activeVerificationAuditId = verifying && sourceFlagId === (flag?.sourceFlagId ?? flag?.id) ? flag?.activeVerificationAuditId : null
  const observation = data?.missingPage
  const showObservation = !!observation && !resolved && !dismissed && !stale && !failed
  const otherPaths = [...new Set(flag?.affectedPaths ?? [])].filter(path => path !== flag?.pageUrl)
  const repairActions = flag ? <>
      {view.actions.copy === 'available' && !resolved && !dismissed ? <SiteFlagActions compact evidenceFirst={needsReview} key={key}
        siteId={siteId} flagId={sourceFlagId ?? flag.id} referenceFlagId={flagId ?? flag.id} sourceAuditId={flag.sourceAuditId}
        initial={view} initialFix={flag.fix} repairGuidance={flag.repairGuidance} verifying={verifying}
        initialVerificationAuditId={activeVerificationAuditId} onVerificationSettled={retry} /> :
        view.actions.copy !== 'available' ? <SitePromptAccessActions availability={view.actions.copy} destination={`/sites/${siteId}?flag=${encodeURIComponent(flagId ?? '')}`} label={SITE_BOARD_COPY.copyPrompt} /> : null}
  </> : null
  return <>
    {flag && failed ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-control bg-muted/30 p-3 text-sm"><p>{C.flagRefreshFailed}</p><Button variant="outline" size="sm" loading={refreshing} loadingLabel={SITE_ACTION_COPY.loading} onClick={() => void retry()}>{SITE_ACTION_COPY.retryResults}</Button></div>
      : flag && stale ? <p role="status" className="text-xs text-muted-foreground">{refreshing ? C.flagRefreshing : C.flagPrevious}</p> : null}
    {flag ? <>
      {resolved ? <p role="status" className="rounded-control bg-muted/30 p-4 text-sm">{C.flagResolved}</p> : null}
      {resolved && !stale && !failed && flag.checkId === 'broken-internal-links' && view.actions.ownership === 'owner'
        ? <p className="text-sm text-muted-foreground">{MONITORING_COPY.recoveryScope[view.watch.state]}</p> : null}
      {!resolved && !dismissed && !verifying && !stale && flag.verificationFeedback ? <FlagVerificationNotice feedback={flag.verificationFeedback} /> : null}
      {!resolved && !stale && !failed && !(showObservation && observation.detectedAt) &&
        <RecordedTime label={FLAG_PAGE_COPY.recorded} value={flag.recordedAt} />}
      {showObservation && <MissingPageObservation observation={observation} siteId={siteId}
        open={!needsReview && !verifying} fromRelease={data?.fromRelease} releaseReportedAt={data?.releaseReportedAt} />}
      {!needsReview ? repairActions : null}
      {flag.pageUrl || otherPaths.length ? <div className="text-sm">
        <p className="text-xs font-medium text-muted-foreground">{C.seenOn}</p>
        <ul className="mt-1 flex flex-wrap gap-x-4">{[flag.pageUrl, ...otherPaths].filter((path): path is string => Boolean(path)).map(path => <li key={path} className="break-all"><RecordedPageLink url={path}
          className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-control underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{recordedPathLabel(path)}</RecordedPageLink></li>)}</ul>
      </div> : null}
      <section className="space-y-4" aria-label={SITE_BOARD_COPY.flagEvidence}>
          {data?.capture ? <BoardDetails image={{ src: data.capture.url, alt: SITE_BOARD_COPY.flagCaptureAlt }} checkedAt={data.capture.recordedAt} checkedLabel={SITE_BOARD_COPY.captureRecorded} /> : observation ? null : <p className="text-xs text-muted-foreground">{C.captureMissing}</p>}
          <div className="space-y-3">
            <FlagEvidenceDetails hideObservation={showObservation}
              observed={observation ? FLAG_PAGE_COPY.response(observation.path, observation.status) : flag.evidenceMissing ? null : flag.evidence} expected={flag.expectedBehavior} diagnosis={flag.problem}
              factsClassName="grid gap-3 text-sm sm:grid-cols-2 [&>div]:rounded-control [&>div]:bg-muted/30 [&>div]:p-4"
              observedLabel={resolved ? C.previousObservation : undefined}
              supportingObservations={flag.supportingObservations.map(item => ({ ...item, references: item.references.map(reference => ({ ...reference, selector: reference.selector })) }))} supportingEvidenceUnreadable={flag.supportingEvidenceUnreadable} />
          </div>
          {flag.performanceEvidenceSource ? <p className="text-xs leading-relaxed text-muted-foreground">{SITE_ACTION_COPY.flagEvidence[flag.performanceEvidenceSource]}</p> : null}
          {flag.viewport ? <p className="text-muted-foreground">{flag.viewport}</p> : null}
      </section>
      {needsReview ? repairActions : null}
    </> : failed ? <div role="status" className="space-y-3"><p>{C.flagUnavailable}</p><Button variant="outline" loading={refreshing} loadingLabel={SITE_ACTION_COPY.loading} onClick={() => void retry()}>{SITE_ACTION_COPY.retryResults}</Button></div> : <p role="status" className="text-sm text-muted-foreground">{C.loadingFlag}</p>}
  </>
}
