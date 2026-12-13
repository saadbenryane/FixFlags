import { monitoringAccountWhere } from '@/lib/billing/monitoring-query'
import type { NotificationDigest, NotificationPreference } from '@prisma/client'
import { prisma } from '@/lib/db'
import { FROM_EMAIL } from '@/lib/email/from'
import { websiteSummaryEmail } from '@/lib/email/website-summary'
import { loadSiteNotificationSummaries } from '@/lib/sites/application/list-sites'
import { readNotificationPreferences, summaryCadence } from './preferences'
import { digestPayloadSchema, monitored } from './contracts'
import { loadSummaryRecoveries } from '@/lib/uptime/summary-recoveries'
import { UPTIME_RETENTION_MS } from '@/lib/uptime/domain'
import { loadPublishedRepairHighlight } from '@/lib/sites/application/resolved-finding-sources'

type SummaryReceipt = Pick<NotificationDigest, 'id' | 'userId' | 'revision' | 'scheduledAt'> & {
  user: { email: string }; preference: NotificationPreference;
}
const periodSnapshot = digestPayloadSchema.pick({ observedThrough: true, sites: true, to: true, ownerId: true }).strip()

/** Project only the same current findings and coverage that the owner sees on
 * the website board. The sender separately owns permission and delivery. */
export async function buildSummaryPayload(receipt: SummaryReceipt, now: Date, currentTime: () => Date) {
  const projects = await prisma.project.findMany({ where: { userId: receipt.userId, ...monitored, user: monitoringAccountWhere(now) },
    orderBy: { id: 'asc' }, select: { id: true, url: true, watchNextRunAt: true, watchInterval: true, watchEveryMinutes: true,
      notificationLevel: true, notifyOnRecovery: true, watchTargetRevision: true,
    } })
  if (!projects.length) return null
  const preferences = readNotificationPreferences(receipt.preference)
  const cadence = summaryCadence(preferences, projects)
  if (!cadence) return null
  const totalSites = projects.length
  const byId = new Map(projects.map(site => [site.id, site]))
  const [current, previous] = await Promise.all([
    loadSiteNotificationSummaries(receipt.userId, now, [...byId.keys()]),
    prisma.notificationDigest.findFirst({ where: { userId: receipt.userId, status: 'SENT',
      scheduledAt: { lt: receipt.scheduledAt } }, orderBy: { scheduledAt: 'desc' }, select: { payload: true } }),
  ])
  const summaries = current.flatMap(site => {
    const project = byId.get(site.id)
    return project && project.url === site.notification.target.url && project.watchTargetRevision === site.notification.target.revision
      ? [{ site, project }] : []
  }).slice(0, 20)
  if (!summaries.length) throw new Error('Current website results are unavailable')
  // Only a preceding body that actually covered this target can advance its window.
  const last = periodSnapshot.safeParse(previous?.payload)
  const priorDigest = last.success && last.data.ownerId === receipt.userId && last.data.to === receipt.user.email ? last.data : null
  const priorThrough = priorDigest?.observedThrough ? new Date(priorDigest.observedThrough) : null
  const priorSites = new Map(priorDigest?.sites.map(site => [site.id, site]))
  const earliest = new Date(now.getTime() - (cadence === 'DAILY' ? 1 : 7) * 86400_000)
  const historyFloor = new Date(now.getTime() - UPTIME_RETENTION_MS)
  const from = (cutoff: Date | null) => !cutoff ? earliest : cutoff < historyFloor ? historyFloor : cutoff
  const periods = summaries.map(({ site, project }) => {
    const prior = priorSites.get(site.id)
    const repairCutoff = prior && prior.notifyOnRecovery === project.notifyOnRecovery &&
      prior.notificationLevel === project.notificationLevel && priorThrough && priorThrough <= now ? priorThrough : null
    const targetCutoff = prior?.url === project.url && prior.watchTargetRevision === project.watchTargetRevision ? repairCutoff : null
    return { site, project, targetCutoff, since: from(targetCutoff), repairSince: from(repairCutoff) }
  })
  async function repairHighlights() {
    const results = new Map<string, NonNullable<Awaited<ReturnType<typeof loadPublishedRepairHighlight>>>>()
    for (const { project, repairSince } of periods) {
      if (!project.notifyOnRecovery) continue
      const fix = await loadPublishedRepairHighlight({ kind: 'project', projectId: project.id, userId: receipt.userId },
        { since: repairSince, through: now, urgentOnly: project.notificationLevel === 'CRITICAL_ONLY' })
      if (fix) results.set(project.id, fix)
    }
    return results
  }
  const [recoveries, fixes] = await Promise.all([
    loadSummaryRecoveries(receipt.userId, periods.flatMap(({ project, since }) => project.notifyOnRecovery ? [{ ...project, since }] : []), now),
    repairHighlights(),
  ])
  const message = websiteSummaryEmail({ cadence, totalSites, timeZone: preferences.timeZone, asOf: now,
    sites: periods.map(({ site, project, targetCutoff, since }) => {
      const facts = site.presentation
      const checkedAt = facts.freshness.checkedAt ? new Date(facts.freshness.checkedAt) : null
      const recoveryCount = recoveries.get(site.id) ?? 0
      return { id: site.id, url: project.url, checkedAt, nextRunAt: project.watchNextRunAt,
        urgentOnly: project.notificationLevel === 'CRITICAL_ONLY',
        problems: project.notificationLevel === 'CRITICAL_ONLY' ? site.notification.criticalCount : facts.flags.count,
        issuePreview: site.notification.preview,
        incomplete: site.notification.incomplete, stale: facts.freshness.stale, failed: ['failed', 'interrupted'].includes(facts.run.state),
        unchanged: !!(checkedAt && targetCutoff && checkedAt <= targetCutoff), availability: site.notification.availability,
        ...(recoveryCount ? { recoveries: { count: recoveryCount, since } } : {}), verifiedFix: fixes.get(site.id) }
    }) })
  return digestPayloadSchema.parse({ version: 1, ownerId: receipt.userId, revision: receipt.revision,
    from: FROM_EMAIL, to: receipt.user.email, ...message, tags: [{ name: 'type', value: 'website-summary' }],
    sites: summaries.map(({ project }) => ({
      id: project.id, url: project.url, watchInterval: project.watchInterval, watchEveryMinutes: project.watchEveryMinutes,
      notificationLevel: project.notificationLevel, notifyOnRecovery: project.notifyOnRecovery, watchTargetRevision: project.watchTargetRevision,
    })), observedThrough: now.toISOString(),
    firstAttemptAt: currentTime().toISOString() })
}
