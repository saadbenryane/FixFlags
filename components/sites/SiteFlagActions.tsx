'use client'

import Link from 'next/link'
import type { RepairGuidanceState } from '@/lib/improvements/repair-guidance'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { AgentFlagReview } from './FixPromptCard'
import { SitePromptCopyButton } from '@/components/sites/SitePromptCopyButton'
import type { SiteResourceUpdate } from '@/hooks/useSiteResource'
import { SiteResourceBoundary, useSharedSiteResource } from './SiteResourceBoundary'
import type { SiteHomeView } from '@/lib/sites/application/queries'
import { useSiteAction } from '@/hooks/useSiteAction'
import { executeSiteAction, fetchSiteActionJson, isSiteRunConflict, refreshAfterVerificationConflict, SiteActionError } from '@/lib/sites/client-actions'
import { flagVerificationStatusSchema } from '@/lib/sites/flag-panel'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { SITE_DASHBOARD_COPY } from '@/lib/marketing/copy/site-dashboard'
import { SiteActionFeedback } from './SiteActionFeedback'
import styles from './SiteFlagActions.module.css'
import { readVerificationIntent, startVerificationIntent, completeVerificationIntent } from '@/lib/sites/client-verification-intent'

type SiteFlagActionsProps = { compact?: boolean; evidenceFirst?: boolean; siteId: string; flagId: string; referenceFlagId?: string; initial: SiteHomeView; initialVerificationAuditId?: string | null; verifying?: boolean; repairGuidance: RepairGuidanceState; initialFix?: string; sourceAuditId?: string; onVerificationSettled?: () => Promise<unknown> }
export function SiteFlagActions(props: SiteFlagActionsProps) {
  const selection = JSON.stringify([props.initial.site.userId, props.siteId, props.flagId, props.referenceFlagId ?? props.flagId, props.sourceAuditId ?? null])
  return <SiteResourceBoundary siteId={props.siteId} initial={props.initial}><SiteFlagActionsContent key={selection} {...props} selection={selection} /></SiteResourceBoundary>
}

