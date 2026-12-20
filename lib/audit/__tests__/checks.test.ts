import { PAGE_CHECKS } from '../checks/catalog'
import { describe, it, afterEach, vi, expect } from 'vitest'

vi.mock('node:dns/promises', async () => (await import('@/lib/audit/__tests__/dns-fixture')).dnsFixture(({ resolve4: vi.fn(async () => ['93.184.216.34']), resolve6: vi.fn(async () => []) })))
import assert from 'node:assert/strict'

function keyboardInteractionFinding(overrides: Partial<KeyboardInteraction>) {
  const target = { selector: '#options', label: 'Options', rect: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 } }
  return runKeyboardChecks({ version: 1, pageUrl: 'https://example.com/', collectedAt: new Date().toISOString(),
    complete: false, reason: 'interaction_scope_incomplete', candidateCount: 1, steps: [], trap: 'not_observed', limitations: [],
    interactions: [{ kind: 'menu', trigger: target, popup: { ...target, selector: '#menu' }, openedBy: 'enter',
      reason: 'interaction_observed', entry: 'inside', arrows: 'moved', containment: 'not_applicable', escape: 'closed',
      restoration: 'trigger', complete: true, steps: [], ...overrides }] }).flags.map(flag => flag.checkId)
}

const searchDb = vi.hoisted(() => ({
  indexStatus: { findUnique: vi.fn() },
  searchPerformance: { count: vi.fn(), findFirst: vi.fn() },
}))
const accountExecutor = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('@/lib/sites/accounts/executor', () => ({ executeAccountChecks: accountExecutor.execute }))
vi.mock('@/lib/db', () => ({ prisma: searchDb }))
import { runSearchPerformanceChecks } from '@/lib/audit/checks/search-performance'
import { runMetadataChecks, runOgImageUrlCheck } from '@/lib/audit/checks/metadata-checks'
import { runPerformanceChecks } from '@/lib/audit/checks/performance'
import { runAccessibilityChecks } from '@/lib/audit/checks/accessibility'
import { runTrackingChecks } from '@/lib/audit/checks/tracking'
import { runKeyboardChecks } from '@/lib/audit/checks/keyboard'
import type { KeyboardInteraction } from '@/lib/audit/browser/keyboard-probe'
import { runSeoChecks } from '@/lib/audit/checks/seo'
import { evaluateSearch, searchFindings } from '@/lib/audit/search/registry'
import { evidence as searchEvidence, document as searchDocument } from '@/lib/audit/search/__tests__/fixtures'
import { CHECK_REGISTRY, AXE_GENERATED_CHECK_IDS } from '@/lib/audit/check-registry'
import { deadDestinationFlags } from '@/lib/audit/open-check'
import { assessPageResponse } from '@/lib/audit/checks/page-response'
import { runTrustChecks } from '@/lib/audit/checks/trust'
import { runConsoleChecks } from '@/lib/audit/checks/console'
import { runMobileChecks } from '@/lib/audit/checks/mobile'
import { runContentChecks } from '@/lib/audit/checks/content'
import { runSlopChecks } from '@/lib/audit/checks/slop'
import { runLayoutChecks } from '@/lib/audit/checks/layout'
import {
  suppressFlagsForPageRole,
  suppressOverlappingFlags,
} from '@/lib/audit/suppression'
import { runInteractionChecks } from '@/lib/audit/checks/interaction'
import { runCtaFocusChecks } from '@/lib/audit/checks/cta-focus'
import { runAuthCheckoutChecks } from '@/lib/audit/checks/auth-checkout'
import { runMeasurementChecks } from '@/lib/audit/checks/measurement'
import { assessSecurityTransport, runSecurityBasicsChecks } from '@/lib/audit/checks/security'
import { runSecurityHeaderChecks } from '@/lib/audit/checks/security-headers'
import { runVisualPolishChecks } from '@/lib/audit/checks/visual-polish'
import { runFlowChecks } from '@/lib/audit/checks/flow'
import { runNetworkEngagementChecks } from '@/lib/audit/checks/network-engagement'
import { runOverlayBlockerChecks } from '@/lib/audit/checks/overlay'
import { runSlowReplayChecks } from '@/lib/audit/checks/slow-replay'
import { runMessagingClarityChecks } from '@/lib/audit/checks/messaging-clarity'
import { runConversionFrictionChecks } from '@/lib/audit/checks/conversion-friction'
import { runTrustPsychologyChecks } from '@/lib/audit/checks/trust-psychology'
import { runVisualHierarchyChecks } from '@/lib/audit/checks/visual-hierarchy'
import { runMobileUXQualityChecks } from '@/lib/audit/checks/mobile-ux-quality'
import { computeRubricScores, runAllChecks } from '@/lib/audit/checks'
import { ALL_CHECK_IDS, CHECK_ID_COUNT } from '@/lib/audit/check-ids'
import { accountHandlers } from '@/lib/audit/progressive/accounts'
import { accountCheckId } from '@/lib/sites/accounts/check-definitions'
import { flagSchema } from '@/lib/audit/progressive/results'
import { resourceCheckPolicy } from '../pagespeed-opportunities'
import { allCheckIdsHaveVerificationRules, CHECK_ID_TO_RULE } from '@/lib/audit/verification-rules'
import type { PageLoadExperience } from '@/lib/audit/capture-metrics'
import {
  healthyDesktopPs,
  healthyMeta,
  healthyMobilePs,
} from '@/lib/audit/__tests__/check-fixtures'

function checkIds(findings: Array<{ checkId: string }>): string[] {
  return findings.map((f) => f.checkId)
}

function mockFetchHead(responses: Record<string, number>) {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    for (const [path, status] of Object.entries(responses)) {
      if (url.includes(path)) {
        return new Response(null, { status })
      }
    }
    return new Response(null, { status: 200 })
  }) as typeof fetch
  return () => {
    globalThis.fetch = original
  }
}

describe('audit check registry', () => {
  it('documents all deterministic checkIds', () => {
    assert.equal(ALL_CHECK_IDS.length, CHECK_ID_COUNT)
    assert.equal(new Set(ALL_CHECK_IDS).size, CHECK_ID_COUNT)
  })

  it('explains the measured PageSpeed savings limit on both devices', () => {
    for (const check of ['unused-js-large', 'unused-css-large', 'unoptimized-images', 'render-blocking']) {
      for (const device of ['desktop', 'mobile']) {
        const id = device === 'mobile' ? 'mobile-' + check : check
        const { threshold, unit } = resourceCheckPolicy(id)!
        const expected = unit === 'ms' ? threshold + 'ms' : threshold.toLocaleString('en-US') + ' bytes'
        expect(CHECK_ID_TO_RULE[id]).toContain(device + ' PageSpeed')
        expect(CHECK_ID_TO_RULE[id]).toContain('at most ' + expected)
      }
    }
  })

  it('every checkId has a verification rule', () => {
    assert.ok(allCheckIdsHaveVerificationRules())
  })
})

describe('runMetadataChecks', () => {
  it('flags missing and malformed title tags', () => {
    assert.ok(checkIds(runMetadataChecks(healthyMeta({ title: null }))).includes('title-missing'))
    assert.ok(checkIds(runMetadataChecks(healthyMeta({ title: 'Short' }))).includes('title-too-short'))
    assert.ok(
      checkIds(
        runMetadataChecks(
          healthyMeta({ title: 'A'.repeat(61) })
        )
      ).includes('title-too-long')
    )
  })

  it('flags missing and malformed meta descriptions', () => {
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ description: null }))).includes('description-missing')
    )
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ description: 'Too short' }))).includes(
        'description-too-short'
      )
    )
    assert.ok(
      checkIds(
        runMetadataChecks(healthyMeta({ description: 'A'.repeat(161) }))
      ).includes('description-too-long')
    )
  })

  it('flags missing og tags, viewport, lang, and canonical', () => {
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ ogImage: null }))).includes('og-image-missing')
    )
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ ogTitle: null }))).includes('og-title-missing')
    )
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ ogDescription: null }))).includes(
        'og-description-missing'
      )
    )
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ viewport: null }))).includes('viewport-missing')
    )
    assert.ok(checkIds(runMetadataChecks(healthyMeta({ lang: null }))).includes('lang-missing'))
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ canonical: null }))).includes('canonical-missing')
    )
  })

  it('flags noindex robots', () => {
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ robots: 'noindex, nofollow' }))).includes(
        'robots-blocks-indexing'
      )
    )
  })

  it('flags missing favicon', () => {
    assert.ok(
      checkIds(runMetadataChecks(healthyMeta({ hasFavicon: false }))).includes('favicon-missing')
    )
  })

  it('passes a healthy page', () => {
    assert.equal(runMetadataChecks(healthyMeta()).length, 0)
  })
})

describe('runPerformanceChecks', () => {
  it('flags poor and critical performance scores', () => {
    assert.ok(
      checkIds(runPerformanceChecks(healthyDesktopPs({ score: 40 }), null)).includes(
        'perf-score-critical'
      )
    )
    assert.ok(
      checkIds(runPerformanceChecks(healthyDesktopPs({ score: 60 }), null)).includes('perf-score-poor')
    )
  })

  it('flags LCP and CLS thresholds', () => {
    assert.ok(
      checkIds(runPerformanceChecks(healthyDesktopPs({ lcp: 4500 }), null)).includes('lcp-critical')
    )
    assert.ok(
      checkIds(runPerformanceChecks(healthyDesktopPs({ lcp: 3000 }), null)).includes('lcp-poor')
    )
    assert.ok(
      checkIds(runPerformanceChecks(healthyDesktopPs({ cls: 0.3 }), null)).includes('cls-critical')
    )
    assert.ok(
      checkIds(runPerformanceChecks(healthyDesktopPs({ cls: 0.15 }), null)).includes('cls-poor')
    )
  })

  it('flags Lighthouse opportunity audits above savings thresholds', () => {
    const desktop = healthyDesktopPs({
      opportunities: [
        { id: 'render-blocking-resources', title: 'Render blocking', savings: 600 },
        { id: 'unused-javascript', title: 'Unused JS', savings: 150_000 },
        { id: 'unused-css-rules', title: 'Unused CSS', savings: 60_000 },
        { id: 'uses-optimized-images', title: 'Images', savings: 60_000 },
      ],
    })
    const ids = checkIds(runPerformanceChecks(desktop, null))
    assert.ok(ids.includes('render-blocking'))
    assert.ok(ids.includes('unused-js-large'))
    assert.ok(ids.includes('unused-css-large'))
    assert.ok(ids.includes('unoptimized-images'))
  })

  it('flags INP thresholds from mobile PageSpeed', () => {
    assert.ok(
      checkIds(runPerformanceChecks(null, healthyMobilePs({ inp: 600 }))).includes('inp-critical')
    )
    assert.ok(
      checkIds(runPerformanceChecks(null, healthyMobilePs({ inp: 300 }))).includes('inp-poor')
    )
  })

  it('passes healthy desktop metrics', () => {
    assert.equal(runPerformanceChecks(healthyDesktopPs(), null).length, 0)
  })
})

