import type { TeamRole } from '@prisma/client'

/**
 * Site permissions for team members. A team is anchored to its owner account,
 * and every Site that account owns belongs to the team. The owner keeps every
 * Site permission. Members receive this explicit, bounded set; any capability
 * not listed is owner-only, so routes that have not opted in stay closed.
 *
 * Member work runs under the Site owner's existing authority (allowance,
 * execution fences and evidence readers). Membership is checked at the request
 * boundary before that authority is borrowed.
 */
export type SiteCapability =
  /** Site home, Flags, Flag detail and fix handoff, Outcomes, results, uptime and run status. */
  | 'read_results'
  /** Start a check of the whole Site, a category or selected Outcomes. */
  | 'run_checks'
  /** Ask FixFlags to verify a fix for a Flag or Outcome. */
  | 'verify_fixes'
  /** Settings, monitoring schedule, credentials, connections, account checks, removal. */
  | 'manage_site'

export type SiteRole = 'owner' | 'member' | 'provisional_session'

const MEMBER_SITE_CAPABILITIES: ReadonlySet<SiteCapability> = new Set(['read_results', 'run_checks', 'verify_fixes'])

export function siteRoleAllows(role: SiteRole, capability: SiteCapability): boolean {
  if (role === 'owner') return true
  if (role === 'member') return MEMBER_SITE_CAPABILITIES.has(capability)
  return false
}

/** Managing people on a team: the owner, or an admin member. */
export function teamRoleCanManage(role: TeamRole | 'OWNER'): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

export type SiteCapabilityGrant =
  | { ok: true; projectId: string; actingUserId: string; actorUserId: string }
  | { ok: false; status: 401 | 403; reason: 'sign_in' | 'claim' | 'owner_only' }

/**
 * Decide one capability from an already resolved Site access decision.
 * `actingUserId` is the Site owner whose authority performs the work; for the
 * owner role the resolver has already proven the viewer is that owner.
 */
export function siteCapabilityGrant(
  decision: { role: SiteRole | string; site: { projectId?: string | null; userId?: string | null } },
  capability: SiteCapability,
  viewerUserId: string | null | undefined,
): SiteCapabilityGrant {
  const projectId = decision.site.projectId
  const ownerId = decision.role === 'owner' ? viewerUserId : decision.role === 'member' ? decision.site.userId : null
  if (!viewerUserId) return { ok: false, status: 401, reason: 'sign_in' }
  if (decision.role === 'provisional_session' || !projectId || !ownerId || (decision.role !== 'owner' && decision.role !== 'member'))
    return { ok: false, status: 403, reason: 'claim' }
  if (!siteRoleAllows(decision.role, capability)) return { ok: false, status: 403, reason: 'owner_only' }
  return { ok: true, projectId, actingUserId: ownerId, actorUserId: viewerUserId }
}

export const TEAM_SEAT_LIMIT = 50
export const TEAM_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000
