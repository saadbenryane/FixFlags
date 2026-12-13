import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { resolveEffectiveEntitlements } from '@/lib/billing/effective-entitlements'
import { fromStoredWatchInterval } from '@/lib/audit/watch-interval'
import { bindingForConfirmedKind } from '@/lib/sites/outcomes'
import { expectationForKind } from '@/lib/sites/outcome-kinds'
import { outcomeFreshnessMinutes } from '../evidence-freshness'
import { productTransaction } from '@/lib/billing/product-transaction'
import { deferMonitoringSetup, runMonitoringSetup, selectMonitoringSetupSites, type MonitoringSetupSite } from './monitoring-setup'
import { logger } from '@/lib/logger'
import { systemClock, type Clock } from '@/lib/time/clock'
import { retargetDefaultAvailability } from './default-availability-target'
import { WATCH_MESSAGES } from '../watch-state'
import { normalizeAuditUrl } from '@/lib/audit/url'
import { createInitialUptimeMonitor } from '@/lib/uptime/monitor-target'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'

export const MONITORING_SCHEDULE_UNAVAILABLE = WATCH_MESSAGES.scheduleUnavailable

/** Seed availability evidence for manual checks. Recurring monitoring starts
 * through the owner or operator monitoring command. */
export async function ensureDefaultMonitoring(tx: Prisma.TransactionClient, projectId: string, userId: string, now = new Date()) {
  const project = await tx.project.findFirst({
    where: { id: projectId, userId, deletedAt: null, user: { lifecycleStatus: 'ACTIVE' } },
    select: { id: true, url: true, watchInterval: true, watchEveryMinutes: true, watchNextRunAt: true, watchPausedAt: true,
      watchLastError: true, watchLeaseUntil: true, monitoringSetupRetryAt: true,
      uptimeMonitor: { select: { id: true } },
      user: { select: { id: true, role: true, plan: true, subscriptionStatus: true, lifecycleStatus: true,
        auditsLimit: true, deepReviewsLimit: true, licensedSiteQuantity: true, accountPricedSubscription: true,
        entitlementGrants: { where: { revokedAt: null, expiresAt: { gt: now } } } } } },
  })
  if (!project) return false
  const cadence = project.watchPausedAt ? null : fromStoredWatchInterval(project.watchInterval)
  const uptimeTarget = cadence && !project.uptimeMonitor ? normalizeAuditUrl(project.url) : null
  // Basic uptime remains available for an opted-in Site if its analysis cadence is halted.
  if (uptimeTarget?.ok) {
    const current = await tx.project.updateMany({ where: { ...uptimeProjectWhere(now), id: projectId, userId, url: project.url, uptimeMonitor: null },
      data: { uptimeSetupRetryAt: null } })
    if (current.count === 1) await createInitialUptimeMonitor(tx, projectId, uptimeTarget.url, now)
  }
  await retargetDefaultAvailability(tx, { id: projectId, userId, url: project.url })
  const binding = bindingForConfirmedKind('AVAILABILITY', project.url)!
  await tx.siteOutcome.upsert({
    where: { projectId_slug: { projectId, slug: 'page-loads' } },
    create: { projectId, slug: 'page-loads', name: 'This page loads',
      description: 'The public page responds successfully.', kind: 'AVAILABILITY', criticality: 'IMPORTANT',
      expectation: expectationForKind('AVAILABILITY'), inferenceSource: 'automatic', confirmedAt: now,
      staleAfterMinutes: outcomeFreshnessMinutes(cadence, project.watchEveryMinutes), bindings: { create: binding } },
    // Keep identity, names, prior evidence and any owner-authored binding intact.
    update: {},
  })
  if (cadence && !project.watchNextRunAt && project.watchLastError === MONITORING_SCHEDULE_UNAVAILABLE &&
      (!project.watchLeaseUntil || project.watchLeaseUntil <= now)) {
    const policy = resolveEffectiveEntitlements(project.user, project.user.entitlementGrants, now)
    if (!policy.available || !policy.watchIntervals.includes(cadence)) return false
    const changed = await tx.project.updateMany({
      where: { ...uptimeProjectWhere(now), id: projectId, userId, url: project.url,
        watchInterval: project.watchInterval, watchEveryMinutes: project.watchEveryMinutes, watchNextRunAt: null,
        watchLastError: MONITORING_SCHEDULE_UNAVAILABLE, watchLeaseUntil: project.watchLeaseUntil },
      data: { watchNextRunAt: now, watchLeaseUntil: null, watchLastError: null, watchBroadRetryAt: null, watchBroadFailureCount: 0,
        ...(project.monitoringSetupRetryAt ? { monitoringSetupRetryAt: null } : {}) },
    })
    return changed.count === 1
  }

  return true
}

function selectDefaultMonitoringSites(db: Prisma.TransactionClient, now: Date, limit: number, expected?: MonitoringSetupSite) {
  return selectMonitoringSetupSites(db, 'monitoringSetupRetryAt', Prisma.sql`
    p."watchNextRunAt" IS NULL AND p."watchInterval" IS NOT NULL
    AND p."watchLastError" = ${MONITORING_SCHEDULE_UNAVAILABLE}
    AND (p."watchLeaseUntil" IS NULL OR p."watchLeaseUntil" <= ${now})`, now, limit, expected)
}

/** Restore previously selected cadences when their entitlement returns. */
export async function initializeDefaultMonitoring(limit: number, clock: Clock = systemClock) {
  const projects = await selectDefaultMonitoringSites(prisma, clock.now(), limit)
  function setup(project: MonitoringSetupSite, retryOnly = false) {
    return productTransaction(async tx => {
      const now = clock.now()
      const [current] = await selectDefaultMonitoringSites(tx, now, 1, project)
      if (!current) return
      if (!retryOnly && await ensureDefaultMonitoring(tx, current.id, current.userId, now)) return
      await deferMonitoringSetup(tx, 'monitoringSetupRetryAt', current.id, now)
    })
  }
  await runMonitoringSetup(projects, async project => {
    try { await setup(project) }
    catch (error) {
      logger.error('Default monitoring initialization failed', error, { projectId: project.id })
      try { await setup(project, true) }
      catch (retryError) { logger.error('Default monitoring retry could not be scheduled', retryError, { projectId: project.id }) }
    }
  }, project => project.userId)
}