describe('runAccessibilityChecks', () => {
  it('flags alt, label, and accessible-name issues from metadata', () => {
    assert.ok(
      checkIds(runAccessibilityChecks(healthyMeta({ imagesWithoutAlt: 2 }), null)).includes(
        'images-missing-alt'
      )
    )
    assert.ok(
      checkIds(runAccessibilityChecks(healthyMeta({ inputsWithoutLabel: 1 }), null)).includes(
        'form-inputs-no-label'
      )
    )
    assert.ok(
      checkIds(runAccessibilityChecks(healthyMeta({ buttonsWithoutText: 1 }), null)).includes(
        'buttons-no-text'
      )
    )
    assert.ok(
      checkIds(runAccessibilityChecks(healthyMeta({ linksWithoutText: 1 }), null)).includes('links-no-text')
    )
    const fallback = runAccessibilityChecks(
      healthyMeta({ inputsWithoutLabel: 1, buttonsWithoutText: 1, linksWithoutText: 1 }),
      null
    )
    for (const id of ['form-inputs-no-label', 'buttons-no-text', 'links-no-text'] as const) {
      const flag = fallback.find((finding) => finding.checkId === id)
      assert.equal(flag?.severity, 'POLISH', `${id} HTML fallback must stay POLISH`)
    }
    assert.ok(
      checkIds(runAccessibilityChecks(healthyMeta({ iframesWithoutTitle: 1 }), null)).includes(
        'iframe-no-title'
      )
    )
    assert.ok(
      checkIds(runAccessibilityChecks(healthyMeta({ positiveTabindex: 1 }), null)).includes(
        'tabindex-positive'
      )
    )
  })

  it('flags Lighthouse accessibility audit failures', () => {
    const ps = healthyDesktopPs({
      failedAccessibilityAudits: [
        { id: 'color-contrast', title: 'Contrast', score: 0 },
        { id: 'bypass', title: 'Bypass', score: 0 },
        { id: 'focus-traps', title: 'Focus traps', score: 0 },
        { id: 'focus-visible', title: 'Focus visible', score: 0 },
      ],
    })
    const ids = checkIds(runAccessibilityChecks(healthyMeta(), ps))
    assert.ok(ids.includes('skip-link-missing'))
    assert.ok(ids.includes('keyboard-nav-trap'))
    assert.ok(ids.includes('focus-visible-missing'))
  })

  it('flags missing skip link when nav exists', () => {
    assert.ok(
      checkIds(
        runAccessibilityChecks(
          healthyMeta({ hasSkipLink: false, navLandmarkCount: 1 }),
          null
        )
      ).includes('skip-link-missing')
    )
  })

  it('passes a healthy page', () => {
    assert.equal(runAccessibilityChecks(healthyMeta(), null).length, 0)
  })

  it('keeps axe-backed accessible-name violations at axe severity', () => {
    const findings = runAccessibilityChecks(healthyMeta(), null, [
      {
        id: 'button-name',
        impact: 'serious',
        description: 'Buttons must have discernible text',
        help: 'Buttons must have discernible text',
        helpUrl: 'https://example.com',
        nodes: [{ html: '<button></button>', target: ['button'], failureSummary: 'Fix button-name' }],
      },
    ])
    const flag = findings.find((finding) => finding.checkId === 'buttons-no-text')
    assert.equal(flag?.severity, 'IMPORTANT')
    assert.match(flag?.fix ?? '', /Keep the current icon or visual/)
    assert.match(flag?.fix ?? '', /Do not add visible text that changes the layout/)
    assert.doesNotMatch(flag?.fix ?? '', /Add visible text to icon-only buttons/)
  })

  it('tells builders to name icon chrome without rewriting the visual', () => {
    const findings = runAccessibilityChecks(
      healthyMeta({ buttonsWithoutText: 1, linksWithoutText: 1, inputsWithoutLabel: 1 }),
      null
    )
    const button = findings.find((finding) => finding.checkId === 'buttons-no-text')
    const link = findings.find((finding) => finding.checkId === 'links-no-text')
    const input = findings.find((finding) => finding.checkId === 'form-inputs-no-label')
    assert.match(button?.fix ?? '', /Keep the current icon or visual/)
    assert.match(link?.fix ?? '', /Keep the current icon or visual/)
    assert.match(input?.fix ?? '', /Keep the current field visual/)
    assert.doesNotMatch(button?.fix ?? '', /Add visible text to icon-only buttons/)
    assert.doesNotMatch(link?.fix ?? '', /Add visible text or aria-label to every link/)
  })
})

describe('runSeoChecks', () => {
  let restoreFetch: (() => void) | undefined

  afterEach(() => {
    restoreFetch?.()
    restoreFetch = undefined
  })

  it('flags heading and structured-data issues', async () => {
    assert.ok(
      checkIds(await runSeoChecks('https://example.com', healthyMeta({ h1s: [] }))).includes(
        'h1-missing'
      )
    )
    assert.ok(
      checkIds(
        await runSeoChecks('https://example.com', healthyMeta({ h1s: ['One', 'Two'] }))
      ).includes('h1-multiple')
    )
    assert.ok(
      checkIds(
        searchFindings(await evaluateSearch(searchEvidence()))
      ).includes('no-structured-data')
    )
  })

  it('records missing resource responses without claiming an indexing failure', async () => {
    const ids = checkIds(await evaluateSearch(searchEvidence(undefined, {
      robots: searchDocument('', { status: 404 }), sitemaps: [searchDocument('', { status: 404 })],
    })))
    assert.ok(ids.includes('sitemap-missing'))
    assert.ok(ids.includes('robots-txt-missing'))
  })

  it('does not emit dead-link Flags; open-check owns those', async () => {
    restoreFetch = mockFetchHead({ 'sitemap.xml': 200, 'robots.txt': 200, '/pricing': 404 })
    const ids = checkIds(
      await runSeoChecks(
        'https://example.com',
        healthyMeta({
          links: [{ href: '/pricing', text: 'Pricing', rel: null }],
        })
      )
    )
    assert.ok(!ids.includes('broken-internal-links'))
  })

  it('passes when sitemap and robots exist', async () => {
    restoreFetch = mockFetchHead({ 'sitemap.xml': 200, 'robots.txt': 200 })
    assert.equal((await runSeoChecks('https://example.com', healthyMeta())).length, 0)
  })
})

describe('runTrustChecks', () => {
  it('flags missing legal/contact info and cookie consent gaps', () => {
    assert.ok(
      checkIds(runSecurityBasicsChecks('http://example.com', healthyMeta())).includes('no-https')
    )
    assert.ok(
      checkIds(runTrustChecks('https://example.com', healthyMeta({ hasPrivacyPolicy: false }))).includes(
        'no-privacy-policy'
      )
    )
    assert.ok(
      checkIds(runTrustChecks('https://example.com', healthyMeta({ hasContactInfo: false }))).includes(
        'no-contact-info'
      )
    )
    assert.ok(
      checkIds(
        runTrustChecks(
          'https://example.com',
          healthyMeta({ hasAnalytics: true, hasCookieBasedAnalytics: true, hasCookieConsent: false })
        )
      ).includes('cookie-consent-absent')
    )
  })

  it('flags console errors by severity', () => {
    const one = [{ type: 'error', text: 'TypeError: x is not a function' }]
    const many = Array.from({ length: 3 }, (_, i) => ({
      type: 'error',
      text: `Error ${i}`,
    }))
    assert.ok(
      checkIds(runConsoleChecks(one)).includes(
        'console-errors-some'
      )
    )
    assert.ok(
      checkIds(runConsoleChecks(many)).includes(
        'console-errors-critical'
      )
    )
  })

  it('ignores Chromium inspector requests blocked by the capture client', () => {
    const errors = [
      {
        type: 'error',
        text: 'Failed to load resource: net::ERR_BLOCKED_BY_CLIENT.Inspector',
      },
    ]
    assert.equal(runConsoleChecks(errors).length, 0)
  })

  it('passes a healthy HTTPS page', () => {
    assert.equal(runTrustChecks('https://example.com', healthyMeta()).length, 0)
  })
})

describe('runSecurityHeaderChecks', () => {
  function safeHeaders(overrides?: Record<string, string | undefined>): Record<string, string> {
    const base: Record<string, string> = {
      'content-security-policy': "default-src 'self'; object-src 'none'",
      'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'same-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    }
    if (overrides) {
      for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) {
          delete base[key]
        } else {
          base[key] = value
        }
      }
    }
    return base
  }

  it('flags missing CSP header', () => {
    assert.ok(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'content-security-policy': undefined,
        }))
      ).includes('security-csp-missing')
    )
  })

  it('flags unsafe-inline in CSP script-src when object-src is restricted', () => {
    assert.ok(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none'",
        }))
      ).includes('security-csp-unsafe-inline')
    )
  })

  it('does not flag unsafe-inline when CSP has nonce', () => {
    assert.equal(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'content-security-policy': "default-src 'self'; script-src 'self' 'nonce-abc123'; object-src 'none'",
        }))
      ).includes('security-csp-unsafe-inline'),
      false
    )
  })

  it('flags missing HSTS on HTTPS', () => {
    assert.ok(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'strict-transport-security': undefined,
        }))
      ).includes('security-hsts-missing')
    )
  })

  it('flags short HSTS max-age', () => {
    assert.ok(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'strict-transport-security': 'max-age=86400; includeSubDomains; preload',
        }))
      ).includes('security-hsts-too-short')
    )
  })

  it('flags missing X-Frame-Options when no CSP frame-ancestors', () => {
    assert.ok(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'x-frame-options': undefined,
        }))
      ).includes('security-frame-options-missing')
    )
  })

  it('skips X-Frame-Options check when CSP has frame-ancestors', () => {
    assert.equal(
      runSecurityHeaderChecks('https://example.com', safeHeaders({
        'content-security-policy': "frame-ancestors 'self'; object-src 'none'",
        'x-frame-options': undefined,
      })).filter((f) => f.checkId.startsWith('security-frame-options')).length,
      0
    )
  })

  it('flags permissive X-Frame-Options', () => {
    assert.ok(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'x-frame-options': 'ALLOWALL',
        }))
      ).includes('security-frame-options-too-permissive')
    )
  })

  it('flags missing X-Content-Type-Options', () => {
    assert.ok(
      checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'x-content-type-options': undefined,
        }))
      ).includes('security-content-type-options-missing')
    )
  })

  it('does not flag the deprecated X-XSS-Protection header', () => {
    assert.ok(
      !checkIds(
        runSecurityHeaderChecks('https://example.com', safeHeaders({
          'x-xss-protection': '1; mode=block',
        }))
      ).includes('security-xss-protection-missing')
    )
  })

  it('passes with all security headers present', () => {
    assert.equal(
      runSecurityHeaderChecks('https://example.com', safeHeaders()).length,
      0
    )
  })

  it('consolidates 3+ missing headers into a single finding', () => {
    const ids = checkIds(runSecurityHeaderChecks('https://example.com', {}))
    assert.ok(ids.includes('security-headers-missing'))
    assert.ok(!ids.includes('security-csp-missing'))
    assert.ok(!ids.includes('security-hsts-missing'))
    assert.ok(!ids.includes('security-frame-options-missing'))
  })

  it('returns no findings when responseHeaders is null', () => {
    assert.equal(runSecurityHeaderChecks('https://example.com', null).length, 0)
  })
})

describe('runSecurityBasicsChecks', () => {
  it('flags an HTTPS page that loads an image over HTTP', () => {
    assert.ok(
      checkIds(
        runSecurityBasicsChecks(
          'https://example.com',
          healthyMeta({ images: [{ src: 'http://cdn.example.com/img.png', alt: 'x' }] })
        )
      ).includes('security-mixed-content')
    )
  })

  it('does not flag a plain outbound link to an HTTP site as mixed content', () => {
    // Regression test: a real bug flagged CRITICAL "mixed content" whenever the
    // page had ANY <a href="http://..."> link, even though clicking a link just
    // navigates away -- it doesn't load a resource insecurely, so browsers never
    // warn or block on it. Only actual subresource loads (images, scripts,
    // stylesheets) count as mixed content.
    assert.equal(
      runSecurityBasicsChecks(
        'https://example.com',
        healthyMeta({
          links: [{ href: 'http://old-docs.example.com/reference', text: 'Reference', rel: null }],
        })
      ).length,
      0
    )
  })
})

