import { getAppUrl } from '@/lib/get-app-url'
import { displayDestination } from '@/lib/audit/checks/destination-evidence'
import { NOTIFICATION_EMAIL_COPY } from '@/lib/marketing/copy/notification-emails'
import { emailNotificationHeading } from './notification-parts'
import { emailContent } from './content'
import { emailLayout, emailButtonStyle, escapeEmailHtml } from './layout'

/** The receipt confirms the schedule independently of the first check result. */
export function weeklyMonitoringStartedEmail(input: { projectId: string; url: string }) {
  const copy = NOTIFICATION_EMAIL_COPY.activation
  const subject = copy.subject(new URL(input.url).hostname)
  const settings = `${getAppUrl()}/sites/${encodeURIComponent(input.projectId)}/settings`
  const html = emailLayout([
    emailNotificationHeading(displayDestination(input.url), copy.title),
    ...[copy.body, copy.scope, copy.preferences].map(line => `<p>${escapeEmailHtml(line)}</p>`),
    `<p><a style="${emailButtonStyle}" href="${escapeEmailHtml(settings)}#watch">${escapeEmailHtml(copy.action)}</a></p>`,
  ].join(''), { preview: subject, preferencesUrl: `${settings}#notifications` })
  return { subject, ...emailContent(html) }
}
