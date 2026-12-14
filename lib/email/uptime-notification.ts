import { getAppUrl } from '@/lib/get-app-url'
import { UPTIME_COPY, uptimeFailureAction, uptimeFailureDetail } from '@/lib/marketing/copy/uptime'
import { NOTIFICATION_EMAIL_COPY } from '@/lib/marketing/copy/notification-emails'
import { brandLight } from '@/lib/design/brand-spec'
import { emailButtonStyle, emailLayout, escapeEmailHtml, formatEmailDate } from './layout'
import { emailContent } from './content'
import { emailChangeBlock, emailNotificationHeading } from './notification-parts'
import { displayDestination } from '@/lib/audit/checks/destination-evidence'
import type { UptimeIncidentView } from '@/lib/uptime/domain'

export function uptimeNotificationEmail(input: { projectId: string; url: string; kind: 'DOWN' | 'RECOVERED'; at: Date
  lastPassedAt?: Date | null; firstFailedAt?: Date; confirmedAt?: Date } &
  Pick<UptimeIncidentView, 'reason' | 'failureOrigin' | 'failureStatusCode' | 'recoveryStatusCode'>) {
  const host = new URL(input.url).hostname
  const href = `${getAppUrl()}/sites/${encodeURIComponent(input.projectId)}?view=timeline`
  const preferencesUrl = `${getAppUrl()}/sites/${encodeURIComponent(input.projectId)}/settings`
  const C = UPTIME_COPY.email
  const subject = input.kind === 'DOWN' ? C.downSubject(host) : C.recoverySubject(host)
  const recovered = input.kind === 'RECOVERED'
  const failure = { text: C.downResult, detail: uptimeFailureDetail(input) }
  const comparison = emailChangeBlock({
    ...(recovered ? { before: { label: C.before, ...failure } } : {}),
    now: { label: C.now, ...(recovered
      ? { text: C.recoveryResult, detail: input.recoveryStatusCode == null ? undefined : UPTIME_COPY.httpStatus(input.recoveryStatusCode) }
      : failure) }, improved: recovered,
  })
  const times = input.firstFailedAt ? [
    input.lastPassedAt && input.lastPassedAt < input.firstFailedAt && { label: UPTIME_COPY.lastPassed, at: input.lastPassedAt },
    { label: UPTIME_COPY.firstFailed, at: input.firstFailedAt },
    input.confirmedAt && { label: UPTIME_COPY.confirmed, at: input.confirmedAt },
    recovered && { label: UPTIME_COPY.recovered, at: input.at },
  ].map(row => row ? `<p><strong>${escapeEmailHtml(row.label)}</strong> · ${escapeEmailHtml(formatEmailDate(row.at))}</p>` : '').join('') :
    `<p style="font-size:13px;color:${brandLight.mutedForeground};">${escapeEmailHtml(NOTIFICATION_EMAIL_COPY.checked(formatEmailDate(input.at)))}</p>`
  const html = emailLayout(`${emailNotificationHeading(displayDestination(input.url), recovered ? C.recoveryHeading : C.downHeading)}${comparison}${!recovered ? `<p>${escapeEmailHtml(uptimeFailureAction(input))}</p>` : ''}${times}<p style="margin:24px 0 0;"><a href="${escapeEmailHtml(href)}" style="${emailButtonStyle}">${C.action}</a></p><p style="margin:20px 0 0;font-size:13px;color:${brandLight.mutedForeground};">${C.scope}</p>`,
    { preview: subject, preferencesUrl })
  return { subject, ...emailContent(html) }
}