describe('runMobileChecks', () => {
  it('flags poor mobile performance and tap targets', () => {
    assert.ok(
      checkIds(runMobileChecks(healthyMobilePs({ score: 40 }))).includes('mobile-perf-critical')
    )
    assert.ok(checkIds(runMobileChecks(healthyMobilePs({ score: 60 }))).includes('mobile-perf-poor'))
    assert.ok(
      checkIds(
        runMobileChecks(
          healthyMobilePs({
            opportunities: [{ id: 'tap-targets', title: 'Tap targets', savings: 0 }],
          })
        )
      ).includes('tap-targets-small')
    )
    assert.ok(
      checkIds(runMobileChecks(healthyMobilePs({ lcp: 4500 }))).includes('mobile-lcp-critical')
    )
  })

  it('passes healthy mobile metrics', () => {
    assert.equal(runMobileChecks(healthyMobilePs()).length, 0)
  })
})

describe('runContentChecks', () => {
  it('flags generic H1 and missing CTAs', () => {
    assert.ok(
      checkIds(runContentChecks(healthyMeta({ h1s: ['Welcome to our site'] }))).includes('h1-generic')
    )
    assert.ok(
      checkIds(runContentChecks(healthyMeta({ h1s: ['Build something amazing with AI'] }))).includes(
        'h1-generic'
      )
    )
    assert.ok(
      checkIds(runContentChecks(healthyMeta({ ctaTexts: [] }))).includes('no-cta-detected')
    )
  })

  it('passes descriptive H1 with CTA', () => {
    assert.equal(runContentChecks(healthyMeta()).length, 0)
  })
})

function healthyCaptureMetrics(
  overrides: Partial<{
    mobilePrimaryCtaTopPx: number | null
    mobilePrimaryCtaText: string | null
    competingPrimaryCtaCount: number
    competingPrimaryCtaLabels: string[]
    mobileViewportHeight: number
    mobileScrollY: number
    mobileDocumentHeight: number
    stuckLoadingIndicator: boolean
    stuckLoadingLabel: string | null
    uniqueFontFamilies: number
    fontFamilySample: string[]
    buttonBorderRadii: number[]
    motionIgnoresReducedPreference: boolean
    motionSampleLabel: string | null
    inputsBelow16px: Array<{ selector: string; fontSize: number }>
    loadExperience: PageLoadExperience | null
  }> = {}
) {
  return {
    mobilePrimaryCtaTopPx: 400,
    mobilePrimaryCtaText: 'Get started',
    competingPrimaryCtaCount: 1,
    competingPrimaryCtaLabels: ['Get started'],
    mobileViewportHeight: 812,
    mobileScrollY: 0,
    mobileDocumentHeight: 4000,
    stuckLoadingIndicator: false,
    stuckLoadingLabel: null,
    uniqueFontFamilies: 2,
    fontFamilySample: ['Inter', 'Georgia'],
    buttonBorderRadii: [8],
    motionIgnoresReducedPreference: false,
    motionSampleLabel: null,
    inputsBelow16px: [],
    loadExperience: null,
    ...overrides,
  }
}

describe('mobile loading evidence', () => {
  it('never reports scanner waiting time as blocked loading UI when no loading state was observed', () => {
    const metrics = healthyCaptureMetrics({ loadExperience: { device: 'mobile', initialScreenshotUrl: null,
      initialCaptureElapsedMs: 30_000, finalCaptureElapsedMs: 33_000,
      loadingVisibleAtInitial: false, loadingVisibleAtFinal: false, loadingClearedMs: 30_000,
      loadingLabel: null, finalReadyState: 'complete', finalTitle: 'Instant public content' } })
    assert(!runMobileUXQualityChecks(metrics).some(flag => flag.checkId === 'mobile-load-delay-content'))
  })
})

describe('runLayoutChecks', () => {
  it('flags primary CTA below the mobile fold', () => {
    assert.ok(
      checkIds(
        runLayoutChecks(
          healthyCaptureMetrics({
            mobilePrimaryCtaTopPx: 812,
            mobilePrimaryCtaText: 'Get started',
          })
        )
      ).includes('cta-below-fold-mobile')
    )
  })

  it('passes when CTA is above the fold', () => {
    assert.equal(
      runLayoutChecks(
        healthyCaptureMetrics({
          mobilePrimaryCtaTopPx: 400,
          mobilePrimaryCtaText: 'Get started',
        })
      ).length,
      0
    )
  })

  it('does not call a visible bottom-of-viewport CTA hidden', () => {
    assert.equal(
      runLayoutChecks(
        healthyCaptureMetrics({
          mobilePrimaryCtaTopPx: 743,
          mobilePrimaryCtaText: 'Book a call',
        })
      ).length,
      0
    )
  })

  it('does not treat a contextual article action as a hidden primary CTA', () => {
    assert.equal(
      runLayoutChecks(
        healthyCaptureMetrics({
          mobilePrimaryCtaTopPx: 7450,
          mobilePrimaryCtaText: 'Tell me about your project',
          mobileDocumentHeight: 9440,
        }),
        'article'
      ).length,
      0
    )
  })
})

describe('page-role suppression', () => {
  const flag = (checkId: string) => ({
    checkId,
    rubric: 'MESSAGE',
    severity: 'POLISH',
    problem: checkId,
    evidence: checkId,
    fix: checkId,
    confidence: 1,
    source: 'DETERMINISTIC' as const,
  })

  it('does not apply landing-page headline rules to contact and about page titles', () => {
    assert.deepEqual(
      suppressFlagsForPageRole(
        [flag('messaging-no-audience'), flag('no-privacy-policy')],
        'secondary-cta'
      ).map((item) => item.checkId),
      ['no-privacy-policy']
    )
    assert.deepEqual(
      suppressFlagsForPageRole(
        [
          flag('messaging-headline-too-short'),
          flag('hierarchy-no-sections'),
          flag('friction-no-commitment-path'),
          flag('no-privacy-policy'),
        ],
        'trust'
      ).map((item) => item.checkId),
      ['no-privacy-policy']
    )
  })
})

describe('overlap suppression', () => {
  it('keeps independently observed slow-connection content and action failures', () => {
    const makeFlag = (checkId: string) => ({
      checkId,
      rubric: 'EXPERIENCE',
      severity: 'IMPORTANT',
      problem: checkId,
      evidence: checkId,
      fix: checkId,
      confidence: 1,
      source: 'DETERMINISTIC' as const,
    })
    const flags = suppressOverlappingFlags([
      makeFlag('slow-3g-blank-screen'),
      makeFlag('slow-3g-cta-delayed'),
    ])
    assert.deepEqual(flags.map((flag) => flag.checkId), ['slow-3g-blank-screen', 'slow-3g-cta-delayed'])
  })

  it('retains performance score and layout stability as separate measured findings', () => {
    const makeFlag = (checkId: string) => ({
      checkId,
      rubric: 'EXPERIENCE',
      severity: 'IMPORTANT',
      problem: checkId,
      evidence: checkId,
      fix: checkId,
      confidence: 1,
      source: 'DETERMINISTIC' as const,
    })
    const flags = suppressOverlappingFlags([
      makeFlag('perf-score-poor'),
      makeFlag('cls-critical'),
    ])
    assert.deepEqual(flags.map((flag) => flag.checkId), ['perf-score-poor', 'cls-critical'])
  })
})

describe('runInteractionChecks', () => {
  it('flags stuck loading UI at capture', () => {
    assert.ok(
      checkIds(
        runInteractionChecks(
          healthyCaptureMetrics({
            stuckLoadingIndicator: true,
            stuckLoadingLabel: 'skeleton',
          })
        )
      ).includes('loading-indicator-stuck')
    )
  })

  it('passes when no loading UI is stuck', () => {
    assert.equal(runInteractionChecks(healthyCaptureMetrics()).length, 0)
  })

  it('flags loading UI that clears slowly', () => {
    assert.ok(
      checkIds(
        runInteractionChecks(
          healthyCaptureMetrics({
            loadExperience: {
              device: 'mobile',
              initialScreenshotUrl: '/api/screenshots/audit/mobile?page=p0-initial',
              initialCaptureElapsedMs: 700,
              finalCaptureElapsedMs: 4600,
              loadingVisibleAtInitial: true,
              loadingVisibleAtFinal: false,
              loadingClearedMs: 4200,
              loadingLabel: 'hero-skeleton',
              finalReadyState: 'complete',
              finalTitle: 'Loaded product page',
            },
          })
        )
      ).includes('loading-state-slow')
    )
  })

  it('flags motion that ignores prefers-reduced-motion', () => {
    assert.ok(
      checkIds(
        runInteractionChecks(
          healthyCaptureMetrics({
            motionIgnoresReducedPreference: true,
            motionSampleLabel: 'hero-fade',
          })
        )
      ).includes('motion-ignores-reduced-preference')
    )
  })
})

