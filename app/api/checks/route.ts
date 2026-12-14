import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import { headers } from 'next/headers'
import { handleRouteError, apiError, auditLimitResponse } from '@/lib/api/errors'
import {
  AuditLimitError,
  ParentAuditError,
} from '@/lib/audit/create-audit'
import { checkAndPlan } from '@/lib/audit/task-contracts'
import { normalizeAuditNavigationUrl } from '@/lib/audit/url'
import { scanAccessInputSchema, parseScanAccessInput } from '@/lib/audit/scan-access-input'
import { canUseEphemeralScanAccess } from '@/lib/audit/scan-access-auth'
import { prisma } from '@/lib/db'
import { enforceRateLimit, recordRateLimit, requestClientId } from '@/lib/security/rate-limit'
import { readVisitorKey, resolveVisitorKey } from '@/lib/sites/visitor-identity'
import { CHECK_VISITOR_HANDOFF } from '@/lib/audit/check-visitor-handoff'
import { computeEnqueueDelay, getWorkerQueueEstimate } from '@/lib/queue/estimate'
import { buildAttribution, parseClientAuditSource } from '@/lib/leads/attribution'
import { normalizeCampaignTag, normalizeCampaignClickId } from '@/lib/analytics/campaign-attribution'
import { isAnalyticsJourneyId } from '@/lib/analytics/journey-id'
import { ANALYTICS_CONSENT_COOKIE } from '@/lib/analytics/consent'
import { readGuideEntry } from '@/lib/analytics/guide-entry'
import { SITE_URL } from '@/lib/marketing/copy/brand'
import { AUDIT_ERRORS } from '@/lib/marketing/copy/errors'

const createSchema = z.object({
  url: z.string().url('Enter a valid URL that starts with https://'),
  mode: z.enum(['single', 'critical_path']).optional(),
  parentId: z.string().optional(),
  source: z.string().optional(),
  utmSource: z.string().optional(),
  utmMedium: z.string().optional(),
  utmCampaign: z.string().optional(),
  gclid: z.string().optional(),
  fbclid: z.string().optional(),
  journeyId: z.string().refine(isAnalyticsJourneyId).optional(),
  scanAccess: scanAccessInputSchema.optional(),
})

