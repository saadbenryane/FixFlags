'use client'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Route } from 'next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupInput } from '@/components/ui/input-group'
import { ArrowRight, Link2, Loader2 } from 'lucide-react'
import { REVIEW_ENTRY } from '@/lib/marketing/copy/terminology'
import { AUDIT_PROGRESS, AUDIT_ERRORS, WEBSITE_ADDRESS_ERROR_COPY } from '@/lib/marketing/copy/errors'
import { parseWebsiteAddress } from '@/lib/utils/website-address'
import type { PlanLimitKind } from '@/lib/marketing/copy/auth'
import { URL_PLACEHOLDER } from '@/lib/marketing/copy/brand'
import { cn } from '@/lib/utils'
import { trackEvent } from '@/lib/analytics/events'
import { useMe } from '@/hooks/useMe'
import {
  startScanWithHandoff,
  trackStartedAudit,
  type CreateCheckResult,
} from '@/lib/audit/start-scan-handoff'
import { ReportClaimDialog } from '@/components/auth/ReportClaimDialog'
import { PlanLimitNotice } from '@/components/audit/PlanLimitNotice'
import { readOrCreateAnalyticsJourneyId } from '@/lib/analytics/journey-id'
import { isControlledGooglePath } from '@/lib/analytics/controlled-pageview'
import { consentedCampaignAttribution } from '@/lib/analytics/campaign-attribution'
import { readPublicEntrySurface } from '@/lib/analytics/entry-surface'
import type { AnonymousCheckLimit } from '@/lib/audit/check-limit-utils'

const AUTOSTART_DONE_PREFIX = 'ff:autostart-url'
const ANONYMOUS_LIMIT_EVENT = { visitor: 'anon_teaser_used', network: 'anon_network_limit' } as const

/**
 * A created check can be refused for two different reasons that need different
 * words: the plan has no room for another Site, or the plan's analyses for the
 * period are spent. The API answers both with HTTP 402; the action it returns
 * is what separates them.
 */
function planLimitKind(result: Extract<CreateCheckResult, { ok: false }>): PlanLimitKind | null {
  if (result.code === 'AUTH_REQUIRED') return null
  if (result.status !== 402 && result.action !== 'buy_credits' && result.action !== 'upgrade') {
    return null
  }
  return result.action === 'buy_credits' || result.code === 'TOKEN_LIMIT'
    ? 'check-limit'
    : 'site-limit'
}

