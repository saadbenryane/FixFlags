import type { Prisma, Project } from '@prisma/client'
import { fromStoredWatchInterval } from '@/lib/audit/watch-interval'
import { monitoringAccess } from '@/lib/billing/monitoring-access'
import { monitoringAccountSelect, monitoringAccountWhere } from '@/lib/billing/monitoring-query'

export type MonitoringProject = Pick<Project, 'id' | 'url' | 'deletedAt' | 'watchInterval' | 'watchNextRunAt' | 'watchPausedAt'> & {
  user: Prisma.UserGetPayload<{ select: typeof monitoringAccountSelect }>
}

export const uptimeProjectInclude = {
  user: { select: { ...monitoringAccountSelect, email: true, emailVerified: true } },
} satisfies Prisma.ProjectInclude

export function uptimeProjectWhere(now: Date) {
  return { deletedAt: null, user: monitoringAccountWhere(now), watchPausedAt: null, watchInterval: { not: null } } satisfies Prisma.ProjectWhereInput
}

export function uptimeEligible(project: MonitoringProject, now = new Date()) {
  return project.user.lifecycleStatus === 'ACTIVE' && !project.deletedAt && !project.watchPausedAt &&
    fromStoredWatchInterval(project.watchInterval) !== null && monitoringAccess(project.user, project.user.entitlementGrants, now)
}
