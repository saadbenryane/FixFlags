import { TLS_CERTIFICATE_COPY, TLS_CERTIFICATE_LABELS } from './tls'
import type { UptimeIncidentView } from '@/lib/uptime/domain'

export const UPTIME_COPY = {
  checkDetails: 'Check details', probeDetails: 'Details', incidentDuration: (minutes: number) => `${minutes} min`,
  renderedVerification: 'Rendered-page verification', renderedLimitation: 'Existing page verification uses separate browser evidence. Availability probes do not verify or recover these Flags.',
  lastPassed: 'Last successful check', firstFailed: 'First failed check',
  causeUnknown: 'The response alone cannot identify the server fault.',
  confirmed: 'Confirmed', scheduled: 'Scheduled',
  off: 'Off', inactive: 'Automatic availability checks are off.',
  title: 'Uptime', details: 'Uptime details',
  description: 'Recorded availability checks for the monitored page.',
  cadence: 'Every 10 minutes', scope: 'HTTP reachability from one monitoring location.',
  states: { online: 'Online', offline: 'Offline', checking: 'Checking', unknown: 'Unknown', paused: 'Paused' },
  reasonAt: (reason: string, origin: string) => `${reason} at ${origin}`,
  offlineNext: 'Open the monitored page and review the recorded failure.',
  pageUnavailable: 'Watched page unavailable',
  firstCheck: 'No checks recorded yet.', paused: 'Availability checks are paused with site monitoring.',
  statusUnavailable: 'Uptime status is unavailable.',
  gap: 'Unrecorded periods remain unknown.', limitation: 'Each result describes an observed response. Checks do not establish continuous availability or verify rendered page content.',
  timeline: 'Recorded availability history. Green marks are successful observations, orange marks are confirmed failures, and neutral marks include missing or inconclusive checks.',
  periods: { '24h': '24 hours', '7d': '7 days', '30d': '30 days' },
  recordedPeriods: 'Recorded periods', history: 'Check history', incidents: 'Incidents', noIncidents: 'No incidents recorded in this period.',
  loadMore: 'Load more checks', loading: 'Loading history…', failed: 'History could not be loaded. Try again.', retry: 'Try again',
  recorded: 'Recorded', target: 'Checked URL', response: 'Response', duration: 'Response time',
  results: { ONLINE: 'Successful response', FAILED: 'Failed response', UNKNOWN: 'Unknown' },
  reasons: { response_received: 'Response received', response_error: 'Response error', dns_failure: 'Domain did not resolve', connection_failed: 'Connection failed',
    ...TLS_CERTIFICATE_LABELS,
    response_timeout: 'Response timed out', rate_limited: 'Rate limited', access_blocked: 'Access blocked', public_target_unverified: 'Public target could not be verified',
    redirect_loop: 'Redirect loop', redirect_unresolved: 'Redirect could not be verified', probe_unavailable: 'Observation unavailable' },
  confirmationPending: 'Confirmation pending', recovered: 'Back online', incidentOpen: 'Confirmed unavailable',
  targetChanged: 'Target changed. Recovery was not verified.', lastChecked: 'Last checked', checked: 'Checked',
  openIncidents: (count: number) => `${count} open ${count === 1 ? 'incident' : 'incidents'}`,
  notMonitored: 'Not monitored yet.',
  periodSummary: (checked: number, expected: number, state: string) => `${checked} of ${expected} scheduled checks recorded. ${state}.`,
  observedDuration: (minutes: number) => `Observed incident duration: ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
  eventDown: 'Watched page unavailable', eventRecovered: 'Watched page responding again',
  httpStatus: (code: number) => `HTTP ${code}`,
  recoveryEvidence: (code: number) => `The recovery check received HTTP ${code}.`,
  email: {
    downSubject: (host: string) => `Page unavailable on ${host}`,
    recoverySubject: (host: string) => `Page responding again on ${host}`,
    downHeading: 'The monitored page is unavailable',
    recoveryHeading: 'The monitored page is responding again',
    before: 'Before',
    now: 'Now',
    downResult: 'Two checks found this page unavailable.',
    recoveryResult: 'The latest check received a successful response from this address.',
    nextStep: 'Open the monitored address in a private browser window. If it still fails, share the check details with your developer or hosting provider.',
    missingPage: 'Restore the page, or redirect the monitored address to its replacement.',
    serverError: 'Check the server logs for this address around the time shown below, or share the error with your hosting provider.',
    redirects: 'Review the redirects for the monitored address and make sure they lead to the intended page.',
    dns: 'Check the domain’s DNS records with your domain or hosting provider.',
    scope: 'This check does not test page content, forms or checkout.',
    action: 'View website status',
  },
} as const

type IncidentFailure = Pick<UptimeIncidentView, 'reason' | 'failureOrigin' | 'failureStatusCode'>

export function uptimeFailureDetail({ reason, failureOrigin, failureStatusCode }: IncidentFailure) {
  const C = UPTIME_COPY
  if (reason === 'response_error' && failureStatusCode != null) return C.httpStatus(failureStatusCode)
  if (!Object.hasOwn(C.reasons, reason)) return undefined
  const label = C.reasons[reason as keyof typeof C.reasons]
  return failureOrigin ? C.reasonAt(label, failureOrigin) : label
}

export function uptimeFailureAction({ reason, failureStatusCode }: IncidentFailure) {
  const C = UPTIME_COPY.email
  if (reason === 'response_error') {
    if (failureStatusCode === 404 || failureStatusCode === 410) return C.missingPage
    if (failureStatusCode != null && failureStatusCode >= 500) return C.serverError
  }
  if (reason === 'redirect_loop') return C.redirects
  if (reason === 'dns_failure') return C.dns
  if (Object.hasOwn(TLS_CERTIFICATE_COPY, reason)) return TLS_CERTIFICATE_COPY[reason as keyof typeof TLS_CERTIFICATE_COPY].fix
  return C.nextStep
}
