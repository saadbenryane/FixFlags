import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { headers } from 'next/headers'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { requireSiteAccess } from '@/lib/sites/request-access'
import { siteCapabilityGrant } from '@/lib/teams/permissions'
import { actorScopedIdempotencyKey } from '@/lib/teams/access'
import { requestOutcomeRun } from '@/lib/sites/application/run-requests'

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ siteId: string; outcomeId: string }> },
) {
  try {
    const session = await auth.api.getSession({ headers: await headers() }).catch(() => null)
    if (!session?.user?.id) return apiError('Sign in to verify this Outcome.', 401)
    const { siteId, outcomeId } = await context.params
    const resolved = await requireSiteAccess(siteId)
    if (!resolved.ok) return apiError(resolved.message, resolved.status)
    const access = siteCapabilityGrant(resolved.decision, 'verify_fixes', session.user.id)
    if (!access.ok) return apiError('Claim this Site before verifying an Outcome.', 403)
    const idempotencyKey = actorScopedIdempotencyKey(access.actorUserId, access.actingUserId, req.headers.get('idempotency-key') ?? undefined)
    const result = await requestOutcomeRun({
      projectId: access.projectId,
      outcomeId,
      // Team members verify through the Site owner's allowance and execution authority.
      userId: access.actingUserId,
      source: 'WEB',
      idempotencyKey,
    })
    return NextResponse.json(result, { status: result.reused ? 200 : 202 })
  } catch (error) {
    return handleRouteError(error, 'Could not start this verification')
  }
}
