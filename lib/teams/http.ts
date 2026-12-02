import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { TEAM_ERRORS } from '@/lib/marketing/copy/teams'
import { RateLimitError } from '@/lib/security/rate-limit'
import { TeamError } from './service'

export const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' } as const

export async function teamSessionUserId(): Promise<string | null> {
  const session = await auth.api.getSession({ headers: await headers() }).catch(() => null)
  return session?.user?.id ?? null
}

export function teamJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: PRIVATE_HEADERS })
}

export function teamRouteError(error: unknown) {
  const response = error instanceof TeamError ? apiError(error.message, error.status, { code: error.code })
    : error instanceof RateLimitError ? apiError(TEAM_ERRORS.rateLimited, 429, { code: 'RATE_LIMITED' })
      : handleRouteError(error, TEAM_ERRORS.generic)
  for (const [key, value] of Object.entries(PRIVATE_HEADERS)) response.headers.set(key, value)
  return response
}

export function teamSignIn() {
  return apiError(TEAM_ERRORS.signIn, 401, { code: 'UNAUTHORIZED', action: 'sign_in' })
}
