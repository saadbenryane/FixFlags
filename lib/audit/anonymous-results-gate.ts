import type { AuditAccessContext } from '@/lib/audit/access-context'
import { customerSiteIdForAudit, siteBoardPath } from '@/lib/sites/site-id-for-audit'

/**
 * Full report, status and capture surfaces require ownership or their explicit
 * share authority. The provisional Site owns the separate public page preview.
 */
export function resultsRequireSignIn(access: AuditAccessContext | null | undefined): boolean {
  return access === 'anonymous_teaser'
}

/** The Site results gate for an anonymous check, or null when it has none. */
export async function anonymousResultsGatePath(audit: { id: string; projectId: string | null }): Promise<string | null> {
  const siteId = await customerSiteIdForAudit(audit)
  return siteId === audit.id ? null : siteBoardPath(siteId)
}
