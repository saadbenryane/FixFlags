import { getAppUrl } from '@/lib/get-app-url'
import { brandLight } from '@/lib/design/brand-spec'
import { NOTIFICATIONS_COPY as C } from '@/lib/marketing/copy/notifications'
import { emailContent } from './content'
import { emailButtonStyle, emailLayout, escapeEmailHtml as escape, formatEmailDate } from './layout'

export type SummarySite = {
  id: string; url: string; problems: number; checkedAt: Date | null;
  nextRunAt?: Date | null;
  incomplete: boolean; failed: boolean; unchanged: boolean;
  availability: 'unavailable' | 'unresolved' | null;
  recoveries?: { count: number; since: Date };
  verifiedFix?: { flagId: string; title: string; verifiedAt: Date };
  urgentOnly?: boolean;
  stale?: boolean;
  issuePreview?: readonly string[];
}

function hasCurrentCoverage(site: SummarySite) {
  return Boolean(site.checkedAt && !site.incomplete && !site.failed && !site.stale && !site.availability)
}

function summaryLabel(value: string) {
  const label = value.replace(/\s+/g, ' ').trim()
  return label.length > 160 ? `${label.slice(0, 159).trimEnd()}…` : label
}

export function websiteSummaryEmail(input: {
  cadence: 'DAILY' | 'WEEKLY'; sites: SummarySite[]; totalSites: number; timeZone: string; asOf: Date;
}) {
  const app = getAppUrl(), dashboard = `${app}/dashboard`, preferencesUrl = `${app}/settings#email-updates`
  const period = C.summary.period(formatEmailDate(input.asOf, input.timeZone))
  const status = (site: SummarySite) => site.problems
    ? (site.urgentOnly ? C.summary.urgentProblems : C.summary.problems)(site.problems)
    : !hasCurrentCoverage(site) ? null : site.urgentOnly ? C.summary.quietUrgent : C.summary.quiet
  const details = (site: SummarySite, path: string) => [
    path !== '/' && (site.availability || site.recoveries) ? C.summary.watchedPath(path.length > 240 ? `${path.slice(0, 239)}…` : path) : null,
    site.availability ? C.summary.availability[site.availability] : null,
    !site.checkedAt ? C.summary.missing : null,
    site.checkedAt && site.incomplete ? C.summary.incomplete : null,
    site.failed ? C.summary.failed : null,
    site.stale ? C.summary.stale : null,
    site.checkedAt ? C.summary.checked(formatEmailDate(site.checkedAt, input.timeZone)) : null,
    site.nextRunAt && site.nextRunAt > input.asOf ? C.summary.scheduled(formatEmailDate(site.nextRunAt, input.timeZone)) : null,
    site.unchanged && site.checkedAt ? C.summary.old : null,
    site.recoveries ? C.summary.recoveries(site.recoveries.count, formatEmailDate(site.recoveries.since, input.timeZone)) : null,
  ].filter(Boolean).join(' ')
  const sites = input.sites.slice(0, 20)
  const more = input.totalSites > sites.length ? C.summary.more(input.totalSites - sites.length) : ''
  const siteCards = sites.map(site => {
    const fixTitle = site.verifiedFix ? summaryLabel(site.verifiedFix.title) : ''
    const preview = site.problems ? [...new Set((site.issuePreview ?? []).map(label => label.replace(/\s+/g, ' ').trim()).filter(Boolean))]
      .slice(0, Math.min(fixTitle ? 2 : 3, site.problems)).map(summaryLabel) : []
    const href = `${app}/sites/${encodeURIComponent(site.id)}`
    const fix = site.verifiedFix && fixTitle ? { href: `${href}/flags/${encodeURIComponent(site.verifiedFix.flagId)}?source=summary-email`,
      date: C.summary.verifiedOn(formatEmailDate(site.verifiedFix.verifiedAt, input.timeZone)) } : null
    const action = site.availability ? { text: C.summary.uptimeAction, href: `${href}?source=summary-email#category-uptime` }
      : site.problems ? { text: C.summary.fixAction, href: `${href}/flags?source=summary-email` }
        : site.recoveries ? { text: C.summary.historyAction, href: `${href}?view=timeline&source=summary-email` }
          : { text: C.summary.siteAction, href: `${href}?source=summary-email` }
    const currentStatus = status(site)
    const url = new URL(site.url)
    return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 20px;background:${brandLight.muted};border-radius:16px;"><tr><td style="padding:24px 20px;overflow-wrap:anywhere;">
<h2 style="margin:0 0 8px;font-size:20px;line-height:1.3;letter-spacing:-0.3px;">${escape(url.hostname)}</h2>
${currentStatus ? `<p style="margin:0 0 12px;font-size:16px;font-weight:600;">${escape(currentStatus)}</p>` : ''}
<p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:${brandLight.mutedForeground};">${escape(details(site, url.pathname))}</p>
${preview.length ? `<p style="margin:0 0 8px;font-size:13px;font-weight:600;">${C.summary.previewHeading}</p><ul style="margin:0 0 20px;padding-left:20px;">${preview.map(label => `<li style="margin:0 0 8px;font-size:15px;line-height:1.5;">${escape(label)}</li>`).join('')}</ul>` : ''}
${fix ? `<p style="margin:0 0 6px;font-size:13px;font-weight:600;">${C.summary.verifiedFix}</p>
<p style="margin:0 0 4px;font-size:15px;line-height:1.5;"><a href="${escape(fix.href)}" style="color:${brandLight.link};">${escape(fixTitle)}</a></p>
<p style="margin:0 0 20px;font-size:13px;color:${brandLight.mutedForeground};">${escape(fix.date)}</p>` : ''}
<p style="margin:0;"><a href="${escape(action.href)}" style="${site.problems || site.availability ? emailButtonStyle : `color:${brandLight.link};font-size:14px;`}">${action.text}</a></p>
</td></tr></table>`
  }).join('')
  const heading = C.summary.heading(input.cadence)
  const html = emailLayout([
    `<h1 style="margin:0 0 12px;font-size:28px;line-height:1.2;letter-spacing:-0.5px;">${heading}</h1>`,
    `<p style="margin:0 0 8px;font-size:15px;">${C.summary.intro}${sites.some(site => site.problems) ? ` ${C.summary.fixIntro}` : ''}</p>`,
    `<p style="margin:0 0 28px;font-size:12px;color:${brandLight.mutedForeground};">${escape(period)}</p>`,
    siteCards,
    more ? `<p style="font-size:14px;">${more}</p>` : '',
    input.totalSites > 1 ? `<p style="margin:24px 0 0;font-size:14px;"><a href="${escape(dashboard)}" style="color:${brandLight.link};">${C.summary.action}</a></p>` : '',
  ].join(''), { preview: `${heading}. ${C.summary.intro}`, preferencesUrl })
  return { subject: summarySubject(input.cadence, sites, input.totalSites), ...emailContent(html) }
}

/** The subject states the result. "No problems found" needs a fresh, complete check of every website. */
export function summarySubject(cadence: 'DAILY' | 'WEEKLY', sites: readonly SummarySite[], totalSites = sites.length) {
  const problems = sites.reduce((total, site) => total + site.problems, 0)
  if (problems > 0) return C.summary.subjectProblems(cadence, problems)
  const unavailable = sites.filter(site => site.availability).length
  if (unavailable) return C.summary.subjectAvailability(cadence, unavailable)
  const recoveries = sites.reduce((total, site) => total + (site.recoveries?.count ?? 0), 0)
  if (recoveries) return C.summary.subjectRecoveries(cadence, recoveries)
  const fixes = sites.filter(site => site.verifiedFix && summaryLabel(site.verifiedFix.title)).length
  if (fixes) return C.summary.subjectVerifiedFixes(cadence, fixes)
  const fresh = sites.length > 0 && sites.length === totalSites && sites.every(site => hasCurrentCoverage(site) && !site.urgentOnly)
  return fresh ? C.summary.subjectQuiet(cadence) : C.summary.subject(cadence)
}
