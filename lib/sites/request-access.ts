import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { readClaimedAnonymousIds } from '@/lib/audit/usage'
import { peekVisitorKey } from '@/lib/sites/visitor-identity'
import {
  resolveSiteAccess,
  siteAccessHttpStatus,
  type SiteAccessDecision,
} from '@/lib/sites/access'
import { SITE_ERRORS } from '@/lib/marketing/copy/errors'
import { siteCapabilityGrant, type SiteCapability } from '@/lib/teams/permissions'

/** Resolve the current Site viewer from session + anon visitor key + claim cookie. */
export async function currentSiteViewer(): Promise<{
  userId: string | null
  sessionKey: string
  anonAuditIds: string[]
}> {
  const headerStore = await headers()
  const session = await auth.api.getSession({ headers: headerStore }).catch(() => null)
  const anonAuditIds = await readClaimedAnonymousIds()
  return {
    userId: session?.user?.id ?? null,
    // Read-only: resolving a board must never mint an identity, and it must
    // match the key that wrote the board, not the request IP.
    sessionKey: await peekVisitorKey(),
    anonAuditIds,
  }
}

export async function requireSiteAccess(siteId: string): Promise<
  | { ok: true; decision: Extract<SiteAccessDecision, { ok: true }>; previewViewer?: { userId: string | null; anonAuditIds: string[] } }
  | { ok: false; status: 404; message: string }
> {
  const viewer = await currentSiteViewer()
  const decision = await resolveSiteAccess(siteId, viewer)
  if (!decision.ok) {
    return {
      ok: false,
      status: siteAccessHttpStatus(decision),
      message: SITE_ERRORS.notFound,
    }
  }
  if (decision.role === 'provisional_session') {
    return { ok: true, decision, previewViewer: { userId: viewer.userId, anonAuditIds: viewer.anonAuditIds } }
  }
  return { ok: true, decision }
}

/** Resolve an authenticated owner and the private Project behind one Site. */
export async function requireSiteOwner(siteId: string): Promise<
  | { ok: true; decision: Extract<SiteAccessDecision, { ok: true }>; projectId: string }
  | { ok: false; status: 401 | 403 | 404; message: string }
> {
  const access = await requireSiteAccess(siteId)
  if (!access.ok) return access
  const projectId = access.decision.site.projectId
  if (access.decision.role !== 'owner' || !projectId) {
    return access.decision.authenticated
      ? { ok: false, status: 403, message: 'Claim this Site first.' }
      : { ok: false, status: 401, message: 'Sign in required' }
  }
  return { ok: true, decision: access.decision, projectId }
}

/**
 * Resolve a signed-in owner or team member allowed one Site capability.
 * `actingUserId` is the Site owner whose existing authority (allowance,
 * execution fences, evidence readers) performs the work; `actorUserId` is the
 * person who asked. Owner-only capabilities refuse members with 403.
 */
export async function requireSiteCapability(siteId: string, capability: SiteCapability): Promise<
  | { ok: true; decision: Extract<SiteAccessDecision, { ok: true }>; projectId: string; actingUserId: string; actorUserId: string }
  | { ok: false; status: 401 | 403 | 404; message: string }
> {
  const viewer = await currentSiteViewer()
  const decision = await resolveSiteAccess(siteId, viewer)
  if (!decision.ok) return { ok: false, status: siteAccessHttpStatus(decision), message: SITE_ERRORS.notFound }
  const grant = siteCapabilityGrant(decision, capability, viewer.userId)
  if (!grant.ok) return { ok: false, status: grant.status, message: grant.reason === 'owner_only' ? SITE_ERRORS.ownerOnly
    : grant.reason === 'claim' ? 'Claim this Site first.' : 'Sign in required' }
  return { ...grant, decision }
}