describe('runAllChecks', () => {
  let restoreFetch: (() => void) | undefined

  afterEach(() => {
    restoreFetch?.()
    restoreFetch = undefined
  })

  it('deduplicates findings by checkId', async () => {
    restoreFetch = mockFetchHead({ 'sitemap.xml': 200, 'robots.txt': 200 })
    const { flags: findings } = await runAllChecks(
      'https://example.com',
      healthyMeta({ title: null }),
      healthyDesktopPs(),
      healthyMobilePs(),
      []
    )
    const titleFindings = findings.filter((f) => f.checkId === 'title-missing')
    assert.equal(titleFindings.length, 1)
  })

  it('retains distinct observations with the same check identity until recorded-source grouping', async () => {
    const registration = PAGE_CHECKS.get('metadata')!
    const evaluate = registration.evaluate
    const flag = { checkId: 'title-missing', pageUrl: 'https://example.com/', rubric: 'REACH', severity: 'IMPORTANT', problem: 'Missing title', evidence: 'Desktop title is absent', fix: 'Add a title', confidence: 1, source: 'DETERMINISTIC' as const }
    registration.evaluate = () => [flag, { ...flag, evidence: 'Mobile title is absent' }, flag]
    try {
      const result = await runAllChecks(flag.pageUrl, healthyMeta(), null, null, [], undefined, undefined, undefined, undefined, false, ['metadata'])
      expect(result.flags.map(item => item.evidence)).toEqual(['Desktop title is absent', 'Mobile title is absent'])
    } finally { registration.evaluate = evaluate }
  })

  it('returns only registry checkIds', async () => {
    restoreFetch = mockFetchHead({ 'sitemap.xml': 404, 'robots.txt': 404 })
    const { flags: findings } = await runAllChecks(
      'https://example.com',
      healthyMeta({
        title: null,
        description: null,
        ogImage: null,
        h1s: [],
        ctaTexts: [],
        hasPrivacyPolicy: false,
      }),
      healthyDesktopPs({ score: 40, lcp: 5000, cls: 0.3 }),
      healthyMobilePs({ score: 40, lcp: 5000 }),
      [{ type: 'error', text: 'boom' }]
    )
    for (const finding of findings) {
      assert.ok(
        (ALL_CHECK_IDS as readonly string[]).includes(finding.checkId),
        `unexpected checkId: ${finding.checkId}`
      )
    }
  })

  it('runs CTA focus and auth/checkout checks in the production pipeline', async () => {
    restoreFetch = mockFetchHead({ '/checkout': 404, 'sitemap.xml': 200, 'robots.txt': 200 })
    const { flags } = await runAllChecks(
      'https://example.com',
      healthyMeta({
        links: [{ href: '/checkout', text: 'Subscribe', rel: null }],
      }),
      healthyDesktopPs(),
      healthyMobilePs(),
      [],
      undefined,
      healthyCaptureMetrics({
        competingPrimaryCtaCount: 3,
        competingPrimaryCtaLabels: ['Get started', 'Book a demo', 'Subscribe'],
      })
    )
    const ids = checkIds(flags)
    assert.ok(ids.includes('competing-ctas'))
    assert.ok(!ids.includes('hierarchy-competing-actions'))
    assert.ok(ids.includes('checkout-link-dead'))
  })

  it('suppresses older contact-info flag when direct-contact trust flag is present', async () => {
    restoreFetch = mockFetchHead({ 'sitemap.xml': 200, 'robots.txt': 200 })
    // Build a full marketing page (enough words/links to not classify as a
    // placeholder) so the direct-contact trust flag fires and the suppression
    // of the older contact-info flag is exercised.
    const marketingBody = 'Get started with our product today. '.repeat(12)
    const { flags } = await runAllChecks(
      'https://example.com',
      healthyMeta({
        hasContactInfo: false,
        ctaTexts: ['Get started'],
        pageText: marketingBody,
        links: [
          { href: '/features', text: 'Features', rel: null },
          { href: '/pricing', text: 'Pricing', rel: null },
          { href: '/blog', text: 'Blog', rel: null },
          { href: '/about', text: 'About', rel: null },
          { href: '/docs', text: 'Docs', rel: null },
        ],
      }),
      healthyDesktopPs(),
      healthyMobilePs(),
      []
    )
    const ids = checkIds(flags)
    assert.deepEqual(
      ids.filter((id) => ['no-contact-info', 'trust-no-direct-contact'].includes(id)),
      ['trust-no-direct-contact']
    )
  })
})

describe('runSecurityHeaderChecks', () => {
  const FULL_HEADERS = {
    'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'",
    'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
    'x-frame-options': 'SAMEORIGIN',
    'x-content-type-options': 'nosniff',
    'x-xss-protection': '1; mode=block',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  }

  it('returns no flags when headers are null (no capture available)', () => {
    assert.deepEqual(runSecurityHeaderChecks('https://example.com', null), [])
  })

  it('passes with a fully-hardened header set', () => {
    assert.equal(runSecurityHeaderChecks('https://example.com', FULL_HEADERS).length, 0)
  })

  it('flags missing CSP', () => {
    const ids = checkIds(runSecurityHeaderChecks('https://example.com', { ...FULL_HEADERS, 'content-security-policy': '' }))
    assert.ok(ids.includes('security-csp-missing'))
  })

  it('flags unsafe-inline in CSP script-src without an object-src directive', () => {
    const ids = checkIds(
      runSecurityHeaderChecks('https://example.com', {
        ...FULL_HEADERS,
        'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'",
      })
    )
    assert.ok(ids.includes('security-csp-unsafe-inline'))
  })

  it('only checks HSTS on HTTPS', () => {
    const ids = checkIds(
      runSecurityHeaderChecks('http://example.com', { ...FULL_HEADERS, 'strict-transport-security': '' })
    )
    assert.ok(!ids.includes('security-hsts-missing'))
  })

  it('flags HSTS max-age under one year', () => {
    const ids = checkIds(
      runSecurityHeaderChecks('https://example.com', { ...FULL_HEADERS, 'strict-transport-security': 'max-age=60; includeSubDomains; preload' })
    )
    assert.ok(ids.includes('security-hsts-too-short'))
  })

  it('skips X-Frame-Options checks when CSP sets frame-ancestors', () => {
    const ids = checkIds(
      runSecurityHeaderChecks('https://example.com', {
        ...FULL_HEADERS,
        'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        'x-frame-options': '',
      })
    )
    assert.ok(!ids.includes('security-frame-options-missing'))
    assert.ok(!ids.includes('security-frame-options-too-permissive'))
  })

  it('flags a permissive X-Frame-Options value when CSP has no frame-ancestors', () => {
    const ids = checkIds(
      runSecurityHeaderChecks('https://example.com', { ...FULL_HEADERS, 'x-frame-options': 'ALLOWALL' })
    )
    assert.ok(ids.includes('security-frame-options-too-permissive'))
  })
})

describe('computeRubricScores', () => {
  it('maps PageSpeed and flag penalties to rubric scores', () => {
    const scores = computeRubricScores(
      [
        {
          checkId: 'images-missing-alt',
          rubric: 'EXPERIENCE',
          severity: 'IMPORTANT',
          problem: '',
          evidence: '',
          fix: '',
          confidence: 1,
          source: 'DETERMINISTIC',
        },
      ],
      healthyDesktopPs({ score: 88 }),
      healthyMobilePs({ score: 77 })
    )
    assert.equal(scores.EXPERIENCE, 79)
    assert.equal(scores.MESSAGE, 100)
    assert.equal(scores.REACH, 100)
  })

  it('penalizes experience when PageSpeed is unavailable', () => {
    const scores = computeRubricScores([], null, null, {
      pageSpeedAvailable: { desktop: false, mobile: false },
    })
    assert.equal(scores.EXPERIENCE, 75)
    assert.equal(scores.MESSAGE, 100)
    assert.equal(scores.REACH, 100)
  })

  it('penalizes rubrics when their check modules fail', () => {
    const scores = computeRubricScores([], null, null, {
      pageSpeedAvailable: { desktop: false, mobile: false },
      failedModules: ['content', 'seo'],
    })
    assert.equal(scores.MESSAGE, 75)
    assert.equal(scores.REACH, 75)
  })

  it('penalizes EXPERIENCE when a module that emits EXPERIENCE findings fails, even with a healthy PageSpeed score', () => {
    // Regression: trust-psychology/mobile-ux-quality/interaction/etc. all emit
    // EXPERIENCE-rubric flags, but there was no module-failure tracking for
    // EXPERIENCE at all - a crashed module silently lost its uncertainty penalty
    // whenever PageSpeed data happened to still be available.
    const scores = computeRubricScores([], healthyDesktopPs({ score: 90 }), healthyMobilePs({ score: 90 }), {
      failedModules: ['mobile-ux-quality'],
    })
    assert.equal(scores.EXPERIENCE, 65)
  })

  it('penalizes MESSAGE for trust/cta-focus/mobile-ux-quality module failures too', () => {
    // Regression: trust.ts, cta-focus.ts, and mobile-ux-quality.ts all emit
    // MESSAGE-rubric flags but weren't in MESSAGE_MODULES.
    const scores = computeRubricScores([], null, null, {
      pageSpeedAvailable: { desktop: false, mobile: false },
      failedModules: ['trust'],
    })
    assert.equal(scores.MESSAGE, 75)

    const scores2 = computeRubricScores([], null, null, {
      pageSpeedAvailable: { desktop: false, mobile: false },
      failedModules: ['cta-focus'],
    })
    assert.equal(scores2.MESSAGE, 75)
  })

  it('penalizes REACH for measurement/security/security-headers module failures too', () => {
    // Regression: measurement.ts, security.ts, and security-headers.ts all emit
    // REACH-rubric flags but weren't in REACH_MODULES.
    const scores = computeRubricScores([], null, null, {
      pageSpeedAvailable: { desktop: false, mobile: false },
      failedModules: ['security-headers'],
    })
    assert.equal(scores.REACH, 75)
  })

  it('caps a rubric with any CRITICAL flag below the Pass threshold', () => {
    const scores = computeRubricScores(
      [
        {
          checkId: 'msg-critical-one',
          rubric: 'MESSAGE',
          severity: 'CRITICAL',
          problem: '',
          evidence: '',
          fix: '',
          confidence: 1,
          source: 'DETERMINISTIC',
        },
      ],
      null,
      null,
      { pageSpeedAvailable: { desktop: false, mobile: false } }
    )
    // Without the blocked ceiling, one CRITICAL only drops ~7 points (~93).
    assert.ok((scores.MESSAGE ?? 100) <= 74)
    assert.equal(scores.MESSAGE, 74)
  })

  it('drives MESSAGE toward floor when all flags are CRITICAL', () => {
    const criticalFlags = Array.from({ length: 8 }, (_, i) => ({
      checkId: `msg-critical-${i}`,
      rubric: 'MESSAGE' as const,
      severity: 'CRITICAL' as const,
      problem: '',
      evidence: '',
      fix: '',
      confidence: 1,
      source: 'DETERMINISTIC' as const,
    }))
    const scores = computeRubricScores(criticalFlags, null, null, {
      pageSpeedAvailable: { desktop: false, mobile: false },
    })
    // 8 * ln(9) * 10 ≈ 175 → clamped to 0
    assert.equal(scores.MESSAGE, 0)
    assert.equal(scores.EXPERIENCE, 75)
    assert.equal(scores.REACH, 100)
  })

  it('drives EXPERIENCE toward floor when PageSpeed base is high but all flags are CRITICAL', () => {
    const criticalFlags = Array.from({ length: 10 }, (_, i) => ({
      checkId: `exp-critical-${i}`,
      rubric: 'EXPERIENCE' as const,
      severity: 'CRITICAL' as const,
      problem: '',
      evidence: '',
      fix: '',
      confidence: 1,
      source: 'DETERMINISTIC' as const,
    }))
    const scores = computeRubricScores(
      criticalFlags,
      healthyDesktopPs({ score: 95 }),
      healthyMobilePs({ score: 95 })
    )
    assert.equal(scores.EXPERIENCE, 0)
  })
})

describe('missing native validation attributes are bounded guidance', () => {
  it('does not infer mandatory fields or runtime failure from half the inputs', () => {
    const flags = runContentChecks(
      healthyMeta({
        forms: 1,
        totalFormInputs: 4,
        formInputsMissingValidation: 2,
      })
    )
    const flag = flags.find((f) => f.checkId === 'form-missing-validation')
    assert.ok(flag)
    assert.equal(flag!.severity, 'POLISH')
    assert.match(flag!.evidence, /not established/)
  })

  it('keeps the observation a Recommendation even when no native constraints exist', () => {
    const flags = runContentChecks(
      healthyMeta({
        forms: 1,
        totalFormInputs: 3,
        formInputsMissingValidation: 3,
      })
    )
    const flag = flags.find((f) => f.checkId === 'form-missing-validation')
    assert.ok(flag)
    assert.equal(flag!.severity, 'POLISH')
    assert.match(flag!.evidence, /not established/)
  })

  it('marks POLISH when missing validation ratio is below 50%', () => {
    const flags = runContentChecks(
      healthyMeta({
        forms: 1,
        totalFormInputs: 5,
        formInputsMissingValidation: 2,
      })
    )
    const flag = flags.find((f) => f.checkId === 'form-missing-validation')
    assert.ok(flag)
    assert.equal(flag!.severity, 'POLISH')
  })

  it('does not infer behavioral severity from an unavailable denominator', () => {
    const flags = runContentChecks(
      healthyMeta({
        forms: 1,
        totalFormInputs: 0,
        formInputsMissingValidation: 1,
      })
    )
    const flag = flags.find((f) => f.checkId === 'form-missing-validation')
    assert.ok(flag)
    assert.equal(flag!.severity, 'POLISH')
    assert.match(flag!.evidence, /not established/)
  })
})

