'use client'

import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import { AUTH } from '@/lib/marketing/copy/auth'
import { parseApiErrorResponse } from '@/lib/api/parse-error'
import { trackEvent } from '@/lib/analytics/events'
import { fetchJsonWithDeadline } from '@/lib/api/client-request'
import type { MeUser } from '@/lib/auth/me-contract'

export type { MeUser } from '@/lib/auth/me-contract'

/**
 * Raised when a claim is refused because the plan already covers as many
 * websites as it includes. Distinct from a transient failure so the surface can
 * offer the upgrade step instead of a retry that cannot succeed.
 */
export interface ClaimUpgrade {
  kind: 'claim-limit'
  /** API detail stating the concrete capacity, when the body carried one. */
  message?: string
}

interface MeState {
  claimChanged?: boolean
  user: MeUser | null
  isLoading: boolean
  claimedCount: number | null
  error: string | null
}

type ClaimOptions = { showToast?: boolean; selection?: { accountId: string; hostname: string } }

interface MeContextValue extends MeState {
  claimUpgrade: ClaimUpgrade | null
  ensureLoaded: () => Promise<{ user?: MeUser | null } | null>
  refresh: () => Promise<{ user?: MeUser | null } | null>
  claimAnonymous: (options?: ClaimOptions) => Promise<{
    user?: MeUser | null
    claimedCount?: number
  } | null>
  dismissClaimUpgrade: () => void
}

const MeContext = createContext<MeContextValue | null>(null)
let claimToastShown = false

/**
 * Claim responses that mean "this plan cannot hold another Site", not
 * "something broke". Anything else keeps the generic retry path. 409 is the
 * status /api/me/claim answers the product limit with, so a body whose code is
 * missing (or unreadable) is still classified rather than reported as a fault.
 */
const CLAIM_UPGRADE_CODES = new Set(['PROJECT_LIMIT', 'UPGRADE_REQUIRED'])

function claimUpgradeFrom(
  body: { code?: string; message?: string },
  status: number
): ClaimUpgrade | null {
  const isLimit = CLAIM_UPGRADE_CODES.has(body.code ?? '') || status === 409
  if (!isLimit) return null
  return { kind: 'claim-limit', ...(body.message ? { message: body.message } : {}) }
}

/**
 * The claim limit is a session fact, not a screen fact. The claim runs under the
 * root provider during /post-login and the notice renders under the app
 * provider on the dashboard, which are two independent contexts. The signal
 * lives beside them so both read the same value instead of the customer losing
 * the reason for the block at the redirect.
 */
let sharedClaimUpgrade: ClaimUpgrade | null = null
const claimUpgradeListeners = new Set<(next: ClaimUpgrade | null) => void>()

function publishClaimUpgrade(next: ClaimUpgrade | null) {
  if (sharedClaimUpgrade === next) return
  sharedClaimUpgrade = next
  for (const listener of claimUpgradeListeners) listener(next)
}

