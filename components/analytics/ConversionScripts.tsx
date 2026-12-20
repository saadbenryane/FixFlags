'use client'

import { InteractiveButton } from '@/components/ui/interactive-controls'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useFixedBottomNotice } from '@/components/system/useFixedBottomNotice'
import { ChevronDown } from 'lucide-react'
import Script from 'next/script'
import { getGoogleAdsId, getMetaPixelId } from '@/lib/analytics/ad-conversions'
import {
  CLICK_IDS_COOKIE,
  CLICK_IDS_MAX_AGE,
  serializeClickIds,
} from '@/lib/analytics/click-ids'
import {
  ANALYTICS_CONSENT_EVENT,
  ANALYTICS_PREFERENCES_EVENT,
  type AnalyticsConsent,
  readAnalyticsConsent,
  isGoogleAnalyticsEnabled,
  writeAnalyticsConsent,
} from '@/lib/analytics/consent'
import { ANALYTICS_CONSENT_COPY } from '@/lib/marketing/copy/legal'
import { getGoogleAnalyticsId, initializeGoogleTag, isAnalyticsSuppressedPath, trackControlledGooglePageview } from '@/lib/analytics/gtag'
import { isControlledGooglePath, usesControlledGooglePageviews } from '@/lib/analytics/controlled-pageview'
import { CAMPAIGN_STORAGE_KEY, consentedCampaignAttribution, normalizeCampaignClickId } from '@/lib/analytics/campaign-attribution'
import { ANALYTICS_JOURNEY_STORAGE_KEY } from '@/lib/analytics/journey-id'
import { carriesPrivateContinuation, isAuthContinuationPath, isWaitlistPath } from '@/lib/http/private-document'
import styles from './ConversionScripts.module.css'

/**
 * Capture ad click ids (gclid/fbclid) from the landing URL into a first-party
 * cookie so the server-side signup hook can attribute the account to the click,
 * even for visitors who sign up without running a scan.
 */
