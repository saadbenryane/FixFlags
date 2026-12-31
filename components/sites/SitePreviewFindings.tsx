import { Check, ChevronDown, Flag, Info } from 'lucide-react'
import { SITE_RESULTS_GATE as C } from '@/lib/marketing/copy/site-results-gate'
import type { PageResponseFact } from '@/lib/audit/checks/page-response-fact'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { isPreviewSecurityCheck, type SitePreviewObservation, type SiteResultsGateView } from '@/lib/sites/results-gate-contract'
import styles from './SiteResultsGate.module.css'

function observationCopy(observation: SitePreviewObservation) {
  if (observation.check === 'link-failure') {
    const { action, response } = observation.linkFailure
    const copy = C.linkFailure
    const title = copy.title(action)
    switch (response.kind) {
      case 'not_found': return { title, body: copy.missing(response.status), action: copy.restore }
      case 'render_error': return { title, body: copy.soft, action: copy.restore }
      case 'redirect_loop': return { title, body: copy.loop, action: copy.redirect }
      case 'server_error': return { title, body: copy.server(response.status), action: copy.investigate }
    }
  }
  const copy = C.checks[observation.check]
  const response = observation.check === 'page-response' ? observation.pageResponse : undefined
  const http = C.pageResponse
  switch (response?.kind) {
    case 'success': return { body: http.success(response.status) }
    case 'missing_page': return { title: http.missingTitle, body: http.missingPage, action: http.notFoundAction }
    case 'redirect_loop': return { title: http.loopTitle, body: http.redirectLoop, action: http.redirectLoopAction }
    case 'http_error': return response.status === 404 || response.status === 410
      ? { title: http.missingTitle, body: http.notFound(response.status), action: http.notFoundAction }
      : { title: http.errorTitle, body: http.httpError(response.status), action: http.httpErrorAction }
    default: return { body: copy[observation.result], action: observation.result === 'attention' ? copy.action : undefined }
  }
}

type CheckName = keyof typeof C.checks

type Comparison = { previous: NonNullable<SiteResultsGateView['previousPage']>, startedAt: string }

type PageObservation = Extract<SitePreviewObservation, { check: 'page-response' }>

function ResponseStep({ label, startedAt, fact, result }: {
  label: string, startedAt: string, fact?: PageResponseFact, result?: PageObservation['result']
}) {
  const copy = C.comparison
  const withoutStatus = result === 'passed' ? copy.passedWithoutStatus
    : result === 'attention' ? copy.failedWithoutStatus : copy.unknown
  const value = !fact ? withoutStatus : fact.kind === 'missing_page' ? copy.missing
    : fact.kind === 'redirect_loop' ? copy.redirect : copy.status(fact.status)
  const Icon = !fact ? Info : fact.kind === 'success' ? Check : Flag
  return <div data-response={!fact ? 'unknown' : fact.kind === 'success' ? 'passed' : 'attention'}>
    <dt>{label}</dt>
    <dd>
      <strong><Icon size={16} aria-hidden />{value}</strong>
      <time dateTime={startedAt}>{formatEvidenceTimestamp(startedAt, 'second')}</time>
    </dd>
  </div>
}

function PageComparison({ previous, startedAt, page }: Comparison & {
  page?: PageObservation
}) {
  const copy = C.comparison
  const current = page?.pageResponse
  const title = !current ? copy.unconfirmed : current.kind === 'success' ? copy.recovered : copy.repeated
  const advice = page?.result === 'attention' ? observationCopy(page).action : !current ? copy.next : null
  return <section className={styles.comparison} aria-labelledby="preview-comparison-title">
    <h2 id="preview-comparison-title">{title}</h2>
    <dl>
      <ResponseStep label={copy.earlier} startedAt={previous.startedAt} fact={previous.response} />
      <ResponseStep label={copy.later} startedAt={startedAt} fact={current} result={page?.result} />
    </dl>
    {advice && <p>{advice}</p>}
  </section>
}

/** Keep urgent visitor failures ahead of metadata even when receipts arrive out of order. */
export function SitePreviewFindings({ observations, unconfirmedChecks, comparison }: {
  comparison?: Comparison
  observations: readonly SitePreviewObservation[]
  unconfirmedChecks: readonly CheckName[]
}) {
  const page = observations.find(item => item.check === 'page-response')
  const failedPage = page?.result === 'attention'
  const security = observations.some(item => isPreviewSecurityCheck(item.check))
  // The connection is still observable when the HTML belongs to an error page.
  const pageDetails = observations.filter(item => item.check !== 'page-response' && item.check !== 'link-failure' &&
    item.check !== 'https' && item.check !== 'tls-certificate')
  const priority = (item: SitePreviewObservation) => item.result === 'passed' ? 4
    : item.check === 'page-response' ? 0 : item.check === 'link-failure' ? 1 : isPreviewSecurityCheck(item.check) ? 2 : 3
  const deferred = failedPage && pageDetails.length > 0
  const ordered = observations
    .filter(item => item.check === 'page-response' ? !comparison : !failedPage || item.check === 'link-failure' || item.check === 'https' || item.check === 'tls-certificate')
    .sort((a, b) => priority(a) - priority(b))
  const missing = comparison ? unconfirmedChecks.filter(check => check !== 'page-response') : unconfirmedChecks
  return <div aria-live="polite" aria-relevant="additions text">
    {comparison && <PageComparison {...comparison} page={page} />}
    {ordered.length > 0 && <section className={styles.observations} aria-labelledby="preview-observations-title">
      <h2 id="preview-observations-title" className="sr-only">{C.observations}</h2>
      <ul>
        {ordered.map((observation, index) => {
          const { check, result } = observation
          const { title, body, action } = observationCopy(observation)
          const problem = result === 'attention'
          return <li key={check} data-result={result}>
            <span className={styles.resultIcon} aria-hidden>
              {problem ? <Flag size={16} /> : <Check size={15} />}
            </span>
            <div>
              <h3>
                <span className="sr-only">{problem ? C.attention : C.passed}. </span>
                {observation.result === 'attention' ? title ?? C.problems[check] : C.checks[observation.check].title}
              </h3>
              <p>{body}</p>
            </div>
            {action && <div className={styles.advice}>
              <strong>{index === 0 ? C.firstAction : C.nextAction}</strong>
              <p>{action}</p>
            </div>}
          </li>
        })}
      </ul>
    </section>}
    {security && <p className={styles.note}>{C.securityScope}</p>}
    {deferred && <details className={styles.progress}>
      <summary>{C.otherObservations}<ChevronDown size={16} aria-hidden="true" /></summary>
      <p className={styles.note}>{C.errorPageNote}</p>
      <ul className={styles.secondaryFacts}>
        {pageDetails.map(({ check, result }) => <li key={check}>
          {result === 'attention' ? C.problems[check] : C.checks[check].passed}
        </li>)}
      </ul>
    </details>}
    {observations.length > 0 && missing.length > 0 && <p className={styles.coverage}><Info size={16} aria-hidden />
      {C.unconfirmedChecks(missing.map(check => check === 'tls-certificate' ? C.checks[check].title : C.checks[check].title.toLowerCase()))}
    </p>}
  </div>
}