export function MeProvider({
  children,
  initialUser,
}: {
  children: React.ReactNode
  initialUser?: MeUser | null
}) {
  const initiallyResolved = initialUser !== undefined
  const [state, setState] = useState<MeState>({
    user: initialUser ?? null,
    isLoading: !initiallyResolved,
    claimedCount: null,
    error: null,
  })
  const [claimUpgrade, setClaimUpgrade] = useState<ClaimUpgrade | null>(sharedClaimUpgrade)
  const settledRef = useRef(initiallyResolved)
  const requestRef = useRef<Promise<{ user?: MeUser | null } | null> | null>(null)
  const claimRequestRef = useRef<Promise<{ user?: MeUser | null; claimedCount?: number } | null> | null>(null)
  const sessionRevision = useRef(0)

  useEffect(() => {
    const listener = (next: ClaimUpgrade | null) => setClaimUpgrade(next)
    claimUpgradeListeners.add(listener)
    setClaimUpgrade(sharedClaimUpgrade)
    return () => {
      claimUpgradeListeners.delete(listener)
    }
  }, [])

  const load = useCallback(async (force = false) => {
    if (claimRequestRef.current) return claimRequestRef.current
    if (!force && settledRef.current) return { user: state.user }
    if (requestRef.current) return requestRef.current
    const revision = sessionRevision.current

    // Background session updates must preserve content that is still hydrating.
    startTransition(() => {
      setState((current) => revision === sessionRevision.current ? { ...current, isLoading: true, error: null, claimChanged: false } : current)
    })
    requestRef.current = fetchJsonWithDeadline('/api/me', force ? { cache: 'no-store' } : {})
      .then(async ({ response, body }) => {
        if (!response.ok) throw new Error(AUTH.me.loadError)
        // The signed-out response has no account fields to validate. Only load
        // the account schema for other payloads, including malformed responses.
        const data = body && typeof body === 'object' && 'user' in body && body.user === null
          ? { user: null }
          : (await import('@/lib/auth/me-contract')).meResponseSchema.parse(body)
        if (revision !== sessionRevision.current) return null
        settledRef.current = true
        startTransition(() => {
          setState((current) => revision === sessionRevision.current ? {
            ...current,
            user: data.user ?? null,
            isLoading: false,
            error: null,
          } : current)
        })
        return data
      })
      .catch(() => {
        if (revision !== sessionRevision.current) return null
        settledRef.current = true
        startTransition(() => {
          setState((current) => revision === sessionRevision.current ? { ...current, isLoading: false, error: AUTH.me.loadError } : current)
        })
        return null
      })
      .finally(() => {
        if (revision === sessionRevision.current) requestRef.current = null
      })

    return requestRef.current
  }, [state.user])

  const ensureLoaded = useCallback(() => load(false), [load])
  const refresh = useCallback(() => load(true), [load])

  const claimAnonymous = useCallback((options?: ClaimOptions) => {
    if (claimRequestRef.current) return claimRequestRef.current
    // Claim is the authoritative session transition. Earlier lookups cannot
    // overwrite it, and consumers joining during claim await the same result.
    sessionRevision.current += 1
    requestRef.current = null
    // Clear the previous attempt's limit signal so a retry after a real change
    // is not blocked by a stale notice.
    publishClaimUpgrade(null)
    setState((current) => ({ ...current, isLoading: true, error: null, claimChanged: false }))
    const pending = Promise.resolve().then(async () => {
      try {
        const { meClaimResponseSchema } = await import('@/lib/auth/me-contract')
        const { response, body } = await fetchJsonWithDeadline('/api/me/claim', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true, ...options?.selection }),
        })
        if (!response.ok) {
          const failure = await parseApiErrorResponse(response, body)
          const unavailable = response.status === 503 && failure.code === 'PREVIEW_UNAVAILABLE'
          publishClaimUpgrade(claimUpgradeFrom(failure, response.status))
          const error = failure.code === 'CLAIM_CHANGED' ? AUTH.me.claimChanged
            : unavailable ? AUTH.me.claimUnavailable : AUTH.me.claimError
          setState((current) => ({ ...current, isLoading: false, error, claimChanged: failure.code === 'CLAIM_CHANGED' }))
          if (options?.showToast) toast.error(unavailable ? error : AUTH.me.claimFailure)
          return null
        }
        const data = meClaimResponseSchema.parse(body)
        settledRef.current = true
        publishClaimUpgrade(null)
        setState({
          user: data.user ?? null,
          isLoading: false,
          claimedCount: data.claimedCount ?? 0,
          error: null,
        })
        if (options?.showToast && data.claimedCount > 0 && !claimToastShown) {
          claimToastShown = true
          toast.success(AUTH.me.claimSuccess(data.claimedCount))
        }
        if (data.claimedCount > 0) {
          try { trackEvent('audits_claimed', { claimed_count: data.claimedCount }) }
          catch { /* Optional analytics cannot turn an accepted claim into a failure. */ }
        }
        return data
      } catch {
        publishClaimUpgrade(null)
        setState((current) => ({ ...current, isLoading: false, error: AUTH.me.claimError }))
        if (options?.showToast) toast.error(AUTH.me.claimFailure)
        return null
      }
    }).finally(() => {
      if (claimRequestRef.current === pending) claimRequestRef.current = null
    })
    claimRequestRef.current = pending
    return pending
  }, [])

  const dismissClaimUpgrade = useCallback(() => {
    publishClaimUpgrade(null)
    setClaimUpgrade(null)
  }, [])

  const value = useMemo(
    () => ({
      ...state,
      claimUpgrade,
      ensureLoaded,
      refresh,
      claimAnonymous,
      dismissClaimUpgrade,
    }),
    [claimAnonymous, claimUpgrade, dismissClaimUpgrade, ensureLoaded, refresh, state]
  )

  return <MeContext.Provider value={value}>{children}</MeContext.Provider>
}

export function useMe(options?: { load?: boolean }) {
  const context = useContext(MeContext)
  if (!context) throw new Error('useMe must be used within MeProvider')
  const { ensureLoaded } = context

  useEffect(() => {
    if (options?.load === false) return
    void ensureLoaded()
  }, [ensureLoaded, options?.load])

  return context
}
