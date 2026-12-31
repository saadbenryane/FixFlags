import { cookies, headers } from 'next/headers'
import { prisma } from '@/lib/db'
import { hasUnlimitedScans, isDevUnlimitedScans } from '@/lib/auth/permissions'
import type { UsageLimitResult } from '@/lib/audit/check-limit'
import { consumePurchasedCredit } from '@/lib/billing/credits'
import { enforceRateLimit } from '@/lib/security/rate-limit'
import { anonymousClaimExpiry, CLAIM_TTL_SECONDS, createAnonymousClaims, readAnonymousClaimIds, remainingAnonymousClaim } from '@/lib/security/anonymous-claim'
import { sharedCookieDomain } from '@/lib/http/site-host'
import { PLAN_LIMIT_NOTICE } from '@/lib/marketing/copy/auth'
import { rollUserUsagePeriod } from '@/lib/billing/usage-period'
import { hasOpenBetaAccess } from '@/lib/billing/beta-policy'

type CookieReader = {
  get: (name: string) => { value: string } | undefined
  getAll?: () => Array<{ name: string; value: string }>
}

export {
  isAtCheckLimit,
  checkUsageProgress,
  limitErrorCodeForPlan,
  wouldBlockNewCheck,
  type UsageLimitAction,
  type UsageLimitCode,
  type UsageLimitResult,
} from '@/lib/audit/check-limit'

export const ANON_AUDIT_IDS_COOKIE = 'ff_anon_report_ids'

/**
 * Signed-out visitors get a repeating teaser allowance rather than one scan for
 * the lifetime of the cookie. Weekly, not monthly, because the only thing an
 * anonymous scan can produce is evidence on the page in front of them; waiting a
 * month to re-read it teaches nothing that a second scan would not.
 *
 * It stays below the Free plan deliberately. A signed-out scan is a teaser: no AI
 * judge, one page of depth, no history and no Watch. Granting an anonymous
 * visitor the Free plan's frequency would give away the paid tier's headline
 * number for a strictly thinner result, and would remove the reason to claim the
 * report. Frequency is therefore the one thing the signed-out tier does not sell.
 */
export const ANON_SCAN_LIMIT = 1
export const ANON_SCAN_WINDOW_SECONDS = 60 * 60 * 24 * 7

const ANON_SCAN_LIMIT_MESSAGE = PLAN_LIMIT_NOTICE.copy['anon-scan-limit'].body

/** Soft ceiling: clearing cookies must not unlock unlimited free triage. */
export const ANON_IP_SOFT_LIMIT = ANON_SCAN_LIMIT
export const ANON_IP_SOFT_WINDOW_SECONDS = ANON_SCAN_WINDOW_SECONDS

export function readAnonAuditIds(raw: string | undefined): string[] {
  return readAnonymousClaimIds(raw)
}

/** Prefer a valid signed claim when www/apex left both a host-only and Domain cookie. */
export function readAnonAuditIdsFromStore(store: CookieReader): string[] {
  return readAnonAuditIds(signedCookieFromStore(store))
}

function signedCookieFromStore(store: CookieReader): string | undefined {
  const values: string[] = []
  const listed = typeof store.getAll === 'function' ? store.getAll() ?? [] : []
  for (const cookie of listed) {
    if (cookie.name === ANON_AUDIT_IDS_COOKIE && cookie.value) values.push(cookie.value)
  }
  if (values.length === 0) {
    const one = store.get(ANON_AUDIT_IDS_COOKIE)?.value
    if (one) values.push(one)
  }
  for (const value of values) {
    const ids = readAnonAuditIds(value)
    if (ids.length > 0) return value
  }
  return undefined
}

export async function readClaimedAnonymousIds(): Promise<string[]> {
  return readAnonAuditIdsFromStore(await cookies())
}

export function claimsAnonymousReport(
  claimedIds: string[],
  reportId: string,
  parentId?: string | null
): boolean {
  return claimedIds.includes(reportId) || (parentId != null && claimedIds.includes(parentId))
}

async function requestHostname(): Promise<string | null> {
  try {
    const headerStore = await headers()
    const raw = headerStore.get('x-forwarded-host') ?? headerStore.get('host')
    return raw?.split(',')[0]?.trim().split(':')[0] ?? null
  } catch {
    return null
  }
}

/**
 * Anonymous allowance gate. Counts this browser's own teaser scans inside the
 * current window rather than treating any past claim as permanent, so a visitor
 * can come back next week. The IP ceiling below is what actually bounds abuse,
 * because a cleared cookie is not a new visitor.
 */
export async function checkAnonymousAuditAllowed(): Promise<UsageLimitResult> {
  if (isDevUnlimitedScans()) return { allowed: true }

  const ids = await readClaimedAnonymousIds()
  if (ids.length > 0) {
    // Confirm the tracked scans still exist so a stale or garbage cookie cannot
    // permanently lock a first-time visitor.
    const windowStart = new Date(Date.now() - ANON_SCAN_WINDOW_SECONDS * 1000)
    const usedInWindow = await prisma.audit.count({
      where: { id: { in: ids }, userId: null, createdAt: { gte: windowStart } },
    })
    if (usedInWindow >= ANON_SCAN_LIMIT) {
      return {
        allowed: false,
        error: ANON_SCAN_LIMIT_MESSAGE,
        code: 'AUTH_REQUIRED',
        action: 'signup',
      }
    }
  }

  return { allowed: true }
}

