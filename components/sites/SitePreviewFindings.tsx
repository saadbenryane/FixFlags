import { Check, Flag, Info } from 'lucide-react'
import { SITE_RESULTS_GATE as C } from '@/lib/marketing/copy/site-results-gate'
import type { SitePreviewObservation } from '@/lib/sites/results-gate-contract'
import styles from './SiteResultsGate.module.css'

function observationCopy(observation: SitePreviewObservation) {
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

type CheckName = SitePreviewObservation['check']

/** Keep urgent visitor failures ahead of metadata even when receipts arrive out of order. */
export function SitePreviewFindings({ observations, unconfirmedChecks }: {
  observations: readonly SitePreviewObservation[]
  unconfirmedChecks: readonly CheckName[]
}) {
  const priority = (item: SitePreviewObservation) => item.result === 'passed' ? 2 : item.check === 'page-response' ? 0 : 1
  const ordered = [...observations].sort((a, b) => priority(a) - priority(b))
  return <div aria-live="polite" aria-relevant="additions text">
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
                {problem ? title ?? C.problems[check] : C.checks[check].title}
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
      {unconfirmedChecks.length > 0 && <p className={styles.coverage}><Info size={16} aria-hidden />
        {C.unconfirmedChecks(unconfirmedChecks.map(check => C.checks[check].title.toLowerCase()))}
      </p>}
    </section>}
  </div>
}