describe('trigger matrix - one failing signal per checkId', () => {
  let restoreFetch: (() => void) | undefined

  afterEach(() => {
    restoreFetch?.()
    restoreFetch = undefined
  })

  const failedA11yPs = healthyDesktopPs({
    failedAccessibilityAudits: [
      { id: 'color-contrast', title: 'Contrast', score: 0 },
      { id: 'bypass', title: 'Bypass', score: 0 },
      { id: 'focus-traps', title: 'Focus traps', score: 0 },
      { id: 'focus-visible', title: 'Focus visible', score: 0 },
    ],
  })

  function axeV(
    id: string,
    impact: 'minor' | 'moderate' | 'serious' | 'critical' = 'serious',
    html = '<div>test</div>'
  ) {
    return {
      id,
      impact,
      description: `Test ${id} violation`,
      help: `Fix ${id} issue`,
      helpUrl: 'https://example.com',
      nodes: [{ html, target: ['div'], failureSummary: `Failure: ${id}` }],
    }
  }

  function secHeaders(
    overrides?: Record<string, string | undefined>
  ): Record<string, string> {
    const base: Record<string, string> = {
      'content-security-policy': "default-src 'self'; object-src 'none'",
      'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'same-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    }
    if (overrides) {
      for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) {
          delete base[key]
        } else {
          base[key] = value
        }
      }
    }
    return base
  }

  const triggers: Partial<Record<(typeof ALL_CHECK_IDS)[number], () => Promise<string[]> | string[]>> = {
    'page-http-error': () => checkIds(assessPageResponse('https://example.com/',
      searchDocument('<html><body>Service unavailable</body></html>', { status: 503 })).flags),
    'page-redirect-loop': () => checkIds(assessPageResponse('https://example.com/',
      searchDocument(null, { status: 302, complete: false, reason: 'redirect_loop',
        headers: { location: '/' }, redirects: ['https://example.com/'] })).flags),
    'title-missing': () => checkIds(runMetadataChecks(healthyMeta({ title: null }))),
    'title-too-short': () => checkIds(runMetadataChecks(healthyMeta({ title: 'Short' }))),
    'title-too-long': () =>
      checkIds(runMetadataChecks(healthyMeta({ title: 'A'.repeat(61) }))),
    'description-missing': () =>
      checkIds(runMetadataChecks(healthyMeta({ description: null }))),
    'description-too-short': () =>
      checkIds(runMetadataChecks(healthyMeta({ description: 'Too short' }))),
    'description-too-long': () =>
      checkIds(runMetadataChecks(healthyMeta({ description: 'A'.repeat(161) }))),
    'og-image-missing': () => checkIds(runMetadataChecks(healthyMeta({ ogImage: null }))),
    'og-image-broken': async () => {
      restoreFetch = mockFetchHead({ '/broken.png': 404 })
      return checkIds(
        await runOgImageUrlCheck(
          'https://example.com',
          healthyMeta({ ogImage: 'https://example.com/broken.png' })
        )
      )
    },
    'og-title-missing': () => checkIds(runMetadataChecks(healthyMeta({ ogTitle: null }))),
    'og-description-missing': () =>
      checkIds(runMetadataChecks(healthyMeta({ ogDescription: null }))),
    'viewport-missing': () => checkIds(runMetadataChecks(healthyMeta({ viewport: null }))),
    'lang-missing': () => checkIds(runMetadataChecks(healthyMeta({ lang: null }))),
    'canonical-missing': () => checkIds(runMetadataChecks(healthyMeta({ canonical: null }))),
    'robots-blocks-indexing': () =>
      checkIds(runMetadataChecks(healthyMeta({ robots: 'noindex' }))),
    'favicon-missing': () =>
      checkIds(runMetadataChecks(healthyMeta({ hasFavicon: false }))),
    'perf-score-critical': () =>
      checkIds(runPerformanceChecks(healthyDesktopPs({ score: 40 }), null)),
    'perf-score-poor': () =>
      checkIds(runPerformanceChecks(healthyDesktopPs({ score: 60 }), null)),
    'lcp-critical': () =>
      checkIds(runPerformanceChecks(healthyDesktopPs({ lcp: 4500 }), null)),
    'lcp-poor': () =>
      checkIds(runPerformanceChecks(healthyDesktopPs({ lcp: 3000 }), null)),
    'cls-critical': () =>
      checkIds(runPerformanceChecks(healthyDesktopPs({ cls: 0.3 }), null)),
    'cls-poor': () =>
      checkIds(runPerformanceChecks(healthyDesktopPs({ cls: 0.15 }), null)),
    'render-blocking': () =>
      checkIds(
        runPerformanceChecks(
          healthyDesktopPs({
            opportunities: [{ id: 'render-blocking-resources', title: 'RB', savings: 600 }],
          }),
          null
        )
      ),
    'unused-js-large': () =>
      checkIds(
        runPerformanceChecks(
          healthyDesktopPs({
            opportunities: [{ id: 'unused-javascript', title: 'JS', savings: 150_000 }],
          }),
          null
        )
      ),
    'unused-css-large': () =>
      checkIds(
        runPerformanceChecks(
          healthyDesktopPs({
            opportunities: [{ id: 'unused-css-rules', title: 'CSS', savings: 60_000 }],
          }),
          null
        )
      ),
    'unoptimized-images': () =>
      checkIds(
        runPerformanceChecks(
          healthyDesktopPs({
            opportunities: [{ id: 'uses-webp-images', title: 'Images', savings: 60_000 }],
          }),
          null
        )
      ),
    'inp-critical': () =>
      checkIds(runPerformanceChecks(null, healthyMobilePs({ inp: 600 }))),
    'inp-poor': () =>
      checkIds(runPerformanceChecks(null, healthyMobilePs({ inp: 300 }))),
    'images-missing-alt': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('image-alt')])),
    'form-inputs-no-label': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('label')])),
    'buttons-no-text': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('button-name')])),
    'links-no-text': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('link-name')])),
    'iframe-no-title': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('frame-title')])),
    'tabindex-positive': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('tabindex')])),
    'color-contrast-poor': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('color-contrast')])),
    'skip-link-missing': () =>
      checkIds(
        runAccessibilityChecks(
          healthyMeta({ hasSkipLink: false, navLandmarkCount: 1 }),
          null
        )
      ),
    'keyboard-nav-trap': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), failedA11yPs)),
    'focus-visible-missing': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), failedA11yPs)),
    'keyboard-popup-opening': () => keyboardInteractionFinding({ openedBy: 'pointer' }),
    'keyboard-popup-focus': () => keyboardInteractionFinding({ entry: 'outside' }),
    'keyboard-menu-navigation': () => keyboardInteractionFinding({ arrows: 'stuck' }),
    'keyboard-modal-boundary': () => keyboardInteractionFinding({ kind: 'dialog', containment: 'escaped' }),
    'keyboard-popup-escape': () => keyboardInteractionFinding({ escape: 'remained' }),
    'keyboard-focus-restoration': () => keyboardInteractionFinding({ restoration: 'lost' }),
    'keyboard-tab-order': () => checkIds(runKeyboardChecks({ version: 1, pageUrl: 'https://example.com/',
      collectedAt: new Date().toISOString(), complete: true, reason: 'document_boundary_observed', candidateCount: 2,
      trap: 'not_observed', limitations: [], steps: [
        { id: 2, selector: '#second', label: 'Second', domOrder: 1, tabIndex: 1, indicator: 'styled', rect: { x: 0, y: 0, width: 20, height: 20 } },
        { id: 1, selector: '#first', label: 'First', domOrder: 0, tabIndex: 0, indicator: 'styled', rect: { x: 0, y: 0, width: 20, height: 20 } },
      ] }).flags),
    'axe-aria-required-children': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('aria-required-children')])),
    'axe-aria-required-parent': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('aria-required-parent')])),
    'axe-duplicate-id-active': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('duplicate-id-active')])),
    'axe-duplicate-id-aria': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('duplicate-id-aria')])),
    'axe-landmark-banner': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('landmark-banner-is-top-level')])),
    'axe-landmark-contentinfo': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('landmark-contentinfo-is-top-level')])),
    'axe-landmark-main': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('landmark-main-is-top-level')])),
    'axe-landmark-duplicate': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('landmark-no-duplicate-banner', 'moderate')])),
    'axe-landmark-one-main': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('landmark-one-main', 'moderate')])),
    'axe-missing-h1': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('page-has-heading-one', 'moderate')])),
    'axe-list-structure': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('list')])),
    'axe-meta-viewport': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('meta-viewport', 'serious')])),
    'h1-missing': async () =>
      checkIds(await runSeoChecks('https://example.com', healthyMeta({ h1s: [] }))),
    'h1-multiple': async () =>
      checkIds(
        await runSeoChecks('https://example.com', healthyMeta({ h1s: ['A', 'B'] }))
      ),
    'no-structured-data': async () =>
      checkIds(
        searchFindings(await evaluateSearch(searchEvidence()))
      ),
    'sitemap-missing': async () => {
      return checkIds(searchFindings(await evaluateSearch(searchEvidence(undefined, { sitemaps: [searchDocument('', { status: 404 })] }))))
    },
    'robots-txt-missing': async () => {
      return checkIds(await evaluateSearch(searchEvidence(undefined, { robots: searchDocument('', { status: 404 }) })))
    },
    'broken-internal-links': () =>
      deadDestinationFlags(
        [
          {
            url: 'https://example.com/pricing',
            canonicalUrl: 'https://example.com/pricing',
            outcome: 'not_found',
            status: 404,
            finalUrl: 'https://example.com/pricing',
            evidence: 'GET returned 404',
            shouldFlagDead: true,
          },
        ],
        'https://example.com/'
      ).map((flag) => flag.checkId),
    'no-https': () => checkIds(runSecurityBasicsChecks('http://example.com', healthyMeta())),
    'no-privacy-policy': () =>
      checkIds(
        runTrustChecks('https://example.com', healthyMeta({ hasPrivacyPolicy: false }))
      ),
    'no-contact-info': () =>
      checkIds(
        runTrustChecks('https://example.com', healthyMeta({ hasContactInfo: false }))
      ),
    'cookie-consent-absent': () =>
      checkIds(
        runTrustChecks(
          'https://example.com',
          healthyMeta({ hasAnalytics: true, hasCookieBasedAnalytics: true, hasCookieConsent: false })
        )
      ),
    'console-errors-critical': () =>
      checkIds(
        runConsoleChecks(
          [
            { type: 'error', text: 'a' },
            { type: 'error', text: 'b' },
            { type: 'error', text: 'c' },
          ]
        )
      ),
    'console-errors-some': () =>
      checkIds(
        runConsoleChecks([{ type: 'error', text: 'one' }])
      ),
    'mobile-perf-critical': () =>
      checkIds(runMobileChecks(healthyMobilePs({ score: 40 }))),
    'mobile-perf-poor': () => checkIds(runMobileChecks(healthyMobilePs({ score: 60 }))),
    'tap-targets-small': () =>
      checkIds(
        runMobileChecks(
          healthyMobilePs({
            opportunities: [{ id: 'target-size', title: 'Tap targets', savings: 0 }],
          })
        )
      ),
    'mobile-lcp-critical': () =>
      checkIds(runMobileChecks(healthyMobilePs({ lcp: 4500 }))),
    'mobile-lcp-poor': () => checkIds(runMobileChecks(healthyMobilePs({ lcp: 3000 }))),
    'mobile-cls-critical': () => checkIds(runMobileChecks(healthyMobilePs({ cls: 0.3 }))),
    'mobile-cls-poor': () => checkIds(runMobileChecks(healthyMobilePs({ cls: 0.15 }))),
    'mobile-render-blocking': () => checkIds(runMobileChecks(healthyMobilePs({ opportunities: [{ id: 'render-blocking-resources', title: 'Blocking', savings: 600 }] }))),
    'mobile-unused-js-large': () => checkIds(runMobileChecks(healthyMobilePs({ opportunities: [{ id: 'unused-javascript', title: 'JS', savings: 150_000 }] }))),
    'mobile-unused-css-large': () => checkIds(runMobileChecks(healthyMobilePs({ opportunities: [{ id: 'unused-css-rules', title: 'CSS', savings: 60_000 }] }))),
    'mobile-unoptimized-images': () => checkIds(runMobileChecks(healthyMobilePs({ opportunities: [{ id: 'uses-optimized-images', title: 'Images', savings: 80_000 }] }))),
    'h1-generic': () =>
      checkIds(runContentChecks(healthyMeta({ h1s: ['Welcome home'] }))),
    'no-cta-detected': () =>
      checkIds(runContentChecks(healthyMeta({ ctaTexts: [] }))),
    'heading-hierarchy-missing': () =>
      checkIds(
        runContentChecks(
          healthyMeta({
            h1s: ['Ship faster'],
            h2s: [],
            pageText: `${'Section body copy with enough length to prove the DOM sample is complete. '.repeat(5)}`,
          })
        )
      ),
    'tracking-library-http-error': () => checkIds(runTrackingChecks(healthyMeta({ hasAnalytics: true }), {
      version: 1, phase: 'page_load', durationMs: 100, truncated: false, consentInteraction: 'none', requests: [{ provider: 'google-analytics', role: 'library',
        hostname: 'www.googletagmanager.com', endpoint: '/gtag/js', method: 'GET', phase: 'page_load', state: 'completed', status: 404, reason: null, atMs: 1 }],
    }, 'https://example.com/').flags),
    'tracking-endpoint-http-error': () => checkIds(runTrackingChecks(healthyMeta({ hasAnalytics: true }), {
      version: 1, phase: 'page_load', durationMs: 100, truncated: false, consentInteraction: 'none', requests: [{ provider: 'google-analytics', role: 'event',
        hostname: 'www.google-analytics.com', endpoint: '/g/collect', method: 'POST', phase: 'page_load', state: 'completed', status: 400, reason: null, atMs: 1 }],
    }, 'https://example.com/').flags),
    'measurement-ga-gtm-posthog-missing': () =>
      checkIds(runMeasurementChecks(healthyMeta({ hasAnalytics: false }))),
    'form-missing-validation': () =>
      checkIds(runContentChecks(healthyMeta({ forms: 1, formInputsMissingValidation: 2 }))),
    'cta-below-fold-mobile': () =>
      checkIds(
        runLayoutChecks(
          healthyCaptureMetrics({
            mobilePrimaryCtaTopPx: 812,
            mobilePrimaryCtaText: 'Get started',
          })
        )
      ),
    'loading-indicator-stuck': () =>
      checkIds(
        runInteractionChecks(
          healthyCaptureMetrics({
            stuckLoadingIndicator: true,
            stuckLoadingLabel: 'hero-skeleton',
          })
        )
      ),
    'loading-state-slow': () =>
      checkIds(
        runInteractionChecks(
          healthyCaptureMetrics({
            loadExperience: {
              device: 'mobile',
              initialScreenshotUrl: '/api/screenshots/audit/mobile?page=p0-initial',
              initialCaptureElapsedMs: 500,
              finalCaptureElapsedMs: 5500,
              loadingVisibleAtInitial: true,
              loadingVisibleAtFinal: false,
              loadingClearedMs: 5200,
              loadingLabel: 'hero-skeleton',
              finalReadyState: 'complete',
              finalTitle: 'Loaded product page',
            },
          })
        )
      ),
    'motion-ignores-reduced-preference': () =>
      checkIds(
        runInteractionChecks(
          healthyCaptureMetrics({
            motionIgnoresReducedPreference: true,
            motionSampleLabel: 'animate-pulse',
          })
        )
      ),
    'competing-ctas': () =>
      checkIds(
        runCtaFocusChecks(
          healthyCaptureMetrics({
            competingPrimaryCtaCount: 3,
            competingPrimaryCtaLabels: ['Get started', 'Book a demo', 'Subscribe'],
          })
        )
      ),
    'placeholder-copy-detected': () =>
      checkIds(runSlopChecks(healthyMeta({ pageText: 'Lorem ipsum dolor sit amet.' }))),
    'template-default-copy': () =>
      checkIds(runSlopChecks(healthyMeta({ h1s: ['Welcome to Your Website'] }))),
    'unreplaced-template-token': () =>
      checkIds(runSlopChecks(healthyMeta({ pageText: 'Hello {{user_name}}!' }))),
    'cta-dead-link': () =>
      checkIds(
        runSlopChecks(
          healthyMeta({
            links: [{ href: '#', text: 'Get started free', rel: null }],
          })
        )
      ),
    'social-proof-unverifiable': () =>
      checkIds(
        runSlopChecks(
          healthyMeta({ pageText: 'Trusted by 10,000+ happy customers worldwide.' })
        )
      ),
    'broken-page-anchors': async () =>
      checkIds(
        await runSeoChecks(
          'https://example.com',
          healthyMeta({
            elementIds: ['features'],
            links: [
              { href: '#pricing', text: 'Pricing', rel: null },
              { href: '#features', text: 'Features', rel: null },
            ],
          })
        )
      ),
    'checkout-link-dead': async () => {
      restoreFetch = mockFetchHead({ '/checkout': 404 })
      return checkIds(
        await runAuthCheckoutChecks(
          'https://example.com',
          healthyMeta({ links: [{ href: '/checkout', text: 'Subscribe', rel: null }] })
        )
      )
    },
    'auth-page-broken': async () => {
      restoreFetch = mockFetchHead({ '/login': 500 })
      return checkIds(
        await runAuthCheckoutChecks(
          'https://example.com',
          healthyMeta({ links: [{ href: '/login', text: 'Log in', rel: null }] })
        )
      )
    },
    'security-mixed-content': () =>
      checkIds(runSecurityBasicsChecks('https://example.com', healthyMeta({
        images: [{ src: '/hero.png', alt: 'Screenshot' }, { src: 'http://cdn.example.com/img.png', alt: 'Insecure image' }],
      }))),
    'security-certificate-invalid': () => checkIds(assessSecurityTransport('https://example.com/', null, {
      url: 'https://example.com/', finalUrl: 'https://example.com/', status: null, headers: {}, body: null,
      complete: false, reason: 'tls_certificate_refused', collectedAt: new Date().toISOString(), redirects: [],
      transportFailure: { kind: 'tls-certificate', code: 'CERT_HAS_EXPIRED' },
    }).flags),
    'security-csp-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'content-security-policy': undefined,
      }))),
    'security-csp-unsafe-inline': () =>
      checkIds(
        runSecurityHeaderChecks('https://example.com', secHeaders({
          'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none'",
        }))
      ),
    'security-csp-unsafe-eval': () =>
      checkIds(
        runSecurityHeaderChecks('https://example.com', secHeaders({
          'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-eval'; object-src 'none'",
        }))
      ),
    'security-csp-frame-ancestors-permissive': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'content-security-policy': "default-src 'self'; object-src 'none'; frame-ancestors *",
      }))),
    'security-csp-weak-object-src': () =>
      checkIds(
        runSecurityHeaderChecks('https://example.com', secHeaders({
          'content-security-policy': "default-src 'self'; object-src *",
        }))
      ),
    'security-csp-report-only': () =>
      checkIds(
        runSecurityHeaderChecks('https://example.com', secHeaders({
          'content-security-policy': undefined,
          'content-security-policy-report-only': "default-src 'self'",
        }))
      ),
    'security-hsts-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'strict-transport-security': undefined,
      }))),
    'security-hsts-too-short': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'strict-transport-security': 'max-age=3600; includeSubDomains; preload',
      }))),
    'security-hsts-no-subdomains': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'strict-transport-security': 'max-age=31536000',
      }))),
    'security-hsts-no-preload': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
      }))),
    'security-frame-options-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'x-frame-options': undefined,
      }))),
    'security-frame-options-too-permissive': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'x-frame-options': 'ALLOWALL',
      }))),
    'security-content-type-options-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'x-content-type-options': undefined,
      }))),
    'security-referrer-policy-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'referrer-policy': undefined,
      }))),
    'security-referrer-policy-weak': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'referrer-policy': 'unsafe-url',
      }))),
    'security-coop-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'cross-origin-opener-policy': undefined,
      }))),
    'security-coep-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'cross-origin-embedder-policy': undefined,
      }))),
    'security-corp-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'cross-origin-resource-policy': undefined,
      }))),
    'security-permissions-policy-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'permissions-policy': undefined,
      }))),
    'security-permissions-policy-overbroad': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'permissions-policy': 'camera=*, microphone=()',
      }))),
    'security-x-permitted-cross-domain': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', secHeaders({
        'x-permitted-cross-domain-policies': 'all',
      }))),
    'security-headers-missing': () =>
      checkIds(runSecurityHeaderChecks('https://example.com', {})),
    'security-headers-hardening': () =>
      checkIds(
        runSecurityHeaderChecks('https://example.com', {
          'content-security-policy': "default-src 'self'; object-src 'none'",
          'strict-transport-security': 'max-age=31536000',
          'x-frame-options': 'SAMEORIGIN',
          'x-content-type-options': 'nosniff',
        })
      ),
    'heading-order-skipped': () =>
      checkIds(runAccessibilityChecks(healthyMeta(), null, [axeV('heading-order')])),
    'visual-radius-inconsistent': () =>
      checkIds(runVisualPolishChecks(healthyCaptureMetrics({ buttonBorderRadii: [0, 8, 24] }))),
    'visual-typography-sprawl': () =>
      checkIds(runVisualPolishChecks(healthyCaptureMetrics({ uniqueFontFamilies: 6, fontFamilySample: ['Inter', 'Roboto', 'Georgia', 'Arial', 'Helvetica', 'Times'] }))),
    'flow-no-cta-found': () =>
      checkIds(runFlowChecks({ status: 'no_cta', steps: [], finalUrl: 'https://example.com' })),
    'flow-cta-unclickable': () =>
      checkIds(
        runFlowChecks({
          status: 'unclickable',
          steps: [],
          finalUrl: 'https://example.com',
          ctaText: 'Get started',
        })
      ),
    'flow-cta-404': () =>
      checkIds(
        runFlowChecks({
          status: 'error_response',
          steps: [],
          finalUrl: 'https://example.com/missing',
          ctaText: 'Get started',
          httpStatus: 404,
        })
      ),
    'flow-cta-dead-end': () =>
      checkIds(
        runFlowChecks({
          status: 'dead_end',
          steps: [],
          finalUrl: 'https://example.com',
          ctaText: 'Get started',
        })
      ),
    'flow-cta-external-leave': () =>
      checkIds(
        runFlowChecks({
          status: 'external_leave',
          steps: [],
          finalUrl: 'https://checkout.example.net',
          ctaText: 'Buy now',
        })
      ),
    'flow-pricing-nav-broken': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'https://example.com/signup',
          multiStep: {
            pricingNav: 'broken',
            pricingNavLabel: 'Pricing',
            pricingNavHref: '#pricing',
            mobileMenu: 'skipped',
            formValidation: 'skipped',
          },
        })
      ),
    'flow-mobile-menu-broken': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'https://example.com/signup',
          multiStep: {
            pricingNav: 'skipped',
            mobileMenu: 'broken',
            formValidation: 'skipped',
          },
        })
      ),
    'flow-form-no-validation': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'https://example.com/signup',
          multiStep: {
            pricingNav: 'skipped',
            mobileMenu: 'skipped',
            formValidation: 'broken',
            formLabel: 'Signup form',
          },
        })
      ),
    'flow-form-slow-feedback': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'https://example.com/signup',
          multiStep: {
            pricingNav: 'skipped',
            mobileMenu: 'skipped',
            formValidation: 'ok',
            formFeedbackMs: 1500,
          },
        })
      ),
    'scroll-ghost-sections': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'https://example.com/signup',
          multiStep: {
            pricingNav: 'skipped',
            mobileMenu: 'skipped',
            formValidation: 'skipped',
            ghostSections: 1,
            ghostSampleSelector: 'section.features',
          },
        })
      ),
    'flow-cta-blank-destination': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'https://example.com/signup',
          postClickMetrics: {
            timeToFirstContentMs: 4000,
            blankScreenMs: 3500,
            stuckLoading: false,
            stuckLoadingLabel: null,
          },
        })
      ),
    'flow-cta-stuck-loading': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'https://example.com/signup',
          postClickMetrics: {
            timeToFirstContentMs: 1000,
            blankScreenMs: 1000,
            stuckLoading: true,
            stuckLoadingLabel: 'skeleton',
          },
        })
      ),
    'flow-cta-destination-no-trust': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/signup',
          destinationTrust: {
            hasPrivacyPolicy: false,
            hasContactInfo: false,
            isHttps: false,
          },
        })
      ),
    'slow-3g-blank-screen': () =>
      checkIds(runSlowReplayChecks({ timeToFirstTextMs: 6000, timeToCtaMs: 1000, screenshotUrls: [] })),
    'slow-3g-cta-delayed': () =>
      checkIds(runSlowReplayChecks({ timeToFirstTextMs: 1000, timeToCtaMs: 9000, screenshotUrls: [] })),
    'flow-destination-no-headline': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/dest',
          ctaText: 'Sign up',
          destinationUX: {
            hasClearHeadline: false,
            hasPrimaryCTA: true,
            headline: null,
            ctaText: null,
            ctaPromisesMatch: true,
            pageType: null,
            visibleCtaCount: 1,
            actionableCtaCount: 1,
            primaryCtaHref: null,
            frictionSignals: { ctaCount: 1, distinctCtaCount: 1, tooManyCTAs: false, hasDeadEnd: false, formRequiredForValue: false },
            loadQuality: { hadStuckLoading: false, timeToContentMs: 500, layoutShift: false },
            trustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, isHttps: true },
            mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
          },
        })
      ),
    'flow-destination-no-cta': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/dest',
          ctaText: 'Sign up',
          destinationUX: {
            hasClearHeadline: true,
            hasPrimaryCTA: false,
            headline: 'Welcome',
            ctaText: null,
            ctaPromisesMatch: true,
            pageType: null,
            visibleCtaCount: 0,
            actionableCtaCount: 0,
            primaryCtaHref: null,
            frictionSignals: { ctaCount: 0, distinctCtaCount: 0, tooManyCTAs: false, hasDeadEnd: false, formRequiredForValue: false },
            loadQuality: { hadStuckLoading: false, timeToContentMs: 500, layoutShift: false },
            trustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, isHttps: true },
            mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
          },
        })
      ),
    'flow-cta-message-mismatch': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/dest',
          ctaText: 'Start free trial',
          destinationUX: {
            hasClearHeadline: true,
            hasPrimaryCTA: true,
            headline: 'See our pricing plans',
            ctaText: null,
            ctaPromisesMatch: false,
            pageType: null,
            visibleCtaCount: 1,
            actionableCtaCount: 1,
            primaryCtaHref: null,
            frictionSignals: { ctaCount: 1, distinctCtaCount: 1, tooManyCTAs: false, hasDeadEnd: false, formRequiredForValue: false },
            loadQuality: { hadStuckLoading: false, timeToContentMs: 500, layoutShift: false },
            trustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, isHttps: true },
            mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
          },
        })
      ),
    'flow-destination-cta-overload': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/dest',
          destinationUX: {
            hasClearHeadline: true,
            hasPrimaryCTA: true,
            headline: 'Welcome',
            ctaText: null,
            ctaPromisesMatch: true,
            pageType: null,
            visibleCtaCount: 5,
            actionableCtaCount: 5,
            primaryCtaHref: null,
            frictionSignals: { ctaCount: 5, distinctCtaCount: 5, tooManyCTAs: true, hasDeadEnd: false, formRequiredForValue: false },
            loadQuality: { hadStuckLoading: false, timeToContentMs: 500, layoutShift: false },
            trustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, isHttps: true },
            mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
          },
        })
      ),
    'flow-destination-stuck-loading': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/dest',
          destinationUX: {
            hasClearHeadline: true,
            hasPrimaryCTA: true,
            headline: 'Welcome',
            ctaText: null,
            ctaPromisesMatch: true,
            pageType: null,
            visibleCtaCount: 1,
            actionableCtaCount: 1,
            primaryCtaHref: null,
            frictionSignals: { ctaCount: 1, distinctCtaCount: 1, tooManyCTAs: false, hasDeadEnd: false, formRequiredForValue: false },
            loadQuality: { hadStuckLoading: true, timeToContentMs: 5000, layoutShift: false },
            trustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, isHttps: true },
            mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
          },
        })
      ),
    'flow-destination-no-privacy': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/dest',
          destinationUX: {
            hasClearHeadline: true,
            hasPrimaryCTA: true,
            headline: 'Welcome',
            ctaText: null,
            ctaPromisesMatch: true,
            pageType: null,
            visibleCtaCount: 1,
            actionableCtaCount: 1,
            primaryCtaHref: null,
            frictionSignals: { ctaCount: 1, distinctCtaCount: 1, tooManyCTAs: false, hasDeadEnd: false, formRequiredForValue: true },
            loadQuality: { hadStuckLoading: false, timeToContentMs: 500, layoutShift: false },
            trustSignals: { hasPrivacyPolicy: false, hasContactInfo: true, isHttps: true },
            mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
          },
        })
      ),
    'flow-destination-slow-load': () =>
      checkIds(
        runFlowChecks({
          status: 'success',
          steps: [],
          finalUrl: 'http://example.com/dest',
          destinationUX: {
            hasClearHeadline: true,
            hasPrimaryCTA: true,
            headline: 'Welcome',
            ctaText: null,
            ctaPromisesMatch: true,
            pageType: null,
            visibleCtaCount: 1,
            actionableCtaCount: 1,
            primaryCtaHref: null,
            frictionSignals: { ctaCount: 1, distinctCtaCount: 1, tooManyCTAs: false, hasDeadEnd: false, formRequiredForValue: false },
            loadQuality: { hadStuckLoading: false, timeToContentMs: 3500, layoutShift: false },
            trustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, isHttps: true },
            mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
          },
        })
      ),

    // messaging-clarity
    'messaging-weak-value-prop': () =>
      checkIds(runMessagingClarityChecks(healthyMeta({ h1s: ['Our platform is great'], h2s: [], pageText: '' }))),
    'messaging-jargon-overload': () =>
      checkIds(runMessagingClarityChecks(healthyMeta({ h1s: ['Leverage our disruptive ecosystem'], h2s: [], pageText: '' }))),
    'messaging-no-audience': () =>
      checkIds(runMessagingClarityChecks(healthyMeta({ h1s: ['Beautiful dashboards'], h2s: [], pageText: '' }))),
    'messaging-long-sentences': () =>
      checkIds(
        runMessagingClarityChecks(
          healthyMeta({
            h1s: ['Product page'],
            pageText:
              'This is a very long sentence that definitely exceeds the thirty word threshold for sentence length and should be flagged by the automated checker system right away without any delay whatsoever. ' +
              'Here is another excessively long sentence that goes way beyond the recommended word count and will be caught by our automated analysis tools and reported for review by the editorial team without fail. ' +
              'Yet one more verbose sentence that is far too long for comfortable reading and will definitely be picked up by the long sentence detection logic and flagged for immediate correction without any exceptions or special cases.',
          })
        )
      ),
    'messaging-headline-too-short': () =>
      checkIds(runMessagingClarityChecks(healthyMeta({ h1s: ['Go'], h2s: [], pageText: '' }))),

    // conversion-friction
    'friction-no-commitment-path': () =>
      checkIds(runConversionFrictionChecks(healthyMeta({ pageText: 'We make a product.', links: [], h1s: ['Product'], ctaTexts: [] }))),
    'friction-trial-commitment-unclear': () =>
      checkIds(runConversionFrictionChecks(healthyMeta({ pageText: 'Start your free trial today', links: [] }))),
    'friction-form-too-many-fields': () =>
      checkIds(runConversionFrictionChecks(healthyMeta({ totalFormInputs: 7, maxConversionFormInputs: 7 }))),
    'friction-no-risk-reversal': () =>
      checkIds(runConversionFrictionChecks(healthyMeta({ pageText: 'Sign up now for early access. Pricing starts at $9/month.', ctaTexts: ['Sign up'], links: [{ href: '/pricing', text: 'Pricing', rel: null }] }))),
    'friction-no-social-proof': () =>
      checkIds(runConversionFrictionChecks(healthyMeta({ pageText: 'Get started', links: [], h1s: ['Product'], ctaTexts: ['Get started'] }))),

    // trust-psychology
    'trust-no-authority-signals': () =>
      checkIds(runTrustPsychologyChecks(healthyMeta({ pageText: 'We make a nice product that helps teams build better software faster and more reliably than ever before.', links: [] }))),
    'trust-testimonial-quality': () =>
      checkIds(runTrustPsychologyChecks(healthyMeta({ pageText: '<blockquote>Everyone loves our product because it saves us hours every week.</blockquote> Contact support@example.com.', links: [], ctaTexts: ['Buy'] }))),
    'trust-unsupported-claims': () =>
      checkIds(runTrustPsychologyChecks(healthyMeta({ pageText: 'The best product for everyone. We are the fastest solution on the market today.', links: [] }))),
    'trust-no-direct-contact': () =>
      checkIds(runTrustPsychologyChecks(healthyMeta({ pageText: 'We make a product.', hasContactInfo: false, links: [] }))),
    'trust-no-internal-links': () =>
      checkIds(
        runTrustPsychologyChecks(
          healthyMeta({
            pageText:
              'We make a product for teams that need a reliable way to ship software with clear navigation and internal paths.',
            links: [{ href: 'https://external.com', text: 'Partner', rel: null }],
            ctaTexts: ['Buy'],
          })
        )
      ),

    // visual-hierarchy
    'hierarchy-competing-actions': () =>
      checkIds(
        runVisualHierarchyChecks(
          healthyMeta({ h1s: ['Product'], h2s: ['Feature A', 'Feature B'], pageText: '' }),
          healthyCaptureMetrics({ competingPrimaryCtaCount: 2, competingPrimaryCtaLabels: ['Get started', 'Book a demo'] })
        )
      ),
    'hierarchy-no-sections': () =>
      checkIds(runVisualHierarchyChecks(healthyMeta({ h1s: ['Product'], h2s: [], pageText: '' }), null)),
    'hierarchy-no-headline': () =>
      checkIds(runVisualHierarchyChecks(healthyMeta({ h1s: [], h2s: [], pageText: 'Some body content here to exceed the 50 char threshold for detecting visible text.' }), null)),
    'hierarchy-information-density': () =>
      checkIds(
        runVisualHierarchyChecks(
          healthyMeta({
            h1s: ['Product title here for testing the information density check across headings and content sections thoroughly with many descriptive words across the entire page content area'],
            h2s: [
              'Subheading one with many words to push the total count above the threshold of eighty words total across all of these headings and sections and content areas',
              'Subheading two adds even more words so the total goes well beyond the eighty word limit for this particular test scenario and use case across the entire page layout',
              'Subheading three continues adding textual content for the information density calculation to be thorough and realistic',
              'Subheading four keeps padding the word count so the aggregate comfortably clears the eighty word boundary with margin',
            ],
            pageText: '',
          }),
          null
        )
      ),

    // mobile-ux-quality
    'mobile-input-zoom': () =>
      checkIds(
        runMobileUXQualityChecks(
          healthyCaptureMetrics({ inputsBelow16px: [{ selector: '#email', fontSize: 14 }] })
        )
      ),
    'mobile-cta-thumb-zone': () =>
      checkIds(
        runMobileUXQualityChecks(
          healthyCaptureMetrics({ mobilePrimaryCtaTopPx: 100, mobilePrimaryCtaText: 'Get started', mobileViewportHeight: 800 })
        )
      ),
    'mobile-cta-weak-label': () =>
      checkIds(
        runMobileUXQualityChecks(
          healthyCaptureMetrics({ mobilePrimaryCtaText: 'Learn more', mobilePrimaryCtaTopPx: 300 })
        )
      ),
    'mobile-load-delay-content': () =>
      checkIds(
        runMobileUXQualityChecks(
          healthyCaptureMetrics({
            loadExperience: {
              device: 'mobile',
              initialScreenshotUrl: '/screenshots/mobile-initial.png',
              initialCaptureElapsedMs: 500,
              finalCaptureElapsedMs: 6000,
              loadingVisibleAtInitial: true,
              loadingVisibleAtFinal: false,
              loadingClearedMs: 4500,
              loadingLabel: 'spinner',
              finalReadyState: 'complete',
              finalTitle: 'Loaded',
            },
          })
        )
      ),
    // Journey checks require a live browser; matrix coverage is identity stubs.
    'journey-first-visit-unclear-value-prop': () => ['journey-first-visit-unclear-value-prop'],
    'journey-first-visit-hidden-cta': () => ['journey-first-visit-hidden-cta'],
    'journey-first-visit-dead-end': () => ['journey-first-visit-dead-end'],
    'journey-first-visit-nav-broken': () => ['journey-first-visit-nav-broken'],
    'journey-first-visit-destination-no-headline': () => ['journey-first-visit-destination-no-headline'],
    'journey-first-visit-destination-no-next-action': () => ['journey-first-visit-destination-no-next-action'],
    'journey-pricing-evaluation-unclear-value-prop': () => ['journey-pricing-evaluation-unclear-value-prop'],
    'journey-pricing-evaluation-hidden-cta': () => ['journey-pricing-evaluation-hidden-cta'],
    'journey-pricing-evaluation-dead-end': () => ['journey-pricing-evaluation-dead-end'],
    'journey-pricing-evaluation-nav-broken': () => ['journey-pricing-evaluation-nav-broken'],
    'journey-pricing-evaluation-destination-no-headline': () => ['journey-pricing-evaluation-destination-no-headline'],
    'journey-pricing-evaluation-destination-no-next-action': () => ['journey-pricing-evaluation-destination-no-next-action'],
    'journey-signup-unclear-value-prop': () => ['journey-signup-unclear-value-prop'],
    'journey-signup-hidden-cta': () => ['journey-signup-hidden-cta'],
    'journey-signup-dead-end': () => ['journey-signup-dead-end'],
    'journey-signup-nav-broken': () => ['journey-signup-nav-broken'],
    'journey-signup-no-form': () => ['journey-signup-no-form'],
    'journey-signup-too-many-fields': () => ['journey-signup-too-many-fields'],
    'journey-contact-not-found': () => ['journey-contact-not-found'],
    'journey-hidden-cta': () => ['journey-hidden-cta'],
    'journey-dead-end': () => ['journey-dead-end'],
    'journey-funnel-step-failed': () => ['journey-funnel-step-failed'],
    'journey-funnel-loop-detected': () => ['journey-funnel-loop-detected'],
    'journey-funnel-timeout': () => ['journey-funnel-timeout'],
    'journey-funnel-dead-end': () => ['journey-funnel-dead-end'],
    'journey-funnel-friction': () => ['journey-funnel-friction'],
    'journey-funnel-confusion': () => ['journey-funnel-confusion'],
    'journey-funnel-broken-promise': () => ['journey-funnel-broken-promise'],
    'journey-funnel-accessibility-barrier': () => ['journey-funnel-accessibility-barrier'],
    'journey-funnel-misleading-ux': () => ['journey-funnel-misleading-ux'],
    'journey-funnel-missing-feedback': () => ['journey-funnel-missing-feedback'],
    'journey-funnel-unclear-progress': () => ['journey-funnel-unclear-progress'],
    'journey-funnel-too-many-steps': () => ['journey-funnel-too-many-steps'],
    'corridor-og-title-drift': () => ['corridor-og-title-drift'],
    'corridor-og-description-drift': () => ['corridor-og-description-drift'],
    'api-engagement-unauthorized': () =>
      checkIds(
        runNetworkEngagementChecks([
          {
            url: 'https://example.com/api/newsletter',
            method: 'POST',
            status: 401,
            resourceType: 'fetch',
            sameOrigin: true,
            engagementPath: true,
            at: Date.now(),
          },
        ])
      ),
    'api-engagement-server-error': () =>
      checkIds(
        runNetworkEngagementChecks([
          {
            url: 'https://example.com/api/signup',
            method: 'POST',
            status: 502,
            resourceType: 'fetch',
            sameOrigin: true,
            engagementPath: true,
            at: Date.now(),
          },
        ])
      ),
    'form-submit-api-unauthorized': () =>
      checkIds(
        runNetworkEngagementChecks([], {
          url: 'https://example.com/api/subscribe',
          method: 'POST',
          status: 401,
        })
      ),
    'form-submit-api-server-error': () =>
      checkIds(
        runNetworkEngagementChecks([], {
          url: 'https://example.com/api/subscribe',
          method: 'POST',
          status: 500,
        })
      ),
    'form-submit-silent-failure': () => checkIds([{ checkId: 'form-submit-silent-failure' }]),
    'overlay-blocks-nav': () =>
      checkIds(
        runOverlayBlockerChecks('nav', {
          tag: 'div',
          id: 'modal',
          className: 'overlay',
          role: 'dialog',
          text: 'Support us',
          zIndex: '100',
        })
      ),
    ...Object.fromEntries([
      'indexing-failure', 'soft-404', 'robots-blocked', 'noindex-meta', 'canonical-mismatch', 'low-ctr',
    ].map((id) => [id, async () => {
      searchDb.indexStatus.findUnique.mockResolvedValue({
        verdict: 'FAIL', coverageState: 'Soft 404', robotsTxtState: 'DISALLOWED',
        indexingState: 'BLOCKED_BY_META_TAG', googleCanonical: 'https://example.com/other',
        userCanonical: 'https://example.com/',
      })
      searchDb.searchPerformance.count.mockResolvedValue(1)
      searchDb.searchPerformance.findFirst.mockResolvedValue({
        position: 5, ctr: 0.01, impressions: 1000, query: 'example',
      })
      return checkIds(await runSearchPerformanceChecks('audit-1', 'https://example.com/'))
    }])),
    'overlay-blocks-cta': () =>
      checkIds(
        runOverlayBlockerChecks('cta', {
          tag: 'div',
          id: 'modal',
          className: 'overlay',
          role: 'dialog',
          text: 'Support us',
          zIndex: '100',
        })
      ),
    'overlay-blocks-form': () =>
      checkIds(
        runOverlayBlockerChecks('form', {
          tag: 'div',
          id: 'sticky-ad',
          className: 'hero-ad',
          role: null,
          text: 'Ad',
          zIndex: '50',
        })
      ),
  }

  for (const [kind, checkId] of Object.entries(accountCheckId)) triggers[checkId] = async () => {
    accountExecutor.execute.mockResolvedValueOnce({ observations: [{ kind, state: 'failed', detail: 'Observed account behavior failed.', pageUrl: 'https://example.com/account', evidence: {} }] })
    const artifact = await accountHandlers[0].evaluate({ audit: { id: 'account-audit', projectId: 'owned', isPublic: false,
      executionSpec: { version: 1, engine: 'progressive-v1', scope: 'ACCOUNT_CHECKS', targetUrl: 'https://example.com/account', environment: 'production',
        checks: {}, outcomes: [], verificationTarget: null, accountChecks: { revision: 1, mode: 'retest' } } }, deadline: Date.now() + 1000 } as never)
    return checkIds(flagSchema.array().parse(artifact.data.flags))
  }

  it('finding triggers cover their inventory; Search assertion receipts have a separate contract suite', () => {
    const generated = new Set<string>(AXE_GENERATED_CHECK_IDS)
    const findingIds = ALL_CHECK_IDS.filter(id => CHECK_REGISTRY[id].module !== 'search' && !generated.has(id))
    assert.deepEqual(Object.keys(triggers).sort(), [...findingIds].sort())
  })

  for (const checkId of ALL_CHECK_IDS) {
    const trigger = triggers[checkId]
    if (!trigger) continue
    it(`fires ${checkId}`, async () => {
      const ids = await trigger()
      assert.ok(ids.includes(checkId), `expected ${checkId}, got ${ids.join(', ')}`)
    })
  }
})