/**
 * Soft IP ceiling for anonymous creates. Cookie is the product gate; this limits
 * cookie-clearing abuse. Throws RateLimitError when exceeded.
 */
export async function enforceAnonymousIpSoftCeiling(clientId: string): Promise<void> {
  if (isDevUnlimitedScans()) return
  await enforceRateLimit({
    scope: 'anon-teaser-ip',
    identifier: clientId,
    limit: ANON_IP_SOFT_LIMIT,
    windowSeconds: ANON_IP_SOFT_WINDOW_SECONDS,
  })
}

/**
 * Record a teaser scan and keep every earlier one reachable.
 *
 * The previous scan is prepended rather than replaced. A signed-out visitor now
 * earns more than one scan, and each of those reports has to stay openable from
 * this browser, so overwriting would leave the earlier report unreachable the
 * moment a second scan happened.
 */
export async function trackAnonymousAuditId(auditId: string): Promise<void> {
  const cookieStore = await cookies()
  const domain = sharedCookieDomain(undefined, await requestHostname())
  const secure = process.env.NODE_ENV === 'production'
  const existing = readAnonAuditIdsFromStore(cookieStore)
  const now = Date.now()
  const value = createAnonymousClaims([auditId, ...existing], now)
  const expiresAt = anonymousClaimExpiry(now)
  // Reissuing a cookie renews every included report. Never shorten a concurrent renewal.
  await prisma.audit.updateMany({
    where: { id: { in: readAnonymousClaimIds(value, now) }, userId: null, projectId: null,
      anonymousClaimExpiresAt: { lt: expiresAt } },
    data: { anonymousClaimExpiresAt: expiresAt },
  })
  const base = {
    httpOnly: true,
    maxAge: CLAIM_TTL_SECONDS,
    sameSite: 'lax' as const,
    path: '/',
    secure,
  }
  // Drop a leftover host-only cookie so it cannot shadow the shared Domain claim.
  if (domain) {
    cookieStore.set(ANON_AUDIT_IDS_COOKIE, '', {
      httpOnly: true,
      maxAge: 0,
      sameSite: 'lax',
      path: '/',
      secure,
    })
  }
  cookieStore.set(ANON_AUDIT_IDS_COOKIE, value, {
    ...base,
    ...(domain ? { domain } : {}),
  })
}

export async function clearAnonymousAuditCookie(saved?: ReadonlySet<string>): Promise<void> {
  const cookieStore = await cookies()
  const domain = sharedCookieDomain(undefined, await requestHostname())
  const value = saved && signedCookieFromStore(cookieStore)
  const remaining = value && remainingAnonymousClaim(value, saved)
  if (remaining) {
    const options = { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: process.env.NODE_ENV === 'production' }
    if (domain) cookieStore.set(ANON_AUDIT_IDS_COOKIE, '', { ...options, maxAge: 0 })
    cookieStore.set(ANON_AUDIT_IDS_COOKIE, remaining.value, { ...options, domain, expires: remaining.expires })
    return
  }
  cookieStore.delete(ANON_AUDIT_IDS_COOKIE)
  if (domain) {
    cookieStore.set(ANON_AUDIT_IDS_COOKIE, '', {
      httpOnly: true,
      maxAge: 0,
      sameSite: 'lax',
      path: '/',
      domain,
    })
  }
}

/**
 * Count a completed new-URL or update review against the user's product-review quota.
 * Idempotent via usageCountedAt. New, update, claimed anonymous, and Watch
 * reviews all consume the same monthly pool.
 */
export async function incrementUsageOnCompleteForAudit(
  auditId: string,
  userId: string
): Promise<void> {
  if (isDevUnlimitedScans()) return

  await prisma.$transaction(async (tx) => {
    const user = await rollUserUsagePeriod(tx, userId)
    const audit = await tx.audit.findUnique({
      where: { id: auditId },
      select: { usageCountedAt: true, userId: true, skipUsageCount: true },
    })
    if (!audit || audit.userId !== userId || audit.usageCountedAt) return

    if (user && hasOpenBetaAccess(user)) {
      if (!audit.skipUsageCount) {
        await tx.user.update({ where: { id: userId }, data: { auditsUsed: { increment: 1 } } })
      }
      await tx.audit.update({ where: { id: auditId }, data: { usageCountedAt: new Date() } })
      return
    }

    if (user && hasUnlimitedScans(user)) {
      await tx.audit.update({
        where: { id: auditId },
        data: { usageCountedAt: new Date() },
      })
      return
    }

    if (audit.skipUsageCount) {
      await tx.audit.update({
        where: { id: auditId },
        data: { usageCountedAt: new Date() },
      })
      return
    }

    const userForLimit = await tx.user.findUnique({
      where: { id: userId },
      select: { auditsUsed: true, auditsLimit: true },
    })
    if (userForLimit && userForLimit.auditsUsed < userForLimit.auditsLimit) {
      await tx.user.update({
        where: { id: userId },
        data: { auditsUsed: { increment: 1 } },
      })
    } else {
      const consumed = await consumePurchasedCredit(tx, userId)
      if (!consumed) {
        await tx.user.update({
          where: { id: userId },
          data: { auditsUsed: { increment: 1 } },
        })
      }
    }

    await tx.audit.update({
      where: { id: auditId },
      data: { usageCountedAt: new Date() },
    })
  })
}
