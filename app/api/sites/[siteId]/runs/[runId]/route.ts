import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { headers } from 'next/headers'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { requireSiteAccess } from '@/lib/sites/request-access'
import { siteCapabilityGrant } from '@/lib/teams/permissions'
import { getOwnedRun } from '@/lib/sites/application/run-requests'

export async function GET(
  _req: Request,
  context: { params: Promise<{ siteId: string; runId: string }> },
) {
  try {
    const session = await auth.api.getSession({ headers: await headers() }).catch(() => null)
    if (!session?.user?.id) return apiError('Sign in to view this run.', 401)
    const { siteId, runId } = await context.params
    const resolved = await requireSiteAccess(siteId)
    if (!resolved.ok) return apiError(resolved.message, resolved.status)
    const access = siteCapabilityGrant(resolved.decision, 'read_results', session.user.id)
    if (!access.ok) return apiError('Run not found', 404)
    // Runs belong to the Site owner's ledger; a team member reads them through that owner.
    const run = await getOwnedRun(access.actingUserId, runId, access.projectId)
    if (!run) return apiError('Run not found', 404)
    return NextResponse.json(run)
  } catch (error) {
    return handleRouteError(error)
  }
}