export function AuditInput({
  variant = 'default',
  source,
  idSuffix = '',
  initialUrl = '',
  autoStart = false,
  ctaPlacement,
  showLandingExtras = true,
  submitLabel = REVIEW_ENTRY.cta,
  urlPlaceholder = REVIEW_ENTRY.urlPlaceholder,
}: {
  variant?: 'default' | 'landing'
  /** Audit attribution source sent to POST /api/checks (defaults from variant). */
  source?: 'homepage' | 'dashboard' | 'report' | 'tool_page' | 'issue_page' | 'benchmark_page'
  idSuffix?: string
  initialUrl?: string
  /** When true and initialUrl is set, submit once on mount (post-signup handoff). */
  autoStart?: boolean
  /** Distinguishes hero vs final CTA on the landing page for funnel attribution. */
  ctaPlacement?: 'hero' | 'final'
  /** Landing-only sample CTA. */
  showLandingExtras?: boolean
  submitLabel?: string
  urlPlaceholder?: string
}) {
  const inputId = `audit-url${idSuffix}`
  const errorId = `audit-url-error${idSuffix}`
  const router = useRouter()
  const { user, claimUpgrade, dismissClaimUpgrade } = useMe()
  const actorId = user?.id ?? null
  const autoStartKey = `${AUTOSTART_DONE_PREFIX}:${JSON.stringify(actorId)}`
  const [url, setUrl] = useState(initialUrl)
  const [loading, setLoading] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [failure, setFailure] = useState<{ kind: 'url' | 'request'; message: string } | null>(null)
  const urlError = failure?.kind === 'url' ? failure.message : ''
  const [planLimit, setPlanLimit] = useState<{ kind: PlanLimitKind; message: string } | null>(null)
  const [signupHandoff, setSignupHandoff] = useState<{ url: string; anonymousLimit?: AnonymousCheckLimit } | null>(null)
  const signupOpener = useRef<HTMLElement | null>(null)
  const autoStartedRef = useRef(false)
  const submission = useRef(false)
  const requestOwner = useRef<AbortController | null>(null)
  const urlInput = useRef<HTMLInputElement>(null)
  const recoveryFocus = useRef<{ owner: AbortController; origin: HTMLElement } | null>(null)
  const resolvedPlacement = ctaPlacement ?? (variant === 'landing' ? 'hero' : undefined)
  const isLanding = variant === 'landing'

  useLayoutEffect(() => {
    const owner = new AbortController()
    requestOwner.current = owner
    recoveryFocus.current = null
    // Retire submission feedback while preserving the draft and sign-in continuation.
    submission.current = false
    autoStartedRef.current = false
    setLoading(false)
    setFailure(null)
    setPlanLimit(null)
    return () => {
      owner.abort()
      if (requestOwner.current === owner) { requestOwner.current = null; recoveryFocus.current = null }
    }
  }, [actorId])
  useLayoutEffect(() => {
    const recovery = recoveryFocus.current
    if (!failure || loading || !recovery) return
    recoveryFocus.current = null
    if (requestOwner.current !== recovery.owner || recovery.owner.signal.aborted || !recovery.origin.isConnected ||
      document.activeElement !== document.body && document.activeElement !== recovery.origin) return
    const target = failure.kind === 'url' ? urlInput.current : recovery.origin
    if (target?.isConnected && !target.matches(':disabled')) target.focus({ preventScroll: true })
  }, [failure, loading])
  useEffect(() => { setHydrated(true) }, [])

  async function submitUrl(inputUrl?: string) {
    const owner = requestOwner.current
    if (!owner || owner.signal.aborted || submission.current) return
    const current = () => requestOwner.current === owner && !owner.signal.aborted
    const focused = document.activeElement
    const origin = focused instanceof HTMLElement && urlInput.current?.form?.contains(focused) ? focused : null
    recoveryFocus.current = null
    setFailure(null)
    setPlanLimit(null)

    const publishFailure = (kind: 'url' | 'request', message: string) => {
      recoveryFocus.current = origin ? { owner, origin } : null
      setFailure({ kind, message })
    }

    const failValidation = (reason: string, message: string) => {
      publishFailure('url', message)
      trackEvent('scan_validation_failed', {
        reason,
        cta_placement: resolvedPlacement ?? (isLanding ? 'hero' : 'dashboard'),
      })
    }

    const address = parseWebsiteAddress(inputUrl ?? url, { inferHttps: true })
    if (!address.ok) {
      failValidation(address.reason, WEBSITE_ADDRESS_ERROR_COPY[address.reason])
      return
    }
    const normalized = address.url, parsedUrl = address.parsed
    const hostname = parsedUrl.hostname.toLowerCase().replace(/\.$/, '')
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '[::1]'
    ) {
      failValidation('localhost', AUDIT_ERRORS.urlLocalhost)
      return
    }

    submission.current = true
    setUrl(normalized)
    setLoading(true)
    const params = new URLSearchParams(window.location.search)
    const entryPage = isControlledGooglePath(window.location.pathname) ? window.location.pathname : undefined
    const auditSource = source ?? (isLanding ? readPublicEntrySurface(params) ?? 'homepage' : 'dashboard')
    const isPublicEntry = auditSource === 'homepage' || auditSource === 'tool_page' || auditSource === 'issue_page' || auditSource === 'benchmark_page'
    const campaign = isPublicEntry ? consentedCampaignAttribution(params) : undefined
    let journeyId: string | null = null
    try { if (isPublicEntry) journeyId = readOrCreateAnalyticsJourneyId() } catch { /* Attribution is optional. */ }
    const result: CreateCheckResult = await startScanWithHandoff({
      url: normalized,
      signal: owner.signal,
      body: {
        url: normalized,
        source: auditSource,
        ...campaign,
        journeyId: journeyId ?? undefined,
      },
      navigate: (href) => { if (current()) router.replace(href as Route) },
      onStarted: (data) => {
        if (!current()) return
        const isLoggedIn =
          typeof data.isLoggedIn === 'boolean' ? data.isLoggedIn : Boolean(user)
        trackStartedAudit({
          source: auditSource,
          isLoggedIn,
          ctaPlacement: resolvedPlacement ?? (isLanding ? 'hero' : 'dashboard'),
          utmSource: campaign?.utmSource,
          utmCampaign: campaign?.utmCampaign,
          journeyId,
          entryPage,
          reused: typeof data.reused === 'boolean' ? data.reused : undefined,
        })
      },
    }).catch(() => ({ ok: false, message: AUDIT_ERRORS.admissionBusy }))
    if (!current()) return
    if (!result.ok) {
      submission.current = false
      setLoading(false)
      if (result.code === 'AUTH_REQUIRED') {
        signupOpener.current = origin
        setSignupHandoff({ url: normalized, anonymousLimit: result.anonymousLimit })
        trackEvent('audit_limit_reached', {
          reason: result.anonymousLimit ? ANONYMOUS_LIMIT_EVENT[result.anonymousLimit] : 'anonymous_check_limit',
        })
        return
      }
      // A plan limit is a state, not a failure of the URL. It gets the shared
      // notice and a real next step; a bare sentence leaves the customer stuck.
      const limitKind = planLimitKind(result)
      if (limitKind) {
        setPlanLimit({ kind: limitKind, message: result.message })
        trackEvent('audit_limit_reached', {
          reason: limitKind === 'check-limit' ? 'plan_analyses_used' : 'plan_site_limit',
        })
        return
      }
      publishFailure(result.status === 400 && result.code === 'INVALID_URL' ? 'url' : 'request', result.message)
    }
    // On success, navigation replaces this page with the Site board.
  }

  useEffect(() => {
    if (!autoStart || !initialUrl || autoStartedRef.current) return
    const owner = requestOwner.current
    let active = true
    queueMicrotask(() => {
      if (!active || !owner || owner.signal.aborted || autoStartedRef.current) return
      autoStartedRef.current = true
      try {
        if (sessionStorage.getItem(autoStartKey) === initialUrl) return
        sessionStorage.setItem(autoStartKey, initialUrl)
      } catch {
        // sessionStorage unavailable: fall through and submit once for this mount.
      }
      void submitUrl(initialUrl)
    })
    return () => { active = false }
    // Automatic handoff belongs to this account; retained markers prevent remount duplicates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, initialUrl, autoStartKey])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    await submitUrl()
  }

  function handleLandingTrySample() {
    trackEvent('clicked_sample_cta', { placement: 'hero' })
    const target = document.getElementById('sample-review')
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    router.push('/#sample-review')
  }

  function handleDismissPlanLimit() {
    setPlanLimit(null)
    dismissClaimUpgrade()
  }

  // A refused claim is the more specific truth, so it outranks the limit the
  // follow-up analysis then hit.
  const activePlanLimit = claimUpgrade
    ? { kind: claimUpgrade.kind, message: claimUpgrade.message }
    : planLimit

  const describedBy = urlError ? errorId : undefined
  const busy = loading

  const fieldHeightClass = 'h-12 min-h-12'
  const fieldHeightInputClass = 'h-12 min-h-12 py-0 leading-none'

  return (
    <div className={cn('flex w-full flex-col gap-3', isLanding ? 'w-full' : 'max-w-2xl')}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        {isLanding ? (
          <InputGroup data-audit-entry={resolvedPlacement} className="gap-1.5 rounded-[var(--radius-inner)] border-border/35 bg-background p-1.5 shadow-glass-deep sm:flex-row sm:flex-wrap sm:items-center sm:gap-1 sm:p-1.5">
            <label htmlFor={inputId} className="sr-only">
              Website URL
            </label>
            <div className="flex min-w-0 flex-1 items-center sm:basis-52">
              <span
                className="inline-flex shrink-0 items-center self-center pl-3.5 text-muted-foreground/80 sm:pl-4"
                aria-hidden
              >
                <Link2 className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <InputGroupInput
                ref={urlInput}
                id={inputId}
                name="url"
                type="text"
                inputMode="url"
                autoComplete="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                placeholder={urlPlaceholder}
                value={url}
                onFocus={() => {
                  if (resolvedPlacement === 'hero' || resolvedPlacement === 'final') {
                    trackEvent('audit_intent', {
                      cta_placement: resolvedPlacement,
                      from: resolvedPlacement,
                    })
                  }
                }}
                onChange={(e) => {
                  setUrl(e.target.value)
                  setFailure(null)
                }}
                disabled={!hydrated || busy}
                aria-invalid={Boolean(urlError)}
                aria-describedby={describedBy}
                className="h-12 min-h-12 flex-1 pl-2.5 pr-2 text-base placeholder:text-muted-foreground/70 sm:h-[3.25rem] sm:min-h-[3.25rem] sm:pl-2.5 sm:text-base"
              />
            </div>
            <Button
              type="submit"
              variant="brand"
              size="lg"
              disabled={!hydrated || busy}
              className={cn(
                'inline-flex h-auto min-h-12 w-full shrink-0 items-center justify-center gap-3 rounded-control px-3.5 text-sm font-semibold sm:min-h-[3.25rem] sm:w-auto sm:grow sm:min-w-[min(100%,10.5rem)] sm:px-4 sm:text-base'
              )}
            >
              {busy ? (
                <>
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="animate-spin" />
                    {AUDIT_PROGRESS.submitLoading}
                  </span>
                </>
              ) : (
                <>
                  <span>{submitLabel}</span>
                  <ArrowRight aria-hidden="true" />
                </>
              )}
            </Button>
          </InputGroup>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor={inputId} className="sr-only">
              Website URL
            </label>
            <Input
              ref={urlInput}
              id={inputId}
              name="url"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              placeholder={URL_PLACEHOLDER}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value)
                setFailure(null)
              }}
              className={cn(fieldHeightInputClass, 'flex-1 text-base')}
              disabled={!hydrated || busy}
              aria-invalid={Boolean(urlError)}
              aria-describedby={urlError ? errorId : undefined}
            />
            <Button
              type="submit"
              variant="brand"
              size="lg"
              disabled={!hydrated || busy}
              className={cn(
                fieldHeightClass,
                'w-full shrink-0 gap-2 px-6 sm:w-auto'
              )}
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {AUDIT_PROGRESS.submitLoading}
                </>
              ) : (
                <>
                  {submitLabel}
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </div>
        )}
        {failure && (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {failure.message}
          </p>
        )}
      </form>

      {activePlanLimit ? (
        <PlanLimitNotice
          kind={activePlanLimit.kind}
          message={activePlanLimit.message}
          onDismiss={handleDismissPlanLimit}
        />
      ) : null}

      {isLanding && showLandingExtras ? (
        <div className="flex flex-col items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={handleLandingTrySample}
            className="px-0 text-sm text-muted-foreground hover:text-foreground"
          >
            {REVIEW_ENTRY.trySampleCta}
            <ArrowRight className="ml-1 h-3.5 w-3.5" />
          </Button>
        </div>
      ) : null}

      <ReportClaimDialog
        open={signupHandoff !== null}
        onOpenChange={open => { if (!open) setSignupHandoff(null) }}
        from="report"
        reason="scan-limit"
        anonymousLimit={signupHandoff?.anonymousLimit}
        nextPath={signupHandoff ? `/dashboard?url=${encodeURIComponent(signupHandoff.url)}` : '/dashboard'}
        restoreFocus={() => {
          const opener = signupOpener.current
          signupOpener.current = null
          const target = opener?.isConnected && !opener.matches(':disabled') ? opener : urlInput.current
          target?.focus({ preventScroll: true })
        }}
      />
    </div>
  )
}
