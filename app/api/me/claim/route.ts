import { NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { claimAnonymousAudits, peekAnonymousAudits } from '@/lib/audit/claim-anonymous'
import { enforceRateLimit, requestClientId } from '@/lib/security/rate-limit'
import { meUserSelect, serializeMeUser } from '@/lib/auth/me-user'
import { PreviewUnavailable } from '@/lib/audit/preview-archive/storage'
import { ProductLimitReached } from '@/lib/billing/product-capacity'
import { PLAN_LIMIT_NOTICE } from '@/lib/marketing/copy/auth'

export async function GET() {
  try {
    const requestHeaders = await headers()
    const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null)
    if (!session?.user?.id) return apiError('Unauthorized', 401)
    const response = NextResponse.json(await peekAnonymousAudits(session.user.id))
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) { return handleRouteError(error) }
}

export async function POST(request: Request) {
  try {
    const requestHeaders = await headers()
    const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null)
    if (!session?.user?.id) return apiError('Unauthorized', 401)

    await enforceRateLimit({
      scope: 'me-claim',
      identifier: `${session.user.id}:${requestClientId(requestHeaders)}`,
      limit: 10,
      windowSeconds: 60,
    })

    const body: unknown = await request.json().catch(() => null)
    const confirmed = typeof body === 'object' && body !== null && 'confirm' in body && body.confirm === true
    const claimedCount = confirmed ? await claimAnonymousAudits(session.user.id, { requireFreeSlot: true }) : 0
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: meUserSelect,
    })

    return NextResponse.json({
      claimedCount,
      user: user ? await serializeMeUser(user, session.user) : null,
    })
  } catch (error) {
    if (error instanceof PreviewUnavailable) return apiError(error.message, 503, { code: 'PREVIEW_UNAVAILABLE' })
    if (error instanceof ProductLimitReached) {
      return apiError(
        PLAN_LIMIT_NOTICE.copy['claim-limit'].body,
        409,
        { code: 'PROJECT_LIMIT', action: 'upgrade' }
      )
    }
    return handleRouteError(error)
  }
}
