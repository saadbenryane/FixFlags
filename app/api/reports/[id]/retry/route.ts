import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { handleRouteError, apiError } from '@/lib/api/errors'
import { auditAccessSourceSelect, canManageAudit, canRetryAnonymousAudit } from '@/lib/audit/access'
import { resolveSessionUser } from '@/lib/audit/fetch-audit'
import { retryAudit } from '@/lib/audit/retry-audit'
import { ParentAuditError } from '@/lib/audit/create-audit'
import { enforceRateLimit, requestClientId } from '@/lib/security/rate-limit'
import { readClaimedAnonymousIds } from '@/lib/audit/usage'
import { headers } from 'next/headers'
import { peekVisitorKey } from '@/lib/sites/visitor-identity'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const response = await retryReport(params)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

async function retryReport(params: Promise<{ id: string }>) {
  try {
    const { id } = await params
    const session = await resolveSessionUser()
    const anonAuditIds = await readClaimedAnonymousIds()

    const clientId = requestClientId(await headers())
    await enforceRateLimit({ scope: 'audit-retry', identifier: `${session?.user?.id ?? clientId}:${clientId}`, limit: 10, windowSeconds: 60 })
    const audit = await prisma.audit.findUnique({
      where: { id },
      select: { ...auditAccessSourceSelect, triageAt: true, failureCode: true },
    })
    if (!audit) return apiError('Report not found', 404)
    const hasPreviewClaim = canRetryAnonymousAudit(audit, id, anonAuditIds)
    if (!canManageAudit(audit, session?.user) && !hasPreviewClaim) {
      return apiError('You do not have access to this report', 403)
    }

    const triageDegraded =
      audit.status === 'COMPLETED' && !audit.triageAt && Boolean(audit.failureCode)
    // The provisional admission owns the decision about recorded page failures.
    const provisionalRecheck = hasPreviewClaim && audit.status === 'COMPLETED'
    if (audit.status !== 'FAILED' && !triageDegraded && !provisionalRecheck) {
      return apiError('Only failed or AI-degraded reports can be retried', 400)
    }

    const result = await retryAudit(id, { userId: session?.user?.id ?? null,
      anonymousAuditIds: anonAuditIds, visitorKey: await peekVisitorKey(), clientId })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof ParentAuditError) return apiError(err.message, err.status)
    return handleRouteError(err)
  }
}