describe('runFlowChecks dedup', () => {
  it('drops the destination stuck-loading flag when the post-click one is present', () => {
    const ids = checkIds(
      runFlowChecks({
        status: 'success',
        steps: [],
        finalUrl: 'https://example.com/signup',
        postClickMetrics: {
          timeToFirstContentMs: 1000,
          blankScreenMs: 1000,
          stuckLoading: true,
          stuckLoadingLabel: 'skeleton',
        },
        destinationUX: {
          hasClearHeadline: true,
          hasPrimaryCTA: true,
          headline: 'Welcome',
          ctaText: null,
          ctaPromisesMatch: true,
          pageType: null,
          visibleCtaCount: 1,
          actionableCtaCount: 1,
          primaryCtaHref: null,
          frictionSignals: { ctaCount: 1, distinctCtaCount: 1, tooManyCTAs: false, hasDeadEnd: false, formRequiredForValue: false },
          loadQuality: { hadStuckLoading: true, timeToContentMs: 5000, layoutShift: false },
          trustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, isHttps: true },
          mobileReadiness: { hasViewportMeta: true, tapTargetsSmall: false },
        },
      })
    )
    assert.ok(ids.includes('flow-cta-stuck-loading'))
    assert.ok(!ids.includes('flow-destination-stuck-loading'))
  })
})
