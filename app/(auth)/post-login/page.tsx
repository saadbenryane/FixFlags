'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Route } from 'next'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useSearchParams } from 'next/navigation'
import { useAuthRedirect } from '@/hooks/useAuthRedirect'
import { useMe } from '@/hooks/useMe'
import { trackEvent } from '@/lib/analytics/events'
import { AUTH } from '@/lib/marketing/copy-barrel'
import { useSiteAuthContext } from '@/hooks/useSiteAuthContext'
import { runPostLoginClaimFlow, type ClaimFlowAccount } from '@/hooks/post-login-claim-flow'
import { useSiteAction } from '@/hooks/useSiteAction'
import { fetchJsonWithDeadline } from '@/lib/api/client-request'

function PostLoginRedirect() {
  const { navigateAfterAuth, next, plan, from } = useAuthRedirect()
  const { user, isLoading, error, claimAnonymous, refresh } = useMe({ load: false })
  const { hostname, siteHref, isSiteContext } = useSiteAuthContext(next)
  const searchParams = useSearchParams()
  const isNewOauthUser = searchParams.get('signup') === '1'
  const trackedRef = useRef(false)
  const claimStarted = useRef(false)
  const [pendingHosts, setPendingHosts] = useState<string[] | null>(null)
  const [peekError, setPeekError] = useState(false)
  const [lastAction, setLastAction] = useState<'peek' | 'add' | 'continue'>('peek')
  const { busy, error: flowError, submit } = useSiteAction()

  const trackSignup = useCallback((account: ClaimFlowAccount | null | undefined) => {
    if (!isNewOauthUser || !account || trackedRef.current) return
    trackedRef.current = true
    try {
      trackEvent('signed_up', { method: 'oauth', plan: plan ?? undefined, email: account.email, user_id: account.id, from: from ?? undefined })
    } catch { /* Optional analytics cannot interrupt the sign-in handoff. */ }
  }, [isNewOauthUser, plan, from])

  const startClaimFlow = useCallback(async () => {
    setLastAction('add')
    await submit(signal => runPostLoginClaimFlow({
      signal,
      claim: () => claimAnonymous({ showToast: true }),
      shouldEnroll: async () => false,
      skipEnrollment: true,
      showEnrollment: () => {},
      beforeNavigate: claimed => trackSignup(claimed.user === undefined ? user : claimed.user),
      navigate: navigateAfterAuth,
    }), () => null)
  }, [claimAnonymous, navigateAfterAuth, submit, trackSignup, user])

  const continueWithoutClaim = useCallback(async () => {
    setLastAction('continue')
    await submit(async signal => {
      const loaded = await refresh()
      if (!loaded?.user || signal.aborted) throw new Error('Could not load account')
      trackSignup(loaded.user)
      await navigateAfterAuth()
      return true
    }, () => null)
  }, [refresh, navigateAfterAuth, submit, trackSignup])

  const peek = useCallback(async () => {
    setLastAction('peek')
    setPeekError(false)
    try {
      const { response, body } = await fetchJsonWithDeadline('/api/me/claim', { cache: 'no-store' })
      if (!response.ok || !body || typeof body !== 'object') throw new Error('Could not check pending reports')
      const data = body as { hostnames?: unknown; hasFreeSlot?: unknown }
      if (!Array.isArray(data.hostnames) || !data.hostnames.every(host => typeof host === 'string') || typeof data.hasFreeSlot !== 'boolean')
        throw new Error('Invalid pending reports')
      if (data.hasFreeSlot && data.hostnames.length > 0) setPendingHosts(data.hostnames)
      else await continueWithoutClaim()
    } catch { setPeekError(true) }
  }, [continueWithoutClaim])

  useEffect(() => {
    let active = true
    // Effect replay retires an unstarted read before it can navigate.
    void Promise.resolve().then(() => {
      if (!active || claimStarted.current) return
      claimStarted.current = true
      void peek()
    })
    return () => { active = false }
  }, [peek])

  if (error || flowError || peekError) {
    return (
      <div className="flex max-w-sm flex-col items-center gap-3 text-center" role="alert">
        <p className="font-medium">{isSiteContext ? AUTH.reportContext.saveError : AUTH.postLogin.retryTitle}</p>
        <p className="text-sm text-muted-foreground">{isSiteContext ? error ?? AUTH.me.claimError : AUTH.postLogin.retryBody}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => void (lastAction === 'add' ? startClaimFlow() : lastAction === 'continue' ? continueWithoutClaim() : peek())}
            loading={busy}
            className="min-h-11"
          >
            {AUTH.reportContext.retryCta}
          </Button>
          {siteHref ? (
            <Button asChild variant="outline" className="min-h-11">
              <Link href={siteHref as Route}>{AUTH.reportContext.backCta}</Link>
            </Button>
          ) : (
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => void navigateAfterAuth()}
              disabled={busy}
            >
              {AUTH.postLogin.continueCta}
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (pendingHosts) {
    return (
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <p className="font-medium text-foreground">
          {pendingHosts.length === 1 ? AUTH.postLogin.claimPrompt(pendingHosts[0]) : AUTH.postLogin.claimMultiple(pendingHosts)}
        </p>
        <p className="text-sm text-muted-foreground">{AUTH.postLogin.claimBody}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => void startClaimFlow()} loading={busy}>{AUTH.postLogin.claimAdd}</Button>
          <Button variant="outline" onClick={() => void continueWithoutClaim()} disabled={busy}>{AUTH.postLogin.claimNotNow}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex max-w-sm flex-col items-center gap-3 text-center" role="status" aria-live="polite">
      {isLoading ? (
        <Loader2 className="h-8 w-8 animate-spin text-brand" aria-hidden />
      ) : (
        <CheckCircle2 className="h-8 w-8 text-success" aria-hidden />
      )}
      <div>
        <p className="font-medium text-foreground">
          {isSiteContext
            ? isLoading
              ? AUTH.reportContext.saving(hostname)
              : AUTH.reportContext.unlocking
            : AUTH.postLogin.signingIn}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {AUTH.reportContext.waiting}
        </p>
      </div>
    </div>
  )
}

function PostLoginContext() {
  const params = useSearchParams()
  const context = JSON.stringify([params.get('next'), params.get('plan'), params.get('from'), params.get('signup') === '1'])
  return <PostLoginRedirect key={context} />
}

export default function PostLoginPage() {
  return (
    <Suspense fallback={<div className="h-20 w-56 animate-pulse rounded-card bg-muted/50" aria-label={AUTH.postLogin.preparing} />}>
      <PostLoginContext />
    </Suspense>
  )
}
