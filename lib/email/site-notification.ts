import type { MissingPageEvidence } from '@/lib/sites/application/link-timing'
import { displayDestination } from '@/lib/audit/checks/destination-evidence'
import { getAppUrl } from '@/lib/get-app-url'
import { siteWorkspaceHref } from '@/lib/sites/workspace-location'
import { brandLight } from '@/lib/design/brand-spec'
import { NOTIFICATION_EMAIL_COPY as C } from '@/lib/marketing/copy/notification-emails'
import { emailButtonStyle, emailLayout, escapeEmailHtml, formatEmailDate } from './layout'
import { emailContent } from './content'
import { emailChangeBlock, emailNotificationHeading } from './notification-parts'
import { customerFindingLabel } from '@/lib/sites/finding-label'
import { MAX_NOTIFICATION_ATTACHMENTS, MAX_NOTIFICATION_ATTACHMENT_BYTES } from '@/lib/sites/repair-budgets'

type Finding = { missingPage?: MissingPageEvidence; id?: string; status?: string; problem?: string; checkId?: string | null; sourceAuditId?: string;
  pageUrl?: string | null; evidence?: string; whyItMatters?: string; fix?: string;
  verificationRule?: string | null; affectedPaths?: string[]; supportingObservations?: unknown;
  supportingEvidenceUnreadable?: boolean; repairPrompt?: string; repairPromptHash?: string }
type NotificationInput = {
  projectId: string
  url: string
  name: string | null
  checkedAt: Date | null
  regressions: Finding[]
  recoveries: Finding[]
}

const VISIBLE_UPDATES = 8
const CONTINUATION_BYTES = Math.floor(MAX_NOTIFICATION_ATTACHMENT_BYTES / 4) * 3

function textAttachment(filename: string, text: string) {
  return { filename, content: Buffer.from(text).toString('base64'), contentType: 'text/plain' as const }
}

// Reserve the encoded size before adding each complete entry. A link or source
// ID stays whole and can be used without opening a different or newer check.
function continuationFiles(entries: readonly string[], filename: string, prefix: string, separator: string, suffix = '') {
  const files: ReturnType<typeof textAttachment>[] = []
  const fixedBytes = Buffer.byteLength(prefix) + Buffer.byteLength(suffix)
  const separatorBytes = Buffer.byteLength(separator)
  let section: string[] = []
  let bytes = fixedBytes
  const flush = () => {
    if (!section.length) return
    files.push(textAttachment(`${filename}-${files.length + 1}.txt`, prefix + section.join(separator) + suffix))
    section = []
    bytes = fixedBytes
  }
  for (const entry of entries) {
    const entryBytes = Buffer.byteLength(entry)
    if (fixedBytes + entryBytes > CONTINUATION_BYTES) throw new Error('Notification source reference exceeds its attachment budget')
    if (bytes + separatorBytes + entryBytes > CONTINUATION_BYTES) flush()
    if (section.length) bytes += separatorBytes
    section.push(entry)
    bytes += entryBytes
  }
  flush()
  return files
}

function selectNotificationPreview(input: NotificationInput, appUrl: string, href: (id: string) => string) {
  const { regressions, recoveries, projectId } = input
  const maxRegressions = VISIBLE_UPDATES - Number(recoveries.length > 0)
  const leadCount = regressions.length > maxRegressions ? VISIBLE_UPDATES - 2 : maxRegressions
  const repairIntroduction = C.repair.remainingPromptHeader(appUrl, projectId)
  for (let count = Math.min(leadCount, regressions.length); count >= 0; count--) {
    const visibleRegressions = regressions.slice(0, count)
    const visibleRecoveries = recoveries.slice(0, VISIBLE_UPDATES - count)
    const repairIds = regressions.slice(count).flatMap(flag => flag.id ? [JSON.stringify(flag.id)] : [])
    const repairFiles = continuationFiles(repairIds, 'fixflags-more-fixes', repairIntroduction, ',', ']')
    const recoveryLinks = recoveries.slice(visibleRecoveries.length).flatMap(flag => flag.id ? [href(flag.id)] : [])
    const recoveryFiles = continuationFiles(recoveryLinks, 'fixflags-more-recoveries',
      `${C.recoveryFileHeading}\n\n${C.recoveryFileIntro}\n\n`, '\n')
    if (count + repairFiles.length + recoveryFiles.length <= MAX_NOTIFICATION_ATTACHMENTS) {
      return { visibleRegressions, visibleRecoveries, repairFiles, recoveryFiles, extraRecoveries: recoveryLinks.length }
    }
  }
  throw new Error('Notification exceeds the attachment budget')
}

