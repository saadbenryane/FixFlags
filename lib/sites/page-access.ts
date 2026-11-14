import { notFound, redirect } from 'next/navigation'
import { getRequestedPath, signInUrl } from '@/lib/auth/redirect-path'
import { currentSiteViewer, requireSiteAccess, requireSiteOwner } from './request-access'
import { siteRoleAllows } from '@/lib/teams/permissions'

/** Navigation can offer authentication without revealing whether private data
 * exists. API refusal and current Site authority remain with request-access. */
async function continueDeniedPage(fallbackPath: string): Promise<never> {
  if (!(await currentSiteViewer()).userId) redirect(signInUrl(await getRequestedPath(fallbackPath)))
  notFound()
}

export async function requireSitePageAccess(siteId: string, fallbackPath: string) {
  const access = await requireSiteAccess(siteId)
  return access.ok ? access : continueDeniedPage(fallbackPath)
}

/** Result-bearing pages: the owner and team members read results. A provisional
 * visitor returns to the Site, where the results gate shows the check and the
 * signup continuation. */
export async function requireSiteResultsPage(siteId: string, fallbackPath: string) {
  const access = await requireSitePageAccess(siteId, fallbackPath)
  if (!siteRoleAllows(access.decision.role, 'read_results')) redirect(`/sites/${encodeURIComponent(access.decision.site.siteId)}`)
  return access
}

/** Owner-only pages. A team member returns to the Site they can work on. */
export async function requireSiteOwnerPage(siteId: string, fallbackPath: string) {
  const access = await requireSiteOwner(siteId)
  if (access.ok) return access
  const shared = await requireSiteAccess(siteId)
  if (shared.ok && shared.decision.role === 'member') redirect(`/sites/${encodeURIComponent(shared.decision.site.siteId)}`)
  return continueDeniedPage(fallbackPath)
}
