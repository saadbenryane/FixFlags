import { monitoringAccountSelect } from '@/lib/billing/monitoring-query'
import { monitoringAccess } from '@/lib/billing/monitoring-access'
import { MONITORING_COPY } from '@/lib/marketing/copy/monitoring'
import type { WatchInterval } from '@/lib/sites/watch-schedule'
import { prisma } from '@/lib/db'
import { fromStoredWatchInterval } from '@/lib/audit/watch-interval'
import { productWatchReadiness } from '@/lib/sites/application/monitoring-settings'
import { watchErrorMessage } from '@/lib/sites/watch-state'

export type ProductWatchQueryResult = {
  projectId: string
  url: string
  watchInterval: WatchInterval | null
  watchEveryMinutes?: number | null
  watchNextRunAt: Date | null
  watchLastRunAt: Date | null
  watchLastAttemptAt: Date | null
  watchConsecutiveFailures: number
  watchLastError: string | null
  readiness: ReturnType<typeof productWatchReadiness>
}

/** Owner-bounded Watch projection used by both GET and post-command reads. */
export async function loadProductWatch(
  projectId: string,
  userId: string
): Promise<ProductWatchQueryResult | null> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: {
      id: true,
      user: { select: monitoringAccountSelect },
      url: true,
      watchInterval: true,
      watchEveryMinutes: true,
      watchNextRunAt: true,
      watchLastRunAt: true,
      watchLastAttemptAt: true,
      watchConsecutiveFailures: true,
      watchLastError: true,
    },
  })
  if (!project) return null
  const eligible = project.user?.lifecycleStatus === 'ACTIVE' && monitoringAccess(project.user, project.user.entitlementGrants, new Date())

  return {
    projectId: project.id,
    url: project.url,
    watchInterval: fromStoredWatchInterval(project.watchInterval),
    watchEveryMinutes: project.watchEveryMinutes,
    watchNextRunAt: eligible ? project.watchNextRunAt : null,
    watchLastRunAt: project.watchLastRunAt,
    watchLastAttemptAt: project.watchLastAttemptAt,
    watchConsecutiveFailures: project.watchConsecutiveFailures,
    watchLastError: watchErrorMessage(project.watchLastError),
    readiness: eligible ? productWatchReadiness() : { available: false, error: MONITORING_COPY.paidBody },
  }
}