function SiteFlagActionsContent({ compact = false, evidenceFirst = false, siteId, flagId, referenceFlagId = flagId, initialVerificationAuditId = null, verifying = false, repairGuidance, initialFix, sourceAuditId, onVerificationSettled, selection }: SiteFlagActionsProps & { selection: string }) {
  const router = useRouter()
  const { busy, message, error, submit, clearFeedback } = useSiteAction({ scope: selection })
  const { view, refresh, disconnected } = useSharedSiteResource(siteId, observeSource)
  const currentFlag = [...view.flags, ...view.recommendations, ...view.resolvedFlags]
    .find(flag => (flag.sourceFlagId ?? flag.id) === flagId)
  const currentGuidance = currentFlag?.repairGuidance ?? repairGuidance
  const guidance = currentFlag?.fix ?? initialFix
  const [submittedAuditId, setSubmittedAuditId] = useState<string | null>(null)
  const verificationAuditId = submittedAuditId ?? initialVerificationAuditId
  const verification = useSWR(verificationAuditId ? ['flag-verification', selection, siteId, flagId, verificationAuditId] as const : null,
    async ([, , site, flag, audit]) => {
      const { response, body } = await fetchSiteActionJson(`/api/sites/${encodeURIComponent(site)}/flags/${encodeURIComponent(flag)}?verification=${encodeURIComponent(audit)}`, { cache: 'no-store' })
      const result = flagVerificationStatusSchema.safeParse(body)
      if (!response.ok || !result.success || result.data.auditId !== audit) throw new SiteActionError(SITE_ACTION_COPY.updatesDisconnected)
      return result.data
    }, { revalidateOnMount: false, refreshInterval: status => status?.verifying === false ? 0 : 2500 })
  const completion = useSWR(verificationAuditId && verification.data?.verifying === false
    ? ['flag-verification-result', selection, verificationAuditId] as const : null, async ([, , audit]) => {
    await refresh()
    await onVerificationSettled?.()
    return audit
  }, { shouldRetryOnError: false, revalidateIfStale: false, revalidateOnFocus: false, revalidateOnReconnect: false })
  const settledAudit = useRef<string | null>(null)
  const checkFinished = Boolean(verificationAuditId && verification.data?.verifying === false)
  const awaitingResult = checkFinished && completion.data !== verificationAuditId
  const checking = (verificationAuditId ? !checkFinished : verifying) || currentFlag?.verificationState === 'verifying'
  const verificationPending = checking || awaitingResult
  const verificationBusy = busy || (awaitingResult ? !completion.error || completion.isValidating : checking)
  const verificationCopy = SITE_ACTION_COPY.verificationResult
  const verifyLabel = awaitingResult ? completion.error && !completion.isValidating ? verificationCopy.finished : verificationCopy.loading
    : busy || checking ? SITE_BOARD_COPY.verifying : SITE_BOARD_COPY.verifyFix
  const feedbackMessage = (!checking || checkFinished) && message === SITE_BOARD_COPY.verificationStarted ? null : message
  const siteCheckInProgress = view.activeRuns.some(run => run.status !== 'INTERRUPTED')
  const runConflict = isSiteRunConflict(error)
  const [restoredIntent] = useState(() => readVerificationIntent(selection, referenceFlagId))
  const intent = useRef(restoredIntent)
  const [changeSummary, setChangeSummary] = useState(intent.current?.changeSummary ?? '')
  const [verifyOpen, setVerifyOpen] = useState(false)
  const guidanceActions = useRef<HTMLDivElement | null>(null)
  const guidanceRefreshRequested = useRef(false)
  const lastGuidancePublication = useRef<string | null>(null)
  function observeSource(update: SiteResourceUpdate) {
    if (verificationAuditId && verification.data?.verifying !== false && (update.type === 'reconnected' ||
      update.notice.auditId === verificationAuditId && update.notice.kind === 'finalize' &&
      ['COMPLETED', 'BLOCKED', 'EXHAUSTED'].includes(update.notice.state))) void verification.mutate().catch(() => { /* Retry the exact read. */ })
    if (currentFlag || !sourceAuditId || repairGuidance !== 'pending') return
    if (update.type === 'projection') {
      const { notice } = update
      if (notice.auditId !== sourceAuditId || notice.kind !== 'prescription' ||
        !['COMPLETED', 'BLOCKED', 'EXHAUSTED'].includes(notice.state)) return
      const publication = JSON.stringify(['historical', siteId, flagId, notice.taskId, notice.state, notice.observationReference])
      if (lastGuidancePublication.current === publication) return
      lastGuidancePublication.current = publication
    }
    // A notice requests a source read. It never establishes guidance readiness.
    router.refresh()
  }
  useEffect(() => { guidanceRefreshRequested.current = false; lastGuidancePublication.current = null }, [siteId, flagId])
  useEffect(() => {
    if (currentGuidance === 'pending' || !currentFlag ||
      currentGuidance === repairGuidance && (initialFix === undefined || currentFlag.fix === initialFix)) return
    const publication = JSON.stringify([siteId, flagId, currentGuidance, currentFlag.fix])
    if (lastGuidancePublication.current === publication) return
    lastGuidancePublication.current = publication
    // The live source enables actions immediately; refresh the server-rendered
    // explanation once without changing navigation or the customer's draft.
    router.refresh()
  }, [siteId, flagId, currentFlag, currentGuidance, repairGuidance, initialFix, router])
  useEffect(() => {
    if (!guidanceRefreshRequested.current || currentGuidance === 'pending') return
    guidanceRefreshRequested.current = false
    if (document.activeElement === document.body) guidanceActions.current?.querySelector<HTMLElement>('button:not(:disabled), a[href]')?.focus()
  }, [currentGuidance])


  useEffect(() => {
    if (!verificationAuditId || completion.data !== verificationAuditId || settledAudit.current === verificationAuditId) return
    settledAudit.current = verificationAuditId
    setSubmittedAuditId(null)
    if (!onVerificationSettled) router.refresh()
  }, [verificationAuditId, completion.data, onVerificationSettled, router])

  async function verify() {
    if (verificationPending || siteCheckInProgress) return
    if (intent.current?.flagId !== referenceFlagId) intent.current = startVerificationIntent(selection, referenceFlagId, changeSummary)
    // Keep the original declaration with its retry key while its result is
    // uncertain, including a selection change within this action surface.
    const submitted = intent.current
    setChangeSummary(submitted.changeSummary)
    await submit(async signal => {
      const body = await executeSiteAction(`/api/sites/${siteId}/flags/${referenceFlagId}/verify`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': submitted.key,
        },
        body: JSON.stringify({ changeSummary: submitted.changeSummary }),
      }, 'flagVerify').catch(error => refreshAfterVerificationConflict(error, signal, refresh))
      if (body.siteId !== siteId || body.flagId !== referenceFlagId) throw new SiteActionError(SITE_ACTION_COPY.invalidResponse)
      return body
    }, body => {
      completeVerificationIntent(selection, submitted); intent.current = null
      setSubmittedAuditId(body.verificationAuditId)
      setVerifyOpen(false)
      return SITE_BOARD_COPY.verificationStarted
    }, async signal => { await refresh(); if (!signal.aborted) router.refresh() })
  }

  const repairInstructions = <div ref={guidanceActions}>
    {currentGuidance === 'ready' ? <>
      <div className={!compact && !evidenceFirst ? '[&>span]:w-full [&_button]:w-full' : undefined}>
        <SitePromptCopyButton key={`${siteId}:${referenceFlagId}`} siteId={siteId} flagId={referenceFlagId} sourceFlagId={flagId} presentation={compact ? 'preview' : 'button'} />
      </div>
      <AgentFlagReview siteId={siteId} flagId={flagId} />
      {!compact && guidance?.trim() ? <details className={styles.guidance}>
        <summary>{SITE_BOARD_COPY.readFixGuidance}<ChevronDown size={14} aria-hidden /></summary>
        <p>{guidance}</p>
      </details> : null}
    </> : <div className="space-y-3 rounded-card bg-muted/30 p-4">
      <p role="status" className="text-sm leading-relaxed text-muted-foreground">{SITE_ACTION_COPY.repairGuidance[currentGuidance]}</p>
      {currentGuidance === 'pending' ? <Button type="button" variant="outline" onClick={() => { guidanceRefreshRequested.current = true; router.refresh() }}>{SITE_ACTION_COPY.repairGuidance.refresh}</Button>
        : <Button variant="outline" asChild><Link href={`/sites/${siteId}`}>{SITE_ACTION_COPY.repairGuidance.overview}</Link></Button>}
    </div>}
  </div>
  const recheck = <>
    <Button className={compact || evidenceFirst ? undefined : 'w-full'} variant="outline" disabled={busy || verificationPending} aria-busy={verificationBusy || undefined} onClick={() => { clearFeedback(); setVerifyOpen(true) }}>
      <ShieldCheck aria-hidden="true" />{verifyLabel}
    </Button>
    {!verifyOpen ? <SiteActionFeedback message={feedbackMessage} error={error} siteId={siteId} /> : null}
  </>

  return (
    <div className={styles.actions}>
      {evidenceFirst ? <div className="space-y-3">
        {recheck}
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{SITE_DASHBOARD_COPY.previousFixInstructions}</summary>
          <div className="mt-3">{!compact && currentGuidance === 'ready' ? <p className={styles.description}>{SITE_BOARD_COPY.fixStepBody}</p> : null}{repairInstructions}</div>
        </details>
      </div> : compact ? <div className="space-y-3">
        {repairInstructions}
        {recheck}
      </div> : <ol className={styles.steps}>
        <li>
          <span className={styles.number} aria-hidden="true">1</span>
          <div className={styles.step}>
            <h3>{SITE_BOARD_COPY.fixStep}</h3>
            {currentGuidance === 'ready' ? <p className={styles.description}>{SITE_BOARD_COPY.fixStepBody}</p> : null}
            {repairInstructions}
          </div>
        </li>

        <li>
          <span className={styles.number} aria-hidden="true">2</span>
          <div className={styles.step}>
            <h3>{SITE_BOARD_COPY.verifyStep}</h3>
            <p className={styles.description}>{SITE_BOARD_COPY.verifyStepBody}</p>
            {recheck}
          </div>
        </li>
      </ol>}
      {awaitingResult && completion.error ? <div className="space-y-2">
        <p role="status" className="text-sm text-muted-foreground">{verificationCopy.unavailable}</p>
        <Button variant="outline" loading={completion.isValidating} loadingLabel={verificationCopy.loading}
          onClick={() => void completion.mutate().catch(() => { /* Keep the result read error visible. */ })}>{verificationCopy.refresh}</Button>
      </div> : disconnected || verification.error ? <div className="space-y-2">
        <p role="status" className="text-sm text-muted-foreground">{SITE_ACTION_COPY.updatesDisconnected}</p>
        {verification.error && !checkFinished ? <Button variant="outline" loading={verification.isValidating} loadingLabel={SITE_ACTION_COPY.loading}
          onClick={() => void verification.mutate().catch(() => { /* Keep the check status error visible. */ })}>{verificationCopy.refreshStatus}</Button> : null}
      </div> : null}
      <Dialog open={verifyOpen} onOpenChange={setVerifyOpen}>
        <DialogContent header={<DialogTitle>{SITE_BOARD_COPY.verifyFix}</DialogTitle>}>
          <DialogDescription>{SITE_BOARD_COPY.verifyDescription}</DialogDescription>
          <div className="space-y-1">
            <label htmlFor="flag-change-summary" className="text-sm font-medium">{SITE_BOARD_COPY.changeLabel}</label>
            <p id="flag-change-summary-hint" className="text-xs text-muted-foreground">{SITE_BOARD_COPY.changeHint}</p>
            <Textarea id="flag-change-summary" className="max-sm:text-base" aria-describedby="flag-change-summary-hint" value={changeSummary} onChange={(event) => setChangeSummary(event.target.value)} readOnly={Boolean(intent.current)} maxLength={2000} rows={3} placeholder={SITE_BOARD_COPY.changePlaceholder} />
          </div>
          {siteCheckInProgress && !verificationPending ? <p role="status" className="text-sm text-muted-foreground">{SITE_ACTION_COPY.verificationBlockedByRun}</p> : null}
          <SiteActionFeedback message={siteCheckInProgress && runConflict ? null : message} error={siteCheckInProgress && runConflict ? null : error} siteId={siteId} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setVerifyOpen(false)}>{SITE_ACTION_COPY.cancel}</Button>
            <Button type="button" variant="default" loading={busy} disabled={verificationPending || siteCheckInProgress} aria-busy={verificationBusy || undefined} onClick={() => void verify()}>{verifyLabel}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
