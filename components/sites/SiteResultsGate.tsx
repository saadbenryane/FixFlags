'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Route } from 'next'
import { Check, ChevronDown, Flag, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { trackEvent } from '@/lib/analytics/events'
import { SITE_RESULTS_GATE as C } from '@/lib/marketing/copy/site-results-gate'
import { readSitePreview, SITE_PREVIEW_VERSION, SITE_PREVIEW_VERSION_HEADER, unconfirmedPublicPreviewChecks,
  type SitePreviewObservation, type SiteResultsGateView } from '@/lib/sites/results-gate-contract'
import styles from './SiteResultsGate.module.css'
import { fetchJsonWithDeadline } from '@/lib/api/client-request'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { useSiteAction } from '@/hooks/useSiteAction'
import { executeSiteAction, SiteActionError } from '@/lib/sites/client-actions'

export const SITE_RESULTS_GATE_POLL_MS = 3000
const MAX_STATUS_RETRY_MS = 30_000

function observationCopy(observation: SitePreviewObservation) {
  const copy = C.checks[observation.check]
  const response = observation.check === 'page-response' ? observation.pageResponse : undefined
  const http = C.pageResponse
  switch (response?.kind) {
    case 'success': return { body: http.success(response.status) }
    case 'missing_page': return { body: http.missingPage, action: http.notFoundAction }
    case 'redirect_loop': return { body: http.redirectLoop, action: http.redirectLoopAction }
    case 'http_error': return response.status === 404 || response.status === 410
      ? { body: http.notFound(response.status), action: http.notFoundAction }
      : { body: http.httpError(response.status), action: http.httpErrorAction }
    default: return { body: copy[observation.result], action: observation.result === 'attention' ? copy.action : undefined }
  }
}

async function fetchPreviewStatus(siteId: string, signal: AbortSignal) {
  const { response, body } = await fetchJsonWithDeadline(`/api/sites/${encodeURIComponent(siteId)}?scope=preview`, {
    cache: 'no-store', signal, headers: { [SITE_PREVIEW_VERSION_HEADER]: SITE_PREVIEW_VERSION },
  })
  if ([401, 403, 404, 410].includes(response.status)) return { kind: 'access_lost' } as const
  const next = response.ok ? readSitePreview(body, siteId) : null
  if (!next) throw new SiteActionError(C.retryUnconfirmed)
  return next
}

/** A visitor can act on recorded observations and save the same check. */
export function SiteResultsGate({ initial }: { initial: SiteResultsGateView }) {
  return <SiteResultsGateContent key={initial.siteId} initial={initial} />
}

function SiteResultsGateContent({ initial }: { initial: SiteResultsGateView }) {
  const [view, setView] = useState(initial)
  const [disconnected, setDisconnected] = useState(false)
  const [accessLost, setAccessLost] = useState(false)
  const [now, setNow] = useState<number | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const retryControl = useRef<HTMLButtonElement>(null)
  const progressControl = useRef<HTMLElement>(null)
  const restoreRetryFocus = useRef(false)
  const retryRead = useRef<(() => void) | null>(null)
  const checkRetry = useSiteAction({ scope: initial.siteId })
  const saved = !accessLost && view.state === 'saved'
  const unavailable = accessLost || saved || view.state === 'unavailable'
  const running = view.state === 'running' && !unavailable
  // A queued check has not started: no stage is active and nothing is described as running.
  const queued = running && view.queued === true

  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    let pending = false
    let failures = 0
    const visible = () => document.visibilityState !== 'hidden'
    function schedule(delay: number) {
      clearTimeout(timer)
      if (!controller.signal.aborted && !stopped && !pending && visible()) timer = setTimeout(() => void poll(), delay)
    }
    async function poll() {
      if (controller.signal.aborted || stopped || pending || !visible()) return
      pending = true
      try {
        const next = await fetchPreviewStatus(initial.siteId, controller.signal)
        if (controller.signal.aborted) return
        if (next.kind === 'access_lost') {
          stopped = true
          restoreRetryFocus.current = document.activeElement === retryControl.current || document.activeElement === progressControl.current
          setAccessLost(true)
          return
        }
        if (next.kind === 'site_owned') {
          stopped = true
          window.location.reload()
          return
        }
        stopped = next.state !== 'running'
        failures = 0
        restoreRetryFocus.current = document.activeElement === retryControl.current || stopped && document.activeElement === progressControl.current
        setView(next)
        setDisconnected(false)
      } catch {
        if (!controller.signal.aborted) {
          failures++
          setDisconnected(true)
        }
      } finally {
        pending = false
        schedule(Math.min(MAX_STATUS_RETRY_MS, SITE_RESULTS_GATE_POLL_MS * 2 ** failures))
      }
    }
    const resume = () => schedule(0)
    retryRead.current = resume
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    schedule(SITE_RESULTS_GATE_POLL_MS)
    return () => {
      controller.abort()
      clearTimeout(timer)
      retryRead.current = null
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
    }
  }, [running, initial.siteId])

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [running])
  useEffect(() => {
    if (!restoreRetryFocus.current || disconnected && running) return
    restoreRetryFocus.current = false
    heading.current?.focus()
  }, [accessLost, disconnected, running, view])
  const elapsed = view.startedAt && now !== null ? Math.max(0, Math.floor((now - Date.parse(view.startedAt)) / 60_000)) : null

  const destination = `/sites/${encodeURIComponent(view.siteId)}`
  const next = encodeURIComponent(destination)
  const primaryHref = (view.continuation === 'claim' ? `/post-login?next=${next}` : `/sign-up?next=${next}`) as Route
  const observations = unavailable ? [] : [...view.observations].sort((a, b) => Number(b.result === 'attention') - Number(a.result === 'attention'))
  const hasObservations = observations.length > 0
  const unconfirmedChecks = !unavailable && !running ? unconfirmedPublicPreviewChecks(observations) : []
  const retryAuditId = view.retryAuditId
  const emptyCompleted = view.state === 'ready' && !hasObservations
  const clearPreview = view.state === 'ready' && hasObservations && !unconfirmedChecks.length &&
    observations.every(observation => observation.result === 'passed')
  const showSave = hasObservations || !running || view.continuation === 'claim'
  const offerNewCheck = !running && !hasObservations && !retryAuditId
  const [title, body] = saved ? [C.saved.title, view.continuation === 'claim' ? C.saved.otherAccount : C.saved.body]
    : unavailable ? [C.noAccess.title, C.noAccess.body]
    : emptyCompleted ? [C.noObservations.title(view.host), C.noObservations.body]
      : view.state === 'ready' ? [C.ready.title(view.host), clearPreview ? C.ready.passed : C.ready.body]
        : view.state === 'failed' ? [C.failed.title, C.failed.body(view.host)]
          : queued ? [C.queued.title(view.host), C.queued.body] : [C.running.title(view.host), C.running.body]
  const saveNote = view.state === 'failed' ? C.saveFailedNote
    : hasObservations ? C.saveNote : running ? C.savePendingNote : C.saveEmptyNote

  async function requestPreviewRecheck(auditId: string, control: HTMLButtonElement) {
    const activationFocus = document.activeElement
    await checkRetry.submit(async signal => {
      let refusal: unknown
      try {
        const admitted = await executeSiteAction(`/api/reports/${encodeURIComponent(auditId)}/retry`, { method: 'POST', signal }, 'retry')
        if (!admitted.auditId || admitted.siteId !== view.siteId || admitted.auditId === auditId) throw new SiteActionError(C.retryUnconfirmed)
      } catch (error) { refusal = error }
      // A lost POST response may follow a committed retry. Read the same Site
      // before reporting the outcome of the request.
      const next = await fetchPreviewStatus(view.siteId, signal).catch(() => { throw refusal ?? new SiteActionError(C.retryUnconfirmed) })
      if (next.kind === 'results_gate' && next.retryAuditId === auditId) throw refusal ?? new SiteActionError(C.retryUnconfirmed)
      return next
    }, next => {
      restoreRetryFocus.current = document.activeElement === control || document.activeElement === activationFocus
      if (next.kind === 'access_lost') setAccessLost(true)
      else if (next.kind === 'site_owned') window.location.reload()
      else setView(next)
      return null
    })
  }

  const progress = running ? <>
    <ol className={styles.stages} aria-label={title}>
      {C.stages.map((label, index) => {
        const state = index < view.stage ? 'done' : !queued && index === view.stage ? 'active' : 'pending'
        return <li key={label} data-state={state}>
          <span className={styles.mark} aria-hidden="true">
            {state === 'done' ? <Check size={14} /> : state === 'active' ? <Loader2 size={14} className={styles.spin} /> : null}
          </span>
          <span>{label}</span>
          <span className="sr-only">{state === 'done' ? C.stageDone : state === 'active' ? C.stageActive : C.stagePending}</span>
        </li>
      })}
    </ol>
    <div className={styles.timing}>
      {elapsed !== null && Number.isFinite(elapsed) ? <p>{queued ? C.requested(elapsed) : C.elapsed(elapsed)}</p> : null}
      {!queued && view.lastActivityAt ? <p>{C.lastActivity} <time dateTime={view.lastActivityAt}>{formatEvidenceTimestamp(view.lastActivityAt)}</time></p> : null}
    </div>
  </> : null

  return <div className={styles.gate} aria-labelledby="results-gate-title">
    <section className={styles.card}>
      <h1 ref={heading} id="results-gate-title" tabIndex={-1} aria-live="polite">{title}</h1>
      <p className={styles.body}>{body}</p>
      <div aria-live="polite" aria-relevant="additions text">
        {hasObservations && <section className={styles.observations} aria-labelledby="preview-observations-title">
          <h2 id="preview-observations-title">{C.observations}</h2>
          <ul>
            {observations.map((observation, index) => {
              const { check, result } = observation
              const { body, action } = observationCopy(observation)
              const needsAttention = result === 'attention'
              return <li key={check} data-result={result}>
                <span className={styles.resultIcon} aria-hidden>
                  {needsAttention ? <Flag size={16} /> : <Check size={15} />}
                </span>
                <div>
                  <div className={styles.observationHeading}>
                    <h3>{C.checks[check].title}</h3>
                    {needsAttention ? <span>{C.attention}</span> : null}
                  </div>
                  <p>{body}</p>
                  {action && <div className={styles.advice}>
                    <strong>{index === 0 ? C.firstAction : C.nextAction}</strong>
                    <p>{action}</p>
                  </div>}
                </div>
              </li>
            })}
          </ul>
        </section>}
        {hasObservations && unconfirmedChecks.length > 0
          ? <p className={styles.body}>{C.unconfirmedChecks(unconfirmedChecks.map(check => C.checks[check].title.toLowerCase()))}</p>
          : null}
      </div>
      {running && hasObservations ? <details className={styles.progress}>
        <summary ref={progressControl}>{C.progressDetails}<ChevronDown size={16} aria-hidden="true" /></summary>
        {progress}
      </details> : progress}
      {running ? <div className="space-y-2 text-sm text-muted-foreground">
        {!queued && elapsed !== null && elapsed >= 3 ? <p>{C.slow}</p> : null}
        {disconnected ? <div className="mt-3 space-y-2"><p role="status">{C.disconnected}</p><Button ref={retryControl} variant="outline" onClick={() => retryRead.current?.()}>{C.retry}</Button></div> : null}
      </div> : null}
      {!unavailable && view.state === 'failed' && !hasObservations && <p className={styles.body}>{C.unavailable}</p>}
      {saved ? <div className={styles.actions}>
        <Button asChild size="lg">{view.continuation === 'sign_in'
          ? <Link href={`/sign-in?next=${next}` as Route}>{C.saved.action}</Link>
          : <Link href="/dashboard">{C.noAccess.saved}</Link>}</Button>
      </div> : unavailable ? <div className={styles.actions}>
        <Button asChild size="lg"><Link href="/#analyze">{C.noAccess.start}</Link></Button>
        <p className={styles.signIn}><Link href={view.continuation === 'claim' ? '/dashboard' : '/sign-in?next=%2Fdashboard'}>{C.noAccess.saved}</Link></p>
      </div> : <div className={styles.actions}>
        {retryAuditId ? <>
          <Button type="button" size="lg" aria-disabled={checkRetry.busy} aria-busy={checkRetry.busy} className="w-full"
            onClick={event => void requestPreviewRecheck(retryAuditId, event.currentTarget)}>{checkRetry.busy ? C.retryingCheck : view.state === 'ready' ? C.recheckPage : C.retryCheck}</Button>
          {checkRetry.error ? <p role="status" className={styles.note}>{checkRetry.error.message}</p> : null}
        </> : null}
        {offerNewCheck && <Button asChild size="lg"><Link href="/#analyze">{C.noAccess.start}</Link></Button>}
        {showSave && <>
          <p className={styles.note}>{saveNote}</p>
          <Button asChild size="lg" variant={retryAuditId || offerNewCheck ? 'outline' : 'default'}>
            {view.continuation === 'claim' ? <Link href={primaryHref}>{C.claim}</Link>
              : <Link href={primaryHref} onClick={() => trackEvent('report_signup_cta_clicked', { from: 'results_gate' })}>{C.signUp}</Link>}
          </Button>
        </>}
        <p className="flex flex-wrap gap-x-5"><Link href="/how-it-works#sample" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">{C.sample}</Link>
          <Link href="/help" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">{C.help}</Link>
        </p>
        {view.continuation === 'sign_in' ? <p className={styles.signIn}>{C.signInLead}{' '}
          <Link href={`/sign-in?next=${next}` as Route}>{C.signIn}</Link></p> : null}
      </div>}
    </section>
  </div>
}
