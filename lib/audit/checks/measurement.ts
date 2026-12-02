import type { PageMetadata } from '../metadata'
import type { DeterministicFlag } from '../flag-types'

export function runMeasurementChecks(meta: Pick<PageMetadata, 'hasAnalytics'>): DeterministicFlag[] {
  const findings: DeterministicFlag[] = []

  if (!meta.hasAnalytics) {
    findings.push({
      checkId: 'measurement-ga-gtm-posthog-missing',
      rubric: 'REACH',
      impactTag: 'MEASUREMENT',
      // POLISH, not IMPORTANT: analytics can load via a tag manager, a first-party
      // proxy, or only after consent, none of which are visible in the initial
      // HTML. Absence in HTML is a hint, not a blocker, so this must not lead a
      // report. Whether to measure at all is also the owner's call.
      severity: 'POLISH',
      problem: 'No web analytics detected in the page HTML',
      evidence:
        'No analytics snippet (GA4, GTM, PostHog, Segment, Plausible, Vercel, etc.) was found in the page HTML. If you load analytics through a tag manager, a first-party proxy, or after cookie consent, it may not appear here.',
      fix: '1. Check whether you already measure the visits and actions you care about, including tracking that runs after consent or on your server.\n2. If you need analytics, choose what to measure and configure it under your normal consent policy.\n3. Confirm that the intended analytics property records those events.',
      confidence: 0.6,
      source: 'DETERMINISTIC',
    })
  }

  // Analytics-without-consent is flagged once by `cookie-consent-absent`
  // (trust.ts). It intentionally lives there, not here, to avoid a duplicate flag.

  return findings
}
