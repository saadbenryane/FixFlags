import { describe, expect, it } from 'vitest'
import { siteViewFixture } from './site-view-fixture'
import { sitePresentationSchema } from '../presentation-contract'
import {
  categoryPresentation,
  categoryReadsCurrentClear,
  customerAttention,
  flagPriority,
  freshnessLabel,
  monitoringPresentation,
  pageCoverageLabel,
  pagesCardPresentation,
  resultPresentation,
  runBanner,
  runPresentation,
  siteSortRank,
  verificationResult,
  type SitePresentation,
} from '../presentation'

describe('Site presentation', () => {
  it.each(['offline', 'unknown'] as const)('keeps %s uptime attention ahead of ordinary work at every recorded Flag count', observedState => {
    for (const count of [0, 1, 8]) {
      const site = siteViewFixture().presentation
      site.result = resultPresentation({ auditStatus: 'CHECKING', healthState: 'problem', flagCount: count,
        stale: false, hasCurrentEvidence: true, uptime: { state: 'FLAG', observedState, validUntil: null } })
      site.flags = { count, label: `${count} Flags`, fixFirstCount: 0 }
      const parsed = sitePresentationSchema.parse(site)
      expect(parsed.result.source).toBe('uptime')
      expect(customerAttention(parsed)).toEqual({ text: observedState === 'offline' ? 'Watched page unavailable' : 'Needs attention', tone: 'attention' })
      for (const state of ['checking', 'failed', 'flags'] as const) {
        const other = { ...site, result: { state, label: 'Another result' }, flags: { count: 20, label: '20 Flags', fixFirstCount: 2 } }
        expect(siteSortRank(parsed)).toBeLessThan(siteSortRank(other))
      }
    }
  })

  it('keeps result, monitoring, coverage, and freshness independent', () => {
    expect(resultPresentation({ auditStatus: 'COMPLETED', healthState: 'problem', flagCount: 4, stale: false, hasCurrentEvidence: true })).toEqual({ state: 'flags', label: 'Flags found' })
    expect(monitoringPresentation('off', null)).toEqual({ state: 'not_monitored', label: 'Not monitored' })
    expect(monitoringPresentation('watching', 'weekly', null, { firstCheckPending: true })).toEqual({ state: 'weekly', label: 'First scheduled check pending' })
    expect(monitoringPresentation('watching', 'weekly', null, { firstCheckPending: false })).toEqual({ state: 'weekly', label: 'Weekly' })
    expect(monitoringPresentation('delayed', 'weekly', null, { firstCheckPending: true, fullReviewDelayed: true })).toEqual({ state: 'delayed', label: 'Full review delayed' })
    expect(pageCoverageLabel(21, 24)).toBe('21 of 24 pages')
    expect(freshnessLabel('2026-10-08T10:00:00.000Z', new Date('2026-10-08T10:08:00.000Z'))).toBe('8 min ago')
  })

  it('never presents missing, stale, or failed evidence as clear', () => {
    expect(resultPresentation({ auditStatus: 'COMPLETED', healthState: 'unknown', flagCount: 0, stale: false, hasCurrentEvidence: false }).state).toBe('could_not_verify')
    expect(resultPresentation({ auditStatus: 'COMPLETED', healthState: 'healthy', flagCount: 0, stale: true, hasCurrentEvidence: false }).state).toBe('stale')
    expect(resultPresentation({ auditStatus: 'FAILED', healthState: 'healthy', flagCount: 0, stale: false, hasCurrentEvidence: true }).state).toBe('failed')
  })

  it('acknowledges partial results only when a completed check has current evidence', () => {
    const input = { auditStatus: 'COMPLETED', healthState: 'unknown', flagCount: 0, stale: false,
      hasCurrentEvidence: true, assessmentResult: 'COULD_NOT_VERIFY' } as const
    const partial = resultPresentation(input)
    expect(partial).toEqual({ state: 'could_not_verify', label: 'Partially checked' })
    expect(customerAttention({ result: partial, flags: { count: 0, label: '0 Flags', fixFirstCount: 0 } }))
      .toEqual({ tone: 'pending', text: 'Partially checked' })
    expect(resultPresentation({ ...input, hasCurrentEvidence: false }).label).toBe('Couldn’t verify')
    expect(resultPresentation({ ...input, auditStatus: null }).label).toBe('Couldn’t verify')
    expect(resultPresentation({ ...input, auditStatus: 'FAILED' }).label).toBe('Check incomplete')
    expect(resultPresentation({ ...input, flagCount: 1 }).label).toBe('Flags found')
  })

  it('keeps incomplete assessment evidence distinct from its stale observations', () => {
    const input = { auditStatus: 'COMPLETED', healthState: 'unknown' as const, flagCount: 0, stale: true, hasCurrentEvidence: true }
    expect(resultPresentation({ ...input, assessmentResult: 'COULD_NOT_VERIFY' }).state).toBe('could_not_verify')
    expect(resultPresentation({ ...input, assessmentResult: 'STALE' }).state).toBe('stale')
    expect(resultPresentation({ ...input, assessmentResult: 'FLAG' }).state).toBe('flags')
  })

  it('ranks work, Fix-first Flags, evidence gaps, other Flags, then clear Sites', () => {
    const base = {
      identity: { siteId: 'site-1', name: 'Example', host: 'example.com', preview: null },
      result: { state: 'clear' as const, label: 'Clear' },
      monitoring: { state: 'weekly' as const, label: 'Weekly' },
      coverage: { pagesReached: 1, pagesExpected: 1, label: '1 page', complete: true },
      freshness: { checkedAt: '2026-10-08T10:00:00.000Z', stale: false, label: 'Checked just now' },
      flags: { count: 0, label: '0 Flags', fixFirstCount: 0 },
      run: { state: 'idle' as const, label: 'Run details', auditId: 'audit-1', recoveryAction: null },
      categories: [],
    }
    expect(siteSortRank({ ...base, result: { state: 'failed', label: 'Analysis incomplete' } })).toBe(0)
    expect(siteSortRank({ ...base, flags: { count: 1, label: '1 Flag', fixFirstCount: 1 } })).toBe(1)
    expect(siteSortRank({ ...base, result: { state: 'stale', label: 'Out of date' } })).toBe(2)
    expect(siteSortRank({ ...base, result: { state: 'flags', label: 'Flags found' }, flags: { count: 1, label: '1 Flag', fixFirstCount: 0 } })).toBe(3)
    expect(siteSortRank(base)).toBe(4)
  })

  it('names every run and never turns incomplete evidence into a clear zero', () => {
    expect(runPresentation({ auditId: null, auditStatus: null, startedAt: null, failureCode: null }).state).toBe('idle')
    expect(runPresentation({ auditId: 'a', auditStatus: 'QUEUED', startedAt: null, failureCode: null })).toMatchObject({ state: 'queued', recoveryAction: 'view_details' })
    expect(runPresentation({ auditId: 'a', auditStatus: 'CHECKING', startedAt: new Date(), failureCode: null }).state).toBe('running')
    const saved = { auditId: 'a', auditStatus: 'COMPLETED', startedAt: new Date(), reportCompleteness: 'PARTIAL',
      evidenceCoverage: { metadata: true, aiAssessment: false } }
    for (const failureCode of ['AI_CONTRACT_INVALID', 'AI_PROVIDER_NOT_CONFIGURED', 'AI_BUDGET_UNAVAILABLE', 'AI_REVIEW_FAILED', 'AUDIT_TIMEOUT', 'AUDIT_PIPELINE_FAILED'])
      expect(runPresentation({ ...saved, failureCode, failureStage: 'judging' })).toMatchObject({ state: 'idle', recoveryAction: null })
    expect(runPresentation({ ...saved, failureCode: 'AUDIT_TIMEOUT', failureStage: 'checking' })).toMatchObject({ state: 'partial', recoveryAction: 'retry' })
    expect(runPresentation({ ...saved, failureCode: 'AI_PROVIDER_NOT_CONFIGURED', evidenceCoverage: {} })).toMatchObject({ state: 'partial', recoveryAction: 'retry' })
    expect(runPresentation({ auditId: 'a', auditStatus: 'COMPLETED', startedAt: new Date(), failureCode: null,
      reportCompleteness: 'PARTIAL' })).toMatchObject({ state: 'partial', recoveryAction: 'retry' })
    expect(runPresentation({ auditId: 'a', auditStatus: 'COMPLETED', startedAt: new Date(), failureCode: null,
      failedModules: ['flow'] })).toMatchObject({ state: 'partial', recoveryAction: 'retry' })
    expect(runPresentation({ auditId: 'a', auditStatus: 'COMPLETED', startedAt: new Date(), failureCode: null,
      reportCompleteness: 'PARTIAL', failedModules: ['flow', 'search', 'keyboard'],
      evidenceCoverage: { metadata: true, desktopScreenshot: true, mobilePageSpeed: true } })).toMatchObject({ state: 'idle', recoveryAction: null })
    expect(runPresentation({ auditId: 'a', auditStatus: 'COMPLETED', startedAt: new Date(), failureCode: null,
      reportCompleteness: 'PARTIAL', failedModules: ['browser'],
      evidenceCoverage: { metadata: true } })).toMatchObject({ state: 'partial', recoveryAction: 'retry' })
    expect(runPresentation({ auditId: 'a', auditStatus: 'FAILED', startedAt: null, failureCode: 'LOST' }).state).toBe('failed')
    expect(runPresentation({ auditId: 'a', auditStatus: 'FAILED', startedAt: new Date(), failureCode: 'LOST' }).state).toBe('interrupted')

    const states = ['healthy', 'unknown', 'problem', 'attention', 'checking'] as const
    for (const auditStatus of ['COMPLETED', 'FAILED', 'CHECKING', null] as const) {
      for (const stale of [false, true]) {
        for (const hasCurrentEvidence of [false, true]) {
          for (const flagCount of [0, 2]) {
            for (const healthState of states) {
              const result = resultPresentation({ auditStatus, healthState, flagCount, stale, hasCurrentEvidence })
              const clear = flagCount === 0
                && !stale
                && hasCurrentEvidence
                && healthState === 'healthy'
                && (auditStatus === null || auditStatus === 'COMPLETED')
              expect(result.state === 'clear').toBe(clear)
              if (result.state === 'clear') expect(result.label).not.toBe('0 Flags')
            }
          }
        }
      }
    }
  })

  it('shows a Flag count only for Flags or a current clear result', () => {
    const flags = { count: 0, label: '0 Flags', fixFirstCount: 0 }
    expect(customerAttention({ result: { state: 'clear', label: 'Clear' }, flags })).toEqual({ text: '0 Flags', tone: 'clear' })
    expect(customerAttention({ result: { state: 'stale', label: 'Out of date' }, flags }).text).toBe('Out of date')
    expect(customerAttention({ result: { state: 'failed', label: 'Analysis incomplete' }, flags }).text).toBe('Analysis incomplete')
    expect(customerAttention({ result: { state: 'checking', label: 'Analyzing' }, flags }).text).toBe('Analyzing')
    expect(customerAttention({ result: { state: 'could_not_verify', label: 'Couldn’t verify' }, flags }).tone).toBe('pending')
    expect(customerAttention({ result: { state: 'flags', label: 'Flags found' }, flags: { count: 3, label: '3 Flags', fixFirstCount: 1 } })).toEqual({ text: '3 Flags', tone: 'attention' })
    expect(customerAttention({ result: { state: 'flags', label: 'Offline' }, flags })).toEqual({ text: 'Offline', tone: 'attention' })
  })

  it('uses one banner for active, incomplete, and paused work', () => {
    const monitoring = { state: 'weekly' as const, label: 'Weekly' }
    const run = { state: 'idle' as const, label: 'Run details', auditId: 'audit-1', recoveryAction: null }
    expect(runBanner({ run: { ...run, state: 'running', recoveryAction: 'view_details' }, monitoring })?.headline).toBe('Checking')
    expect(runBanner({ run: { ...run, state: 'partial', recoveryAction: 'retry' }, monitoring })?.headline).toBe('Check incomplete')
    expect(runBanner({ run: { ...run, state: 'running' }, monitoring, disconnected: true })?.headline).toBe('Updates disconnected')
    expect(runBanner({ run, monitoring: { state: 'paused', label: 'Paused' } })?.headline).toBe('Updates paused')
    expect(runBanner({ run, monitoring })?.kind).toBe('details')
    expect(runBanner({ run: { ...run, auditId: null }, monitoring })).toBeNull()
  })

  it('keeps Pages from reading green when evidence is incomplete or stale', () => {
    const site = {
      identity: { siteId: 'site-1', name: 'Example', host: 'example.com', preview: null },
      result: { state: 'clear' as const, label: 'Clear' },
      monitoring: { state: 'weekly' as const, label: 'Weekly' },
      coverage: { pagesReached: 24, pagesExpected: 24, label: '24 pages', complete: true },
      freshness: { checkedAt: '2026-10-08T10:00:00.000Z', stale: false, label: 'Checked just now' },
      flags: { count: 0, label: '0 Flags', fixFirstCount: 0 },
      run: { state: 'idle' as const, label: 'Run details', auditId: 'audit-1', recoveryAction: null },
      categories: [],
    } satisfies SitePresentation
    expect(pagesCardPresentation(site, []).state).toBe('healthy')
    expect(siteSortRank({ ...site, result: { state: 'flags', label: 'Offline' } })).toBeLessThan(siteSortRank(site))
    expect(pagesCardPresentation({ ...site, freshness: { ...site.freshness, stale: true } }, []).state).not.toBe('healthy')
    expect(pagesCardPresentation({ ...site, coverage: { ...site.coverage, complete: false } }, []).state).not.toBe('healthy')
    expect(pagesCardPresentation({ ...site, run: { ...site.run, state: 'failed' } }, []).state).not.toBe('healthy')
    expect(pagesCardPresentation({ ...site, result: { state: 'flags', label: 'Offline' }, run: { ...site.run, state: 'interrupted' } }, []).state).toBe('unknown')
    expect(pagesCardPresentation({ ...site, run: { ...site.run, state: 'running' } }, []).state).not.toBe('healthy')
    expect(pagesCardPresentation({ ...site, result: { state: 'flags', label: 'Offline' }, run: { ...site.run, state: 'running' } }, []))
      .toEqual({ state: 'checking', status: 'Checking' })
    // Findings remain actionable while their next independent observation is unavailable.
    for (const current of [site, { ...site, coverage: { ...site.coverage, complete: false } },
      { ...site, freshness: { ...site.freshness, stale: true } },
      { ...site, result: { state: 'checking' as const, label: 'Analyzing' } }]) {
      expect(pagesCardPresentation(current, [{ severity: 'IMPORTANT' }])).toEqual({ state: 'problem', status: 'Needs a fix' })
      expect(pagesCardPresentation(current, [{ severity: 'MINOR' }])).toEqual({ state: 'attention', status: 'Needs a fix' })
    }
    expect(pagesCardPresentation({ ...site, result: { state: 'flags', label: 'Flags found' },
      flags: { count: 1, label: '1 Flag', fixFirstCount: 0 } }, [])).toEqual({ state: 'healthy', status: '0 Flags' })
    const staleCategory = categoryPresentation({
      id: 'security', name: 'Security', state: 'unknown', answer: 'Out of date', status: 'Out of date',
      flagCount: 0, fixFirstCount: 0, checkedAt: null, coverageLimitation: 'Check out of date', siteId: 'site-1',
    })
    expect(categoryReadsCurrentClear(staleCategory, true)).toBe(false)
    expect(staleCategory.rank).toBe(2)
    const fixFirst = categoryPresentation({
      id: 'conversion', name: 'Conversion', state: 'problem', answer: '1 Flag', status: 'Needs a fix',
      flagCount: 1, fixFirstCount: 1, checkedAt: null, siteId: 'site-1',
    })
    expect(fixFirst.rank).toBe(0)
    expect(categoryReadsCurrentClear(fixFirst, false)).toBe(false)
  })

  it('distinguishes verification results without treating a copied prompt as recovery', () => {
    expect(verificationResult({ outcome: null, comparable: null, reason: null })).toBe('unverified')
    expect(verificationResult({ outcome: null, comparable: null, reason: null, verificationAuditId: 'failed-audit', verifying: false })).toBe('could_not_verify')
    expect(verificationResult({ outcome: null, comparable: null, reason: null, verificationAuditId: 'active-audit', verifying: true })).toBe('verifying')
    expect(verificationResult({ outcome: 'IMPROVED', comparable: true, reason: null })).toBe('verified')
    expect(verificationResult({ outcome: 'UNCHANGED', comparable: true, reason: null })).toBe('still_open')
    expect(verificationResult({ outcome: 'REGRESSED', comparable: true, reason: null })).toBe('regressed')
    expect(verificationResult({ outcome: 'INCONCLUSIVE', comparable: false, reason: 'The update Review did not capture comparable evidence.' })).toBe('missing_evidence')
    expect(verificationResult({ outcome: 'INCONCLUSIVE', comparable: false, reason: 'The update Review did not complete the affected page.' })).toBe('incomparable_scope')
    expect(verificationResult({ outcome: 'INCONCLUSIVE', comparable: true, reason: 'The check finished without a decision.' })).toBe('could_not_verify')
  })

  it.each(['IMPROVED', 'UNCHANGED', 'REGRESSED'])('requires comparable evidence before claiming a conclusive %s result', outcome => {
    expect(verificationResult({ outcome, comparable: null, reason: null })).toBe('could_not_verify')
    expect(verificationResult({ outcome, comparable: false, reason: 'Different execution scope' })).toBe('incomparable_scope')
    expect(verificationResult({ outcome, comparable: false, reason: 'No positive execution was recorded' })).toBe('missing_evidence')
  })

  it('uses impact, confidence, scope, and Outcome relevance for customer priority', () => {
    expect(flagPriority({ severity: 'CRITICAL', confidence: 0.9, affectedPageCount: 1 }).band).toBe('fix_first')
    expect(flagPriority({ severity: 'IMPORTANT', confidence: 0.9, affectedPageCount: 3, outcomeId: 'checkout' }).band).toBe('fix_first')
    expect(flagPriority({ severity: 'IMPORTANT', confidence: 0.2, affectedPageCount: 1 }).band).toBe('other')
  })
})
