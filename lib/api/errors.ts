import { PreviewCapacityError } from '@/lib/audit/preview-capacity'
import { ProductAdmissionBusy } from '@/lib/billing/product-transaction'
import { AUDIT_ERRORS } from '@/lib/marketing/copy/errors'
import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import type { UsageLimitAction, UsageLimitCode } from '@/lib/audit/usage'
import type { AnonymousCheckLimit } from '@/lib/audit/check-limit-utils'
import { randomUUID } from 'node:crypto'
import { RateLimitError } from '@/lib/security/rate-limit'
import { logger } from '@/lib/logger'
import { isSupportError } from '@/lib/live-support/errors'
import { AuditUrlError } from '@/lib/audit/url'
import { AuditLimitError } from '@/lib/audit/create-audit'
import { SiteRunRefusal } from '@/lib/sites/application/run-refusal'
import { SiteNotFound } from '@/lib/sites/domain/site-errors'
import { ImprovementAttemptConflict } from '@/lib/improvements/attempt-intent'
import { AdminActionError } from '@/lib/admin/errors'

export interface ApiErrorBody {
  code: UsageLimitCode | string
  message: string
  action?: UsageLimitAction | string
  anonymousLimit?: AnonymousCheckLimit
  requestId: string
}

export function apiError(
  message: string,
  status = 500,
  extras?: Partial<Pick<ApiErrorBody, 'code' | 'action' | 'anonymousLimit' | 'requestId'>>
) {
  const requestId = extras?.requestId ?? randomUUID()
  return NextResponse.json(
    {
      code: extras?.code ?? (status === 403 && message === 'Claim this Site first.' ? 'SITE_CLAIM_REQUIRED' : `HTTP_${status}`),
      message,
      action: extras?.action,
      anonymousLimit: extras?.anonymousLimit,
      requestId,
    },
    { status }
  )
}

export function auditLimitResponse(err: AuditLimitError, requestId?: string) {
  return apiError(err.message, 402, { code: err.code, action: err.action, anonymousLimit: err.anonymousLimit, requestId })
}

export function handleRouteError(err: unknown, fallback = 'Something went wrong'): NextResponse {
  if (err instanceof AdminActionError) return apiError(err.message, err.status, { code: err.code })
  const requestId = randomUUID()
  logger.error('API route error', err instanceof Error ? err : new Error(String(err)))

  if (isSupportError(err)) {
    return apiError(err.message, err.status, { code: err.code, requestId })
  }

  if (err instanceof AuditUrlError) {
    if (err.code === 'DNS_UNAVAILABLE') return apiError(err.message, 503, { code: err.code, action: 'retry', requestId })
    return apiError(err.message, 400, { code: 'INVALID_URL', requestId })
  }

  // A plan allowance running out is a capacity answer, not a server fault. Handled
  // centrally because any route that starts a scan can now reach it, and a route
  // that omits the branch reports "could not start" for a limit that is simply
  // spent, which is both false and leaves the customer with nothing to do.
  // A Site the caller does not own is not found for that caller. Reporting a
  // server fault here would tell a customer their Site broke when the truth
  // is that it belongs to somebody else.
  if (err instanceof SiteNotFound) {
    return apiError(err.message, 404, { code: err.code, requestId })
  }

  if (err instanceof SiteRunRefusal || err instanceof ImprovementAttemptConflict) {
    return apiError(err.message, err.status, { code: err.code, requestId,
      ...(err instanceof SiteRunRefusal && err.action ? { action: err.action } : {}) })
  }

  if (err instanceof AuditLimitError) {
    return auditLimitResponse(err, requestId)
  }

  if (err instanceof RateLimitError) {
    const response = apiError(err.message, 429, {
      code: 'RATE_LIMITED',
      action: 'retry',
      requestId,
    })
    response.headers.set('Retry-After', String(err.retryAfter))
    return response
  }

  if (err instanceof PreviewCapacityError) {
    const response = apiError(AUDIT_ERRORS.previewBusy, 503, { code: 'PREVIEW_BUSY', action: 'retry', requestId })
    response.headers.set('Retry-After', '300')
    return response
  }

  if (err instanceof ProductAdmissionBusy) {
    const response = apiError(AUDIT_ERRORS.admissionBusy, 503, { code: err.code, action: 'retry', requestId })
    response.headers.set('Retry-After', '1')
    return response
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return apiError('A record with this value already exists', 409, { requestId })
    }
    if (err.code === 'P2025') {
      return apiError('Record not found', 404, { requestId })
    }
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    return apiError('Database is not configured. Check DATABASE_URL and run migrations.', 503, {
      requestId,
    })
  }

  if (err instanceof Error) {
    if (err.message.includes('REDIS_URL')) {
      return apiError('Queue is not configured. Check REDIS_URL.', 503, { requestId })
    }
    return apiError(fallback, 500, { requestId })
  }

  return apiError(fallback, 500, { requestId })
}