function useCaptureCampaign(enabled: boolean, pathname: string | null) {
  useEffect(() => {
    if (!enabled || !pathname) return
    const params = new URLSearchParams(window.location.search)
    consentedCampaignAttribution(params)
    const gclid = params.getAll('gclid').length === 1 ? normalizeCampaignClickId(params.get('gclid')) : undefined
    const fbclid = params.getAll('fbclid').length === 1 ? normalizeCampaignClickId(params.get('fbclid')) : undefined
    if (!gclid && !fbclid) return
    const value = serializeClickIds({ gclid: gclid ?? null, fbclid: fbclid ?? null })
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${CLICK_IDS_COOKIE}=${encodeURIComponent(value)}; path=/; max-age=${CLICK_IDS_MAX_AGE}; SameSite=Lax${secure}`
  }, [enabled, pathname])
}

export function ConversionScripts() {
  const pathname = usePathname()
  if (pathname && (isAuthContinuationPath(pathname) || isWaitlistPath(pathname))) {
    return <Suspense fallback={null}><AuthContinuationAnalytics pathname={pathname} /></Suspense>
  }
  return <AnalyticsForPage pathname={pathname} analyticsSuppressed={isAnalyticsSuppressedPath(pathname)} />
}

function AuthContinuationAnalytics({ pathname }: { pathname: string }) {
  const params = useSearchParams()
  return <AnalyticsForPage pathname={pathname} analyticsSuppressed={!params || carriesPrivateContinuation(pathname, params)} />
}

function AnalyticsForPage({ pathname, analyticsSuppressed }: { pathname: string | null; analyticsSuppressed: boolean }) {
  const gaId = getGoogleAnalyticsId()
  const adsId = getGoogleAdsId()
  const pixelId = getMetaPixelId()
  const controlled = usesControlledGooglePageviews()
  const trackedPath = controlled ? pathname : null
  // The neutral notice is present in the first HTML. The pre-paint preference
  // bootstrap suppresses it for returning visitors until hydration resolves.
  const [consent, setConsent] = useState<AnalyticsConsent | null>()
  const [googleReady, setGoogleReady] = useState(false)
  const [showPreferences, setShowPreferences] = useState(false)
  const preferencesOpener = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const excludedGooglePath = controlled && (!trackedPath || !isControlledGooglePath(trackedPath))
    if (gaId) (window as unknown as Record<string, unknown>)[`ga-disable-${gaId}`] = analyticsSuppressed || excludedGooglePath || !isGoogleAnalyticsEnabled()
    trackControlledGooglePageview(trackedPath, analyticsSuppressed || excludedGooglePath)
    window.fbq?.(
      'consent',
      analyticsSuppressed ? 'revoke' : readAnalyticsConsent() === 'granted' ? 'grant' : 'revoke',
    )
  }, [trackedPath, controlled, analyticsSuppressed, gaId])
  useEffect(() => {
    if (analyticsSuppressed) return
    setGoogleReady(initializeGoogleTag())
    setConsent(readAnalyticsConsent())
    const onConsent = (event: Event) => {
      setGoogleReady(initializeGoogleTag())
      trackControlledGooglePageview(trackedPath, analyticsSuppressed)
      const choice = (event as CustomEvent<AnalyticsConsent>).detail
      window.fbq?.('consent', choice === 'granted' ? 'grant' : 'revoke')
      if (choice === 'denied') {
        document.cookie = `${CLICK_IDS_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`
        try {
          window.sessionStorage.removeItem(ANALYTICS_JOURNEY_STORAGE_KEY)
          window.sessionStorage.removeItem(CAMPAIGN_STORAGE_KEY)
        } catch {
          // Storage can be unavailable in privacy-restricted browsers.
        }
      }
      setConsent(choice)
      setShowPreferences(false)
      preferencesOpener.current?.focus({ preventScroll: true })
      preferencesOpener.current = null
    }
    const onPreferences = () => {
      preferencesOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setShowPreferences(true)
    }
    window.addEventListener(ANALYTICS_CONSENT_EVENT, onConsent)
    window.addEventListener(ANALYTICS_PREFERENCES_EVENT, onPreferences)
    return () => {
      window.removeEventListener(ANALYTICS_CONSENT_EVENT, onConsent)
      window.removeEventListener(ANALYTICS_PREFERENCES_EVENT, onPreferences)
    }
  }, [trackedPath, analyticsSuppressed])

  const enabled = !analyticsSuppressed && consent === 'granted'
  const asking = !analyticsSuppressed && (consent == null || showPreferences)
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!showPreferences) return
    const choice = notice.current?.querySelector<HTMLButtonElement>('button')
    choice?.focus({ preventScroll: true })
    choice?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  }, [showPreferences])
  useFixedBottomNotice(notice, asking, 10)
  useCaptureCampaign(enabled, pathname)

  const gtagId = gaId || (enabled ? adsId : undefined)

  // Queue public page views while the visitor reads. Keep auth and reservation flows immediate.
  // Campaign arrivals and visitors who opted in start measurement immediately.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (started || analyticsSuppressed || !googleReady || !gtagId || consent === undefined || consent === 'denied') return
    const params = new URLSearchParams(window.location.search)
    const campaign = Array.from(params.keys()).some(key => /^(utm_|gclid$|fbclid$|wbraid$|gbraid$)/i.test(key))
    const immediateFlow = pathname && (isAuthContinuationPath(pathname) || isWaitlistPath(pathname))
    if (immediateFlow || enabled || campaign) {
      setStarted(true)
      return
    }
    const start = (event: Event) => {
      if (event.target instanceof Node && notice.current?.contains(event.target)) return
      setStarted(true)
    }
    const interactions = ['pointerdown', 'keydown', 'click', 'scroll']
    interactions.forEach(type => window.addEventListener(type, start, { passive: true }))
    return () => interactions.forEach(type => window.removeEventListener(type, start))
  }, [analyticsSuppressed, consent, enabled, googleReady, gtagId, pathname, started])

  if (analyticsSuppressed) return null
  return (
    <>
      {started && consent !== undefined && consent !== 'denied' && gtagId && googleReady ? (
        <Script
          id="google-tag"
          src={`https://www.googletagmanager.com/gtag/js?id=${gtagId}`}
          strategy="afterInteractive"
        />
      ) : null}
      {enabled && pixelId ? (
        <Script id="meta-pixel" strategy="lazyOnload">
          {`
            if (document.cookie.split('; ').includes('fixflags_analytics_consent=granted')) {
            !function(f,b,e,v,n,t,s)
            {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)}(window, document,'script',
            'https://connect.facebook.net/en_US/fbevents.js');
            fbq('init', '${pixelId}');
            fbq('track', 'PageView');
            }
          `}
        </Script>
      ) : null}
      {asking ? (
        <div
          ref={notice}
          data-fixed-bottom-notice="analytics"
          data-consent-unresolved={consent === undefined ? '' : undefined}
          role="dialog"
          aria-label={ANALYTICS_CONSENT_COPY.title}
          aria-describedby="analytics-consent-description"
          className={styles.notice}
        >
          <details className={styles.details}>
            <summary>{ANALYTICS_CONSENT_COPY.compactTitle}<ChevronDown size={14} aria-hidden /></summary>
            <p id="analytics-consent-description">{ANALYTICS_CONSENT_COPY.body}</p>
          </details>
          <div className={styles.actions}>
            <InteractiveButton
              type="button"
              className="min-h-11 rounded-full bg-foreground px-4 text-xs font-semibold text-background"
              onClick={() => writeAnalyticsConsent('granted')}
            >
              {ANALYTICS_CONSENT_COPY.allow}
            </InteractiveButton>
            <InteractiveButton
              type="button"
              className="min-h-11 rounded-full border border-border px-4 text-xs font-semibold text-foreground"
              onClick={() => writeAnalyticsConsent('denied')}
            >
              {ANALYTICS_CONSENT_COPY.necessaryOnly}
            </InteractiveButton>
          </div>
        </div>
      ) : null}
    </>
  )
}
