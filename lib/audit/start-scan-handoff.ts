'use client'

import { parseApiErrorResponse } from '@/lib/api/parse-error'
import { trackEvent } from '@/lib/analytics/events'
import { fetchJsonWithDeadline, withClientDeadline } from '@/lib/api/client-request'
import { setActiveAudit } from '@/lib/audit/active-audit'
import type { AnonymousCheckLimit } from '@/lib/audit/check-limit-utils'
import { CHECK_VISITOR_HANDOFF, isCheckVisitorPrepared } from '@/lib/audit/check-visitor-handoff'
import { AUDIT_ERRORS } from '@/lib/marketing/copy/errors'

type CreateCheckBody = Record<string, unknown>

export type StartScanOptions = {
  url: string
  body: CreateCheckBody
  /** POST path. Defaults to /api/checks. */
  endpoint?: string
  signal?: AbortSignal
  /** Analytics after success. */
  onStarted?: (data: Record<string, unknown>) => void
  errorFallback?: string
  /**
   * Navigate to the Site board. Required so first analysis opens the same
   * Site identity the board polls.
   */
  navigate: (href: string) => void
}

export type CreateCheckResult =
  | { ok: true; reportId?: string; siteId: string }
  | {
      ok: false
      message: string
      code?: string
      action?: string
      anonymousLimit?: AnonymousCheckLimit
      status?: number
    }

/**
 * Shared check creation used by URL review, Update review, and scan-deeper actions.
 * Visual pending and error states belong to the control that initiated the request.
 * Always opens `/sites/{siteId}`. Missing siteId is a hard failure (no /report fallback).
 */
export async function startScanWithHandoff(
  options: StartScanOptions
): Promise<CreateCheckResult> {
  try {
    const endpoint = options.endpoint ?? '/api/checks'
    const startsBrowserCheck = endpoint === '/api/checks' && !options.body.parentId
    const headers = { 'Content-Type': 'application/json',
      ...(startsBrowserCheck ? { [CHECK_VISITOR_HANDOFF.header]: CHECK_VISITOR_HANDOFF.version } : {}) }
    const requestBody = JSON.stringify(options.body)
    const { response: res, body } = await withClientDeadline(async signal => {
      const request = () => fetchJsonWithDeadline(endpoint, { method: 'POST', headers, body: requestBody, signal })
      const initial = await request()
      // Only the explicit response that precedes admission permits an automatic continuation.
      return startsBrowserCheck && isCheckVisitorPrepared(initial.response.status, initial.body) ? request() : initial
    }, options.signal)

    if (!res.ok) {
      if (startsBrowserCheck && isCheckVisitorPrepared(res.status, body)) {
        return { ok: false, code: CHECK_VISITOR_HANDOFF.preparedCode, status: res.status, message: AUDIT_ERRORS.visitorCookieRequired }
      }
      const parsed = await parseApiErrorResponse(res, body)
      return {
        ok: false,
        message:
          parsed.message ||
          options.errorFallback ||
          'Something went wrong. Try again.',
        code: parsed.code,
        action: parsed.action,
        ...(parsed.anonymousLimit ? { anonymousLimit: parsed.anonymousLimit } : {}),
        status: res.status,
      }
    }

    const data = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
    const reportId = typeof data.reportId === 'string' ? data.reportId : ''
    const siteId = typeof data.siteId === 'string' ? data.siteId.trim() : ''

    if (!siteId) {
      return {
        ok: false,
        message:
          options.errorFallback ||
          'Your check started, but FixFlags could not open the Site board. Try again.',
        code: 'SITE_HANDOFF_MISSING',
      }
    }

    if (options.signal?.aborted) throw new Error('Scan handoff retired')
    try { options.onStarted?.(data) } catch { /* Optional analytics cannot prevent the Site handoff. */ }
    if (options.signal?.aborted) throw new Error('Scan handoff retired')
    try {
      setActiveAudit({
        auditId: reportId || siteId,
        siteId,
      })
    } catch {
      // Storage may be unavailable; navigation still opens the board.
    }
    if (options.signal?.aborted) throw new Error('Scan handoff retired')
    options.navigate(`/sites/${encodeURIComponent(siteId)}`)
    return { ok: true, siteId, reportId: reportId || undefined }
  } catch {
    return {
      ok: false,
      message:
        options.errorFallback ||
        'Something went wrong. Try again.',
    }
  }
}

export function trackStartedAudit(args: {
  source: string
  isLoggedIn: boolean
  ctaPlacement?: 'hero' | 'final' | 'dashboard' | 'other'
  utmSource?: string | null
  utmCampaign?: string | null
  journeyId?: string | null
  entryPage?: string
  reused?: boolean
}) {
  if (args.reused === undefined) return
  const event = {
    source: args.source,
    is_logged_in: args.isLoggedIn,
    cta_placement: args.ctaPlacement,
    utm_source: args.utmSource ?? undefined,
    utm_campaign: args.utmCampaign ?? undefined,
    journey_id: args.journeyId ?? undefined,
    entry_page: args.entryPage,
    reused: args.reused,
  }
  if (args.reused) trackEvent('audit_reused', event)
  else trackEvent('started_audit', event)
}