export async function POST(req: NextRequest) {
  const requestStartedAt = performance.now()
  try {
    const body = await req.json().catch(() => ({}))
    const parsed = createSchema.safeParse(body)

    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return apiError(issue?.message ?? 'Invalid URL', 400, issue?.path[0] === 'url' ? { code: 'INVALID_URL' } : undefined)
    }

    const urlResult = normalizeAuditNavigationUrl(parsed.data.url)
    if (!urlResult.ok) {
      return apiError(urlResult.error, 400, { code: 'INVALID_URL' })
    }
    const { url } = urlResult

    const session = await auth.api.getSession({ headers: await headers() }).catch(() => null)
    // Abuse control (IP) and identity (private visitor token) are separate.
    // The IP bounds flooding; the visitor key owns the Site board and scopes
    // scan reuse so no visitor inherits another's scan.
    let visitorKey: string | undefined
    if (!session?.user) {
      const prepareVisitor = !parsed.data.parentId && !parsed.data.scanAccess &&
        req.headers.get(CHECK_VISITOR_HANDOFF.header) === CHECK_VISITOR_HANDOFF.version
      if (prepareVisitor) {
        visitorKey = (await readVisitorKey()) ?? undefined
        if (!visitorKey) {
          // Return the cookie before creating anything the visitor could lose.
          await resolveVisitorKey()
          const response = apiError(AUDIT_ERRORS.visitorCookieRequired, CHECK_VISITOR_HANDOFF.preparedStatus, {
            code: CHECK_VISITOR_HANDOFF.preparedCode,
          })
          response.headers.set('Cache-Control', 'private, no-store')
          return response
        }
      } else {
        visitorKey = await resolveVisitorKey()
      }
    }
    const clientId = requestClientId(req.headers)

    const criticalPath = parsed.data.mode !== 'single'

    // Hard abuse ceilings, on separate counters from the soft delay limits below.
    // Normal bursts stay delay-queued; only egregious flooding from a single
    // client or against a single target is rejected outright (429). This stops a
    // free/anonymous caller from filling the worker queue and screenshot storage.
    await Promise.all([
      enforceRateLimit({
        scope: session?.user ? 'audit-user-hard' : 'audit-client-hard',
        identifier: session?.user?.id ?? clientId,
        limit: session?.user ? 120 : 60,
        windowSeconds: 3600,
        onRedisDown: 'reject',
      }),
      enforceRateLimit({
        scope: 'audit-host-hard',
        identifier: new URL(url).hostname,
        limit: 120,
        windowSeconds: 3600,
        onRedisDown: 'reject',
      }),
    ])

    const [userLimit, hostLimit, workerEstimate] = await Promise.all([
      recordRateLimit({
        scope: session?.user ? 'audit-user' : 'audit-client',
        identifier: session?.user ? session?.user.id : clientId,
        limit: session?.user ? 30 : 10,
        windowSeconds: 3600,
        onRedisDown: 'reject',
      }),
      recordRateLimit({
        scope: 'audit-host',
        identifier: new URL(url).hostname,
        limit: 20,
        windowSeconds: 3600,
        onRedisDown: 'reject',
      }),
      getWorkerQueueEstimate(),
    ])

    const rateLimitRetryAfter = Math.max(
      userLimit.exceeded ? userLimit.retryAfterSeconds : 0,
      hostLimit.exceeded ? hostLimit.retryAfterSeconds : 0
    )

    let queueInfo = computeEnqueueDelay(
      rateLimitRetryAfter,
      workerEstimate
    )
    const { delayMs } = queueInfo

    const referer = req.headers.get('referer')
    const refererUrl = referer ? (() => { try { return new URL(referer) } catch { return null } })() : null
    const refererPath = refererUrl?.pathname ?? null
    const clientSource = parseClientAuditSource(parsed.data.source)
    const consented = req.cookies?.get(ANALYTICS_CONSENT_COOKIE)?.value === 'granted'
    const journeyId = consented ? parsed.data.journeyId : undefined
    const guideParams = refererPath === '/new' ? refererUrl?.searchParams : undefined
    const guideOrigin = refererUrl?.origin
    const publicGuideOrigin = guideOrigin === req.nextUrl.origin || guideOrigin === SITE_URL.replace(/\/$/, '')
    const guideEntry = guideParams && publicGuideOrigin && !session?.user && !parsed.data.parentId &&
      clientSource === 'HOMEPAGE' && journeyId
      ? readGuideEntry(guideParams) : undefined
    if (parsed.data.scanAccess) {
      if (!session?.user) {
        return apiError('Sign in required for preview scan access', 401, { code: 'UNAUTHORIZED', action: 'sign_in' })
      }
      const scanAccessUser = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { id: true, role: true, plan: true, subscriptionStatus: true },
      })
      if (!scanAccessUser || !canUseEphemeralScanAccess(scanAccessUser)) {
        return apiError('Preview scan access requires the Team plan', 402, {
          code: 'UPGRADE_REQUIRED',
          action: 'view_pricing',
        })
      }
    }
    const scanAccess =
      session?.user && parsed.data.scanAccess
        ? parseScanAccessInput(parsed.data.scanAccess)
        : null
    if (parsed.data.scanAccess && session?.user && !scanAccess) {
      return apiError('Scan access must include HTTP basic auth, cookies, or headers', 400)
    }
    const attribution = buildAttribution({
      url,
      source: clientSource,
      referer: refererUrl && ['http:', 'https:'].includes(refererUrl.protocol) ? refererUrl.origin + refererUrl.pathname : null,
      pathname: refererPath ?? req.nextUrl.pathname,
      utmSource: consented ? normalizeCampaignTag(parsed.data.utmSource) : undefined,
      utmMedium: consented ? normalizeCampaignTag(parsed.data.utmMedium) : undefined,
      utmCampaign: consented ? normalizeCampaignTag(parsed.data.utmCampaign) : undefined,
      gclid: consented ? normalizeCampaignClickId(parsed.data.gclid) : undefined,
      fbclid: consented ? normalizeCampaignClickId(parsed.data.fbclid) : undefined,
      journeyId,
      guideEntry,
    })

    const outcome = await checkAndPlan({
      url,
      userId: session?.user?.id ?? null,
      parentId: parsed.data.parentId,
      clientId: session?.user ? undefined : clientId,
      visitorKey,
      auditMode: criticalPath ? 'CRITICAL_PATH' : 'SINGLE',
      delayMs,
      attribution,
      scanAccess,
    })

    // The first estimate preceded a cold wake. Do not present stale outage
    // information after the worker has accepted this check.
    if (process.env.WORKER_WAKE_ORIGIN && !workerEstimate.workerAvailable && !outcome.reused) {
      const refreshed = await getWorkerQueueEstimate().catch(() => null)
      if (refreshed) queueInfo = computeEnqueueDelay(rateLimitRetryAfter, refreshed)
    }
    return NextResponse.json(
      {
        reportId: outcome.reportId,
        siteId: outcome.siteId,
        siteUrl: outcome.siteUrl,
        status: outcome.status,
        reused: Boolean(outcome.reused),
        isLoggedIn: Boolean(session?.user),
        queued: queueInfo.queued,
        queueReason: queueInfo.queueReason,
        queue: queueInfo.queue,
      },
      {
        status: 201,
        headers: {
          'Server-Timing': `check-create;dur=${(
            performance.now() - requestStartedAt
          ).toFixed(1)}`,
        },
      }
    )
  } catch (err) {
    if (err instanceof AuditLimitError) {
      return auditLimitResponse(err)
    }
    if (err instanceof ParentAuditError) {
      return apiError(err.message, err.status, {
        code: err.status === 401 ? 'AUTH_REQUIRED' : 'PARENT_AUDIT_INVALID',
      })
    }
    return handleRouteError(err)
  }
}