export function siteNotificationEmail(input: NotificationInput) {
  if (input.regressions.length > 5000 || input.recoveries.length > 5000) throw new Error('Notification selection exceeds its source budget')
  const host = new URL(input.url).hostname
  const appUrl = getAppUrl()
  const href = (id?: string) => `${appUrl}/sites/${encodeURIComponent(input.projectId)}/flags${id ? `/${encodeURIComponent(id)}` : ''}?source=watch-email`
  const leadFlag = [...input.regressions, ...input.recoveries].find(flag => flag.id)
  const heading = C.heading(input.regressions.length, input.recoveries.length)
  const greeting = C.greeting(input.name?.slice(0, 120) ?? null)
  const checked = input.checkedAt ? C.checked(formatEmailDate(input.checkedAt)) : ''
  const { visibleRegressions, visibleRecoveries, repairFiles, recoveryFiles, extraRecoveries } = selectNotificationPreview(input, appUrl, href)
  const multipleUpdates = input.regressions.length + input.recoveries.length > 1
  const missing = !multipleUpdates && visibleRegressions[0]?.checkId === 'broken-internal-links'
    ? visibleRegressions[0].missingPage : undefined
  const timing = missing?.detectedAt
    ? missing.lastPassedAt
      ? C.linkWindow(formatEmailDate(missing.lastPassedAt), formatEmailDate(missing.detectedAt))
      : C.linkDetected(formatEmailDate(missing.detectedAt))
    : checked
  const preferencesUrl = `${appUrl}/sites/${encodeURIComponent(input.projectId)}/settings`
  const attachments: { filename: string; content: string; contentType: 'text/plain' }[] = []
  const regressions = visibleRegressions.map((flag, index) => {
    const problem = flag.problem || C.missingProblem
    const report = `${appUrl}${siteWorkspaceHref(input.projectId, flag.sourceAuditId ? 'timeline' : 'home')}`
    const task = flag.repairPrompt
    const prompt = task || [
      `${C.repair.report}: ${report}`, `${C.repair.finding}: ${href(flag.id)}`,
      `${flag.problem || ''}\nURL: ${displayDestination(flag.pageUrl || input.url)}\n${C.repair.missing}`,
    ].filter(Boolean).join('\n\n')
    // Keep a short single fix copyable in the message. A list of problems
    // stays scannable while each prepared task remains complete in its file.
    const attached = Boolean(task && multipleUpdates) || Buffer.byteLength(escapeEmailHtml(prompt)) > 5000
    const filename = `fixflags-fix-${index + 1}.txt`
    const finding = missing ? '' : emailChangeBlock({ now: { label: flag.status === 'REGRESSED' ? C.regression : undefined, text: customerFindingLabel({ ...flag, problem }), href: href(flag.id),
      detail: attached && multipleUpdates ? C.repair.attachmentLabel(filename) : undefined } })
    if (attached) {
      attachments.push(textAttachment(filename, prompt))
      return multipleUpdates ? finding : finding + `<p style="font-size:14px;line-height:1.5;">${escapeEmailHtml(C.repair.attachment(filename))}</p>`
    }
    return finding + `<h3 style="margin:20px 0 8px;font-size:15px;">${task ? C.repair.heading : C.repair.nextSteps}</h3>`
      + `<p style="font-size:14px;line-height:1.5;">${escapeEmailHtml(task ? C.repair.intro : C.repair.recheckIntro)}</p>`
      + `<pre style="margin:12px 0 24px;padding:16px;background:${brandLight.muted};border-radius:12px;font-family:Arial,sans-serif;font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;">${escapeEmailHtml(prompt)}</pre>`
  }).join('')
  const attachmentIntro = multipleUpdates && attachments.length
    ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;">${escapeEmailHtml(C.repair.attachedPrompts)}</p>` : ''
  const recoveries = visibleRecoveries.map(flag => {
    const page = flag.pageUrl && URL.canParse(flag.pageUrl) ? new URL(flag.pageUrl) : null
    const path = page && ['http:', 'https:'].includes(page.protocol)
      ? `${page.hostname === host ? '' : page.host}${page.pathname}`.slice(0, 240) : null
    const label = customerFindingLabel({ ...flag, problem: flag.problem || C.previousProblem })
    return emailChangeBlock({
      before: { label: C.before, text: path ? `${label} (${path})` : label, href: href(flag.id) },
      now: { label: C.now, text: C.recoveredResult }, improved: true,
    })
  }).join('')
  attachments.push(...repairFiles, ...recoveryFiles)
  const section = (title: string, content: string) => content
    ? `<h2 style="margin:28px 0 8px;font-size:16px;">${title}</h2>${content}` : ''
  const mixed = Boolean(regressions && recoveries)
  const action = `<p style="margin:0 0 24px;"><a href="${escapeEmailHtml(href(leadFlag?.id))}" style="${emailButtonStyle}">${leadFlag?.id ? C.evidence : C.flags}</a></p>`
  const body = [
    `<p style="margin:0 0 24px;">${escapeEmailHtml(greeting)}</p>`,
    emailNotificationHeading(host, missing ? customerFindingLabel({ ...visibleRegressions[0], problem: visibleRegressions[0].problem || C.missingProblem }) : heading),
    missing ? `<p>${escapeEmailHtml(C.missingLink(missing.path, missing.status))}</p>` : '',
    missing && timing ? `<p>${escapeEmailHtml(timing)}</p>` : '',
    action,
    attachmentIntro,
    mixed ? section(C.attention, regressions) + section(C.recovery, recoveries) : regressions + recoveries,
    ...repairFiles.map(file => `<p>${escapeEmailHtml(C.repair.remainingAttachment(file.filename))}</p>`),
    recoveryFiles.length ? `<p>${escapeEmailHtml(C.remainingRecoveries(extraRecoveries, recoveryFiles.map(file => file.filename)))}</p>` : '',
    checked && !missing ? `<p style="font-size:13px;color:${brandLight.mutedForeground};">${escapeEmailHtml(checked)}</p>` : '',
  ].join('')
  const html = emailLayout(body, { preview: heading, preferencesUrl })
  return {
    subject: missing ? C.missingLinkSubject(host) : C.subject(host, input.regressions.length, input.recoveries.length),
    ...emailContent(html),
    ...(attachments.length ? { attachments } : {}),
  }
}
