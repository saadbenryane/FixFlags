import type { PageSpeedResult } from '../pagespeed'
import { readCruxMetric, type CruxEvidence, type CruxMetric } from '../crux'
import { describeFieldInp, type FieldInpMeasurement } from '../crux-api'
import type { DeterministicFlag } from '../flag-types'
import { PERFORMANCE_RESOURCE_THRESHOLDS } from '../performance-thresholds'
import { RESOURCE_REPAIR_RULE, resourceAuditContext, resourceCheckPolicy } from '../pagespeed-opportunities'
import { scopePerformanceFlags } from '../performance-measurement'

function cruxSuffix(crux: CruxEvidence | null, metric: CruxMetric): string {
  const field = readCruxMetric(crux, metric)
  if (!field) return ''
  const { value, cohort } = field

  const display =
    metric === 'cls'
      ? value.toString()
      : `${(Math.round((value as number) / 100) / 10).toFixed(1)}s`

  return `. CrUX ${cohort.scope ?? 'unknown scope'} (p75, ${cohort.reportingWindowDays ?? 28} days): ${display}`
}

export function runPerformanceChecks(
  desktop: PageSpeedResult | null,
  mobile: PageSpeedResult | null,
  pageUrl?: string,
): DeterministicFlag[] {
  const findings: DeterministicFlag[] = []
  const ps = desktop

  if (!ps) {
    // Still evaluate INP from mobile when desktop PageSpeed is unavailable.
    if (mobile) findings.push(...runInpChecks(mobile))
    return findings
  }

  if (ps.score !== null && ps.score < 50) {
    findings.push({
      checkId: 'perf-score-critical',
      rubric: 'EXPERIENCE',
      severity: 'CRITICAL',
      problem: `Desktop performance score is critically low (${ps.score}/100)`,
      evidence: `Google PageSpeed score: ${ps.score}/100 on desktop`,
      fix: '1. Open the PageSpeed report and review the top opportunities\n2. Reduce unused JavaScript with code splitting and tree shaking\n3. Optimize images to WebP/AVIF and eliminate render-blocking resources',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  } else if (ps.score !== null && ps.score < 75) {
    findings.push({
      checkId: 'perf-score-poor',
      rubric: 'EXPERIENCE',
      severity: 'IMPORTANT',
      problem: `Desktop performance score is poor (${ps.score}/100)`,
      evidence: `Google PageSpeed score: ${ps.score}/100 on desktop`,
      fix: '1. Optimize images to modern formats (WebP/AVIF) and compress them\n2. Reduce JavaScript bundle size with code splitting\n3. Leverage browser caching and CDN edge caching',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  }

  findings.push(...runLabVitalsChecks(ps), ...runResourceChecks(ps, pageUrl))
  if (mobile) findings.push(...runInpChecks(mobile))
  return scopePerformanceFlags(ps, pageUrl, findings)
}

/** Both devices evaluate the same measured resource policy in their own scope. */
export function runResourceChecks(ps: PageSpeedResult, pageUrl?: string): DeterministicFlag[] {
  const findings: DeterministicFlag[] = []

  const renderBlocking = ps.opportunities.find((o) => o.id === 'render-blocking-resources')
  if (renderBlocking && renderBlocking.savings > PERFORMANCE_RESOURCE_THRESHOLDS.renderBlocking) {
    findings.push({
      checkId: 'render-blocking',
      rubric: 'EXPERIENCE',
      severity: 'IMPORTANT',
      problem: `Render-blocking resources delay page load (${Math.round(renderBlocking.savings / 1000 * 10) / 10}s savings)`,
      evidence: `Render-blocking resources identified: ${Math.round(renderBlocking.savings)}ms potential savings`,
      fix: '1. Add defer to non-critical script tags\n2. Move critical CSS inline for above-the-fold content\n3. Use <link rel="preload"> for fonts and hero images',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  }

  const unusedJs = ps.opportunities.find((o) => o.id === 'unused-javascript')
  if (unusedJs && unusedJs.savings > PERFORMANCE_RESOURCE_THRESHOLDS.unusedJavascript) {
    findings.push({
      checkId: 'unused-js-large',
      rubric: 'EXPERIENCE',
      severity: 'IMPORTANT',
      problem: `Large amount of unused JavaScript (${Math.round(unusedJs.savings / 1024)}KB savings)`,
      evidence: `Unused JS: ~${Math.round(unusedJs.savings / 1024)}KB could be removed`,
      fix: '1. Enable code splitting at the route level (dynamic imports)\n2. Add lazy loading for below-the-fold components\n3. Run tree shaking and remove unused npm packages',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  }

  const unusedCss = ps.opportunities.find((o) => o.id === 'unused-css-rules')
  if (unusedCss && unusedCss.savings > PERFORMANCE_RESOURCE_THRESHOLDS.unusedCss) {
    findings.push({
      checkId: 'unused-css-large',
      rubric: 'EXPERIENCE',
      severity: 'POLISH',
      problem: `Large amount of unused CSS (${Math.round(unusedCss.savings / 1024)}KB savings)`,
      evidence: `Unused CSS: ~${Math.round(unusedCss.savings / 1024)}KB could be removed`,
      fix: '1. Configure content paths for PurgeCSS or Tailwind content purging\n2. Run the purge step in your build process\n3. Verify no styles are missing after purging',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  }

  const unoptImages = ps.opportunities.filter(o => ['uses-optimized-images', 'uses-webp-images',
    'uses-responsive-images', 'efficient-animated-content'].includes(o.id))
    .sort((a, b) => b.savings - a.savings)[0]
  if (unoptImages && unoptImages.savings > PERFORMANCE_RESOURCE_THRESHOLDS.images) {
    findings.push({
      checkId: 'unoptimized-images',
      rubric: 'EXPERIENCE',
      severity: 'IMPORTANT',
      problem: `Images are not optimized (${Math.round(unoptImages.savings / 1024)}KB savings)`,
      evidence: `Image optimization could save ~${Math.round(unoptImages.savings / 1024)}KB`,
      fix: '1. Convert images to WebP or AVIF format\n2. Compress to reduce file size without visible quality loss\n3. Use Next.js <Image> component or a similar optimizer for automatic optimization',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  }

  const scoped = findings.map(flag => {
    const policy = resourceCheckPolicy(flag.checkId)
    if (!policy || !pageUrl) return flag
    const measured = ps.resourceAudits?.filter(audit => (policy.ids as readonly string[]).includes(audit.id) && audit.unit === policy.unit &&
      audit.score !== null && audit.score < 1 && audit.savings !== null && Math.round(audit.savings) > policy.threshold) ?? []
    return measured.length ? { ...flag, verificationRule: RESOURCE_REPAIR_RULE,
      evidenceTargets: measured.map(audit => ({ kind: 'page' as const, source: 'measured' as const, device: ps.strategy,
        label: audit.providerAuditId, context: resourceAuditContext(pageUrl, ps.strategy, audit, policy.threshold) })) } : flag
  })
  const result = ps.strategy === 'mobile' ? scoped.map(flag => ({ ...flag,
    checkId: 'mobile-' + flag.checkId, problem: 'Mobile ' + flag.problem, evidence: 'Mobile ' + flag.evidence,
  })) : scoped
  return scopePerformanceFlags(ps, pageUrl, result)
}

/** Lab LCP and CLS share thresholds while retaining device-specific finding identities. */
export function runLabVitalsChecks(ps: PageSpeedResult): DeterministicFlag[] {
  const findings: DeterministicFlag[] = []
  if (ps.lcp !== null) {
    const lcpSeconds = ps.lcp / 1000
    if (lcpSeconds > 4) {
      findings.push({
        checkId: 'lcp-critical',
        rubric: 'EXPERIENCE',
        severity: 'CRITICAL',
        problem: `LCP is critically slow (${lcpSeconds.toFixed(1)}s, target < 2.5s)`,
        evidence: `Largest Contentful Paint: ${lcpSeconds.toFixed(2)}s${cruxSuffix(ps.crux, 'lcp')}`,
        fix: '1. Identify the LCP element (hero image, heading, or large text block)\n2. Add preload for the LCP image or font\n3. Ensure the server responds within 600ms TTFB (use CDN, enable caching)',
        confidence: 1.0,
        source: 'DETERMINISTIC',
      })
    } else if (lcpSeconds > 2.5) {
      findings.push({
        checkId: 'lcp-poor',
        rubric: 'EXPERIENCE',
        severity: 'IMPORTANT',
        problem: `LCP needs improvement (${lcpSeconds.toFixed(1)}s, target < 2.5s)`,
        evidence: `Largest Contentful Paint: ${lcpSeconds.toFixed(2)}s${cruxSuffix(ps.crux, 'lcp')}`,
        fix: '1. Add fetchpriority="high" to the hero image\n2. Serve the image from a CDN with compression\n3. Convert to WebP or AVIF format for smaller file size',
        confidence: 1.0,
        source: 'DETERMINISTIC',
      })
    }
  }

  if (ps.cls !== null) {
    if (ps.cls > 0.25) {
      findings.push({
        checkId: 'cls-critical',
        rubric: 'EXPERIENCE',
        severity: 'CRITICAL',
        problem: `Layout shift is severe (CLS ${ps.cls}, target < 0.1)`,
        evidence: `Cumulative Layout Shift: ${ps.cls}${cruxSuffix(ps.crux, 'cls')}`,
        fix: '1. Set explicit width and height attributes on all images\n2. Set explicit dimensions on embeds, ads, and iframes\n3. Avoid inserting content above existing content after the page loads',
        confidence: 1.0,
        source: 'DETERMINISTIC',
      })
    } else if (ps.cls > 0.1) {
      findings.push({
        checkId: 'cls-poor',
        rubric: 'EXPERIENCE',
        severity: 'IMPORTANT',
        problem: `Layout shift needs improvement (CLS ${ps.cls}, target < 0.1)`,
        evidence: `Cumulative Layout Shift: ${ps.cls}${cruxSuffix(ps.crux, 'cls')}`,
        fix: '1. Add width and height attributes to all images\n2. Reserve space for ads and embeds with CSS aspect-ratio or min-height\n3. Use font-display: optional or swap for web fonts',
        confidence: 1.0,
        source: 'DETERMINISTIC',
      })
    }
  }

  return ps.strategy === 'mobile' ? findings.map(flag => ({ ...flag,
    checkId: 'mobile-' + flag.checkId, problem: 'Mobile ' + flag.problem,
    evidence: 'Mobile ' + flag.evidence,
  })) : findings
}

export function runInpChecks(mobile: PageSpeedResult | null, direct?: FieldInpMeasurement): DeterministicFlag[] {
  const findings: DeterministicFlag[] = []
  const field = readCruxMetric(mobile?.crux ?? null, 'inp'), inp = direct?.value ?? field?.value ?? mobile?.inp ?? null
  if (inp === null) return findings
  const scope = (direct?.scope ?? field?.cohort.scope) === 'origin' ? 'Origin-level mobile' : 'Mobile'
  const evidence = direct ? describeFieldInp(direct) : field
    ? `CrUX INP p75: ${inp}ms on mobile, ${field.cohort.scope ?? 'unknown scope'} scope${field.cohort.url ? ` (${field.cohort.url})` : ''}, trailing ${field.cohort.reportingWindowDays ?? 28} days. This is field data, not a measurement of the current audit interaction.`
    : `Recorded INP: ${inp}ms on mobile. Reporting scope and collection window are unavailable.`

  if (inp > 500) {
    findings.push({
      checkId: 'inp-critical',
      rubric: 'EXPERIENCE',
      severity: 'CRITICAL',
      problem: `${scope} Interaction to Next Paint is critically slow (${inp}ms, target <= 200ms)`,
      evidence,
      fix: '1. Defer non-critical JavaScript to reduce main-thread work\n2. Split long tasks (over 50ms) with setTimeout or scheduler.yield\n3. Optimize event handlers to avoid heavy DOM operations',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  } else if (inp > 200) {
    findings.push({
      checkId: 'inp-poor',
      rubric: 'EXPERIENCE',
      severity: 'IMPORTANT',
      problem: `${scope} Interaction to Next Paint needs improvement (${inp}ms, target <= 200ms)`,
      evidence,
      fix: '1. Open Chrome DevTools Performance panel and record an interaction\n2. Identify long tasks and JavaScript execution during the interaction\n3. Reduce or defer non-essential work to keep INP under 200ms',
      confidence: 1.0,
      source: 'DETERMINISTIC',
    })
  }

  return findings
}
