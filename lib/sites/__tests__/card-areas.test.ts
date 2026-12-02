import { describe, expect, it } from 'vitest'
import { cardAreaForCheck, ADDABLE_BOARD_CARDS, STARTER_BOARD_CARDS } from '@/lib/sites/card-areas'
import { buildCoverageFacts } from '@/lib/sites/coverage'
import { SITE_COVERAGE_MAX_AGE_MS, siteCoverageIsStale } from '../evidence-freshness'
import { encodeSiteId, parseSiteId } from '@/lib/sites/types'
import { siteCardHealth } from '@/lib/sites/site-health'
import { buildBoardCards } from '@/lib/sites/board-card'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'

function observedReceipt(module: string, assertions: string[]) {
  return { kind: 'site-module-check', version: 1, module, pageUrl: 'https://example.com/', passed: true, applicable: true,
    assertions: assertions.map(key => ({ key, name: key, expected: 'Fixture assertion is satisfied',
      observed: 'Fixture input establishes this assertion', passed: true })),
    execution: { auditId: 'current', taskId: 'task-' + module, checkVersion: 1,
      source: module === 'accessibility' ? 'axe' : module === 'security' ? 'http' : 'original-html',
      collectedAt: '2026-10-11T10:00:00.000Z' } }
}

describe('site card packaging', () => {
  it('attributes an unavailable mobile tap audit to Conversion while retaining measured performance', () => {
    const now = new Date('2026-10-14T12:00:00Z')
    const mobile = observedReceipt('mobile', ['score', 'tap-targets'])
    const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now,
      evidenceCoverage: { mobilePageSpeed: true, flowScan: true }, failedModules: ['mobile'], flags: [],
      verifierExecutions: [{ targetKey: 'module:mobile', status: 'COMPLETED', detail: { ...mobile, complete: false,
        assertions: mobile.assertions.map(assertion => assertion.key === 'tap-targets' ? { ...assertion, passed: false, complete: false } : { ...assertion, complete: true }) } }] })
    expect(facts.find(fact => fact.area === 'conversion')).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
    expect(facts.find(fact => fact.area === 'performance')).toMatchObject({ state: 'healthy' })
    expect(facts.find(fact => fact.area === 'performance')?.incompleteReason).toBeFalsy()
  })
  it('keeps measured tap evidence independent of a missing mobile performance assertion', () => {
    const now = new Date('2026-10-14T12:00:00Z')
    const mobile = observedReceipt('mobile', ['score', 'tap-targets'])
    const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now,
      evidenceCoverage: { mobilePageSpeed: true, flowScan: true }, failedModules: ['mobile'], flags: [],
      verifierExecutions: [{ targetKey: 'module:mobile', status: 'COMPLETED', detail: { ...mobile, complete: false,
        assertions: mobile.assertions.map(assertion => assertion.key === 'score' ? { ...assertion, passed: false, complete: false } : { ...assertion, complete: true }) } }] })
    expect(facts.find(fact => fact.area === 'performance')).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
    expect(facts.find(fact => fact.area === 'conversion')).toMatchObject({ state: 'healthy' })
    expect(facts.find(fact => fact.area === 'conversion')?.incompleteReason).toBeFalsy()
  })
  it('attributes an incomplete mobile font assertion to Accessibility rather than Performance', () => {
    const now = new Date('2026-10-14T12:00:00Z')
    const layout = observedReceipt('mobile-ux-quality', ['mobile-input-fonts'])
    const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now,
      evidenceCoverage: { mobilePageSpeed: true, flowScan: true }, failedModules: ['mobile-ux-quality'], flags: [],
      verifierExecutions: [
        { targetKey: 'module:accessibility', status: 'COMPLETED', detail: observedReceipt('accessibility', ['automated-accessibility']) },
        { targetKey: 'module:mobile-ux-quality', status: 'COMPLETED', detail: { ...layout, complete: false,
          assertions: layout.assertions.map(assertion => ({ ...assertion, name: SITE_ACTION_COPY.mobileInputs.name, passed: false, complete: false })) } },
      ] })
    const accessibility = facts.find(fact => fact.area === 'accessibility')
    expect(accessibility).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
    expect(accessibility?.incompleteReason).not.toContain(SITE_ACTION_COPY.mobileInputs.name)
    expect(facts.find(fact => fact.area === 'performance')).toMatchObject({ state: 'healthy' })
    expect(facts.find(fact => fact.area === 'performance')?.incompleteReason).toBeFalsy()
  })
  it('attributes current version input sizing limits to the Performance finding category', () => {
    const now = new Date('2026-10-14T12:00:00Z')
    const layout = observedReceipt('mobile-ux-quality', ['mobile-input-fonts'])
    const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now,
      evidenceCoverage: { mobilePageSpeed: true, flowScan: true }, failedModules: ['mobile-ux-quality'], flags: [],
      verifierExecutions: [
        { targetKey: 'module:accessibility', status: 'COMPLETED', detail: observedReceipt('accessibility', ['automated-accessibility']) },
        { targetKey: 'module:mobile-ux-quality', status: 'COMPLETED', detail: { ...layout, complete: false,
          execution: { ...layout.execution, checkVersion: 2, source: 'rendered-dom' },
          assertions: layout.assertions.map(assertion => ({ ...assertion, passed: false, complete: false })) } },
      ] })
    expect(facts.find(fact => fact.area === 'performance')).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
    expect(facts.find(fact => fact.area === 'accessibility')).toMatchObject({ state: 'healthy' })
    expect(facts.find(fact => fact.area === 'accessibility')?.incompleteReason).toBeFalsy()
  })
  it.each(['FAILED', 'COMPLETED'])('keeps every area of an unobserved shared mobile module unknown: %s', status => {
    const now = new Date('2026-10-14T12:00:00Z')
    const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now,
      evidenceCoverage: { mobilePageSpeed: true, flowScan: true }, failedModules: ['mobile'], flags: [],
      verifierExecutions: [{ targetKey: 'module:mobile', status, detail: {
        ...observedReceipt('mobile', []), complete: false, failed: true,
      } }] })
    for (const area of ['conversion', 'performance']) expect(facts.find(fact => fact.area === area)).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
  })
  it('keeps incomplete action evidence consistent across coverage, cards, and overall health', () => {
    const now = new Date('2026-10-12T12:00:00Z')
    const base = { auditStatus: 'COMPLETED', completedAt: now, now,
      evidenceCoverage: { metadata: true, desktopPageSpeed: true, flowScan: true }, flags: [],
      verifierExecutions: [
        { targetKey: 'module:security', status: 'COMPLETED', detail: observedReceipt('security', ['https', 'image-transport']) },
        { targetKey: 'module:measurement', status: 'COMPLETED', detail: observedReceipt('measurement', ['analytics-markup']) },
      ] }
    const action = observedReceipt('flow', ['primary-action-presence', 'primary-action-click'])
    const coverage = buildCoverageFacts({ ...base, verifierExecutions: [...base.verifierExecutions,
      { targetKey: 'module:flow', status: 'COMPLETED', detail: { ...action, complete: false } }] })
    expect(coverage.find(fact => fact.area === 'conversion')).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
    const health = siteCardHealth({ inFlight: false, finished: true, hasLastKnown: false, flags: [], coverage, now })
    expect(health.state).toBe('unknown')
    const cards = buildBoardCards({ siteId: 'site', inFlight: false, hasLastKnown: false, health,
      coverageByArea: new Map(coverage.map(fact => [fact.area, fact])), flags: [], outcomes: [], pageCount: 1, captureUrl: null, checkedAt: now.toISOString() })
    expect(cards.find(card => card.id === 'conversion')).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
    const recovered = buildCoverageFacts(base)
    expect(siteCardHealth({ inFlight: false, finished: true, hasLastKnown: false, flags: [], coverage: recovered, now }).state).toBe('healthy')
    const flagged = buildCoverageFacts({ ...base, failedModules: ['flow'],
      flags: [{ checkId: 'flow-cta-dead-end', rubric: 'MESSAGE', severity: 'IMPORTANT', impactTag: 'CONVERSION' }] })
    expect(flagged.find(fact => fact.area === 'conversion')).toMatchObject({ state: 'problem', openFlagCount: 1, incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
  })

  it('does not let complete Search summaries conceal another incomplete page module', () => {
    const now = new Date('2026-10-12T12:00:00Z')
    const coverage = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now, evidenceCoverage: { metadata: true }, flags: [],
      failedModules: ['og-image'], verifierExecutions: [{ targetKey: 'module:search', status: 'COMPLETED', detail: {
        kind: 'search-checks', version: 1, auditId: 'current', pageUrl: 'https://example.com/', collectedAt: now.toISOString(), complete: true, observations: [],
      } }] })
    expect(coverage.find(fact => fact.area === 'search')).toMatchObject({ state: 'unknown', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
  })

  it('does not certify a category from completion-only receipts', () => {
    const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: new Date(), now: new Date(), evidenceCoverage: {}, flags: [],
      verifierExecutions: ['security', 'trust', 'accessibility', 'measurement'].map(module => ({ targetKey: 'module:' + module, status: 'COMPLETED' })) })
    for (const area of ['security', 'accessibility', 'tracking']) expect(facts.find(fact => fact.area === area)?.state).toBe('unknown')
  })

  it('publishes a confirmed Flag and a scoped assertion while unrelated tasks are running', () => {
    const facts = buildCoverageFacts({ auditStatus: 'CHECKING', completedAt: null, now: new Date('2026-10-11T10:00:01Z'), evidenceCoverage: {},
      flags: [{ checkId: 'title-missing', rubric: 'REACH', severity: 'CRITICAL', impactTag: 'SEO' }],
      verifierExecutions: [{ targetKey: 'module:measurement', status: 'COMPLETED', detail: observedReceipt('measurement', ['analytics-markup']) }] })
    expect(facts.find(fact => fact.area === 'search')).toMatchObject({ state: 'problem', openFlagCount: 1 })
    expect(facts.find(fact => fact.area === 'tracking')).toMatchObject({ state: 'healthy', label: 'Analytics markup detected', checkedAt: '2026-10-11T10:00:00.000Z' })
  })
  it('retains unrelated dated coverage after a completed scoped run', () => {
    const completedAt = new Date('2026-10-09T12:00:00Z')
    const now = new Date('2026-10-10T12:00:00Z')
    const prior = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt, now,
      evidenceCoverage: { desktopPageSpeed: true }, flags: [] })
    const latest = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now,
      evidenceCoverage: { metadata: true }, flags: [], lastKnown: prior })
    expect(latest.find(fact => fact.area === 'performance')).toMatchObject({
      evidenced: true, state: 'unknown', checkedAt: completedAt.toISOString(),
    })
    expect(latest.find(fact => fact.area === 'search')).toMatchObject({ state: 'healthy', checkedAt: now.toISOString() })
  })
  it('uses an eight-day evidence window with an exact cutoff', () => {
    const checkedAt = new Date('2026-09-01T12:00:00Z')
    expect(siteCoverageIsStale(checkedAt, new Date(checkedAt.getTime() + SITE_COVERAGE_MAX_AGE_MS - 1))).toBe(false)
    expect(siteCoverageIsStale(checkedAt, new Date(checkedAt.getTime() + SITE_COVERAGE_MAX_AGE_MS))).toBe(true)
    expect(siteCoverageIsStale(null, checkedAt)).toBe(true)
  })

  it('expires an old completed check without hiding its evidence or open Flags', () => {
    const completedAt = new Date('2026-09-01T12:00:00Z')
    const now = new Date('2026-09-10T12:00:00Z')
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt,
      now,
      evidenceCoverage: { metadata: true, desktopPageSpeed: true, flowScan: true },
      flags: [],
    })
    const search = facts.find((fact) => fact.area === 'search')
    expect(search).toMatchObject({
      state: 'unknown',
      label: SITE_BOARD_COPY.checkOutOfDate,
      checkedAt: completedAt.toISOString(),
      evidenced: true,
      stale: true,
    })
    const health = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage: facts,
      now,
    })
    expect(health).toMatchObject({ state: 'unknown', statusLabel: SITE_BOARD_COPY.checkOutOfDate })
    const cards = buildBoardCards({
      siteId: 'site-1',
      inFlight: false,
      hasLastKnown: false,
      health,
      coverageByArea: new Map(facts.map((fact) => [fact.area, fact])),
      flags: [],
      outcomes: [],
      pageCount: 1,
      captureUrl: null,
      checkedAt: completedAt.toISOString(),
    })
    expect(cards.find((card) => card.id === 'site')?.status).toBe(SITE_BOARD_COPY.checkOutOfDate)
    expect(cards.find((card) => card.id === 'search')?.status).toBe(SITE_BOARD_COPY.checkOutOfDate)

    const withFlag = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt,
      now,
      evidenceCoverage: { metadata: true },
      flags: [{ checkId: 'title-missing', rubric: 'REACH', severity: 'IMPORTANT', impactTag: null, status: 'OPEN' }],
    })
    expect(withFlag.find((fact) => fact.area === 'search')?.state).toBe('problem')
  })

  it('maps security and performance checks to board areas', () => {
    expect(cardAreaForCheck({ checkId: 'no-https' })).toBe('security')
    expect(cardAreaForCheck({ checkId: 'lcp-critical' })).toBe('performance')
    expect(cardAreaForCheck({ checkId: 'title-missing' })).toBe('search')
    expect(cardAreaForCheck({ checkId: 'no-cta-detected' })).toBe('conversion')
    expect(cardAreaForCheck({ checkId: 'measurement-pixel-missing', rubric: 'REACH' })).toBe(
      'tracking'
    )
  })

  it('keeps starter board order', () => {
    expect(STARTER_BOARD_CARDS).toEqual([
      'site',
      'conversion',
      'security',
      'search',
      'performance',
      'tracking',
    ])
    expect(ADDABLE_BOARD_CARDS).toEqual(['accessibility'])
  })

  it('encodes provisional site ids without touching graph Site', () => {
    const id = encodeSiteId({ kind: 'provisional', provisionalSiteId: 'abc' })
    expect(id).toBe('p_abc')
    expect(parseSiteId(id)).toEqual({
      kind: 'provisional',
      siteId: 'p_abc',
      provisionalSiteId: 'abc',
    })
    expect(parseSiteId('proj_1')).toEqual({
      kind: 'project',
      siteId: 'proj_1',
      projectId: 'proj_1',
    })
  })

  it('does not call zero flags healthy while checking', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'CAPTURING',
      completedAt: null,
      now: new Date('2026-09-29T12:00:00Z'),
      evidenceCoverage: null,
      flags: [],
    })
    expect(facts.every((f) => f.state === 'unknown' && f.label === 'Waiting for evidence')).toBe(true)
  })

  it('keeps completed areas unknown when there was no evidence', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: { desktopScreenshot: true },
      flags: [],
    })
    expect(facts.every((f) => f.state === 'unknown')).toBe(true)
    expect(facts.every((f) => f.evidenced === false)).toBe(true)
  })

  it('does not call Conversion or Performance healthy without direct evidence', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-23T12:00:00Z'),
      now: new Date('2026-09-24T12:00:00Z'),
      evidenceCoverage: {
        metadata: true,
        flowScan: false,
        journeyWalk: false,
        desktopPageSpeed: false,
        mobilePageSpeed: false,
      },
      flags: [],
    })
    const conversion = facts.find((fact) => fact.area === 'conversion')
    const performance = facts.find((fact) => fact.area === 'performance')
    expect(conversion?.state).toBe('unknown')
    expect(conversion?.label).toBe('Not checked yet')
    expect(conversion?.label).not.toBe('Looking good')
    expect(performance?.state).toBe('unknown')
    expect(performance?.label).not.toBe('Looking good')
  })

  it('calls Conversion healthy only after a journey ran', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-23T12:00:00Z'),
      now: new Date('2026-09-24T12:00:00Z'),
      evidenceCoverage: { flowScan: true },
      flags: [],
    })
    const conversion = facts.find((fact) => fact.area === 'conversion')
    expect(conversion).toMatchObject({
      state: 'healthy',
      label: 'Public journey exercised',
      detail: 'Recorded steps cover this public journey, not every visitor action',
    })
    expect(conversion?.detail).not.toContain('Score')
  })

  it('marks performance evidenced from page speed coverage', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: { desktopPageSpeed: true },
      flags: [],
    })
    expect(facts.find((f) => f.area === 'performance')).toMatchObject({
      state: 'healthy',
      label: 'Desktop speed measured',
      detail: 'Desktop page speed evidence completed',
    })
    expect(facts.find((f) => f.area === 'security')?.state).toBe('unknown')
  })

  it('names the performance viewport that produced evidence', () => {
    const build = (evidenceCoverage: { desktopPageSpeed?: boolean; mobilePageSpeed?: boolean }) =>
      buildCoverageFacts({
        auditStatus: 'COMPLETED',
        completedAt: new Date('2026-09-08T12:00:00Z'),
        now: new Date('2026-09-09T12:00:00Z'),
        evidenceCoverage,
        flags: [],
      }).find((fact) => fact.area === 'performance')

    expect(build({ mobilePageSpeed: true })).toMatchObject({
      label: 'Mobile speed measured',
      detail: 'Mobile page speed evidence completed',
    })
    expect(build({ desktopPageSpeed: true, mobilePageSpeed: true })).toMatchObject({
      label: 'Desktop + mobile measured',
      detail: 'Page speed evidence completed on both viewports',
    })
  })

  it('turns metadata evidence into a concrete Search answer', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: { metadata: true },
      flags: [],
    })
    expect(facts.find((fact) => fact.area === 'search')).toMatchObject({
      state: 'healthy',
      label: 'Metadata checked',
      detail: 'Page metadata was available to inspect',
    })
  })

  it('uses capture and verifier receipts for optional Uptime and Accessibility coverage', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: { desktopScreenshot: true, metadata: true },
      verifierExecutions: [
        { targetKey: 'module:accessibility', status: 'COMPLETED', detail: observedReceipt('accessibility', ['automated-accessibility']) },
      ],
      flags: [],
    })
    expect(facts.find((f) => f.area === 'uptime')).toMatchObject({
      state: 'healthy',
      label: 'Page reached',
      detail: 'The page loaded and produced inspectable metadata',
      evidenced: true,
    })
    expect(facts.find((f) => f.area === 'accessibility')).toMatchObject({
      state: 'healthy',
      label: 'No automated issues found',
      detail: 'Automated rules checked the top-level page; manual accessibility was not evaluated',
      evidenced: true,
    })

    const notApplicable = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: { metadata: true },
      verifierExecutions: [
        { targetKey: 'module:accessibility', status: 'NOT_APPLICABLE' },
      ],
      flags: [],
    })
    expect(notApplicable.find((f) => f.area === 'accessibility')).toMatchObject({
      state: 'unknown',
      evidenced: false,
    })
  })

  it('evidences security and tracking from recorded assertions, never module completion alone', () => {
    const base = {
      auditStatus: 'COMPLETED' as const,
      completedAt: new Date('2026-10-11T12:00:00Z'),
      now: new Date('2026-10-12T12:00:00Z'),
      evidenceCoverage: {
        metadata: true,
        desktopPageSpeed: true,
        mobilePageSpeed: true,
        flowScan: true,
        desktopScreenshot: true,
      },
      flags: [],
    }
    const withoutModules = buildCoverageFacts(base)
    expect(withoutModules.find((fact) => fact.area === 'security')?.state).toBe('unknown')
    expect(withoutModules.find((fact) => fact.area === 'tracking')?.state).toBe('unknown')
    const hidden = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage: withoutModules,
      now: base.now,
      outcomes: [{ state: 'STALE', enabled: true }],
    })
    expect(hidden.statusLabel).toBe('Coverage incomplete')

    const withModules = buildCoverageFacts({
      ...base,
      verifierExecutions: [
        { targetKey: 'module:security', status: 'COMPLETED', detail: observedReceipt('security', ['https', 'image-transport']) },
        { targetKey: 'module:measurement', status: 'COMPLETED', detail: observedReceipt('measurement', ['analytics-markup']) },
      ],
    })
    expect(withModules.find((fact) => fact.area === 'security')).toMatchObject({
      state: 'healthy',
      evidenced: true,
      label: 'HTTPS observed',
      detail: 'HTTPS and captured image transport were checked; this is not a security certification',
    })
    expect(withModules.find((fact) => fact.area === 'tracking')).toMatchObject({
      state: 'healthy',
      evidenced: true,
      label: 'Analytics markup detected',
      detail: 'An analytics snippet appeared in captured HTML; event delivery was not verified',
    })
    const stale = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage: withModules,
      now: base.now,
      outcomes: [{ state: 'STALE', enabled: true }],
    })
    expect(stale.state).not.toBe('healthy')
    expect(stale.statusLabel).toBe('Stale')
    expect(stale.answer).toBe('A watched result is out of date.')

    const incomplete = buildCoverageFacts({
      ...base,
      verifierExecutions: [
        { targetKey: 'module:trust', status: 'NOT_APPLICABLE' },
        { targetKey: 'module:security', status: 'COMPLETED' },
        { targetKey: 'module:measurement', status: 'NOT_APPLICABLE' },
      ],
    })
    expect(incomplete.find((fact) => fact.area === 'security')?.state).toBe('unknown')
    expect(incomplete.find((fact) => fact.area === 'tracking')?.state).toBe('unknown')
  })

  it.each(['markup', 'another page', 'another run'])('excludes %s from current Tracking browser evidence', (kind) => {
    const pageUrl = 'https://example.com/'
    const now = new Date('2026-10-11T12:00:00Z')
    const markup = observedReceipt('measurement', ['analytics-markup'])
    const request = observedReceipt('measurement', ['tracking-initiation'])
    const detail = kind === 'markup' ? markup : {
      ...request,
      pageUrl: kind === 'another page' ? pageUrl + 'other' : pageUrl,
      assertions: request.assertions.map(assertion => ({ ...assertion, complete: true, disposition: 'observed' })),
      execution: { ...request.execution, auditId: kind === 'another run' ? 'earlier' : 'current', source: 'browser-network' },
    }
    const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now, flags: [],
      pageScope: { auditId: 'current', pages: [pageUrl], tracking: true, search: false, securityTransport: false },
      verifierExecutions: [{ targetKey: 'module:measurement', status: 'COMPLETED', detail }],
    })
    expect(facts.find(fact => fact.area === 'tracking')).toMatchObject({ state: 'unknown', evidenced: false,
      incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })
    expect(facts.find(fact => fact.area === 'tracking')?.label).not.toBe(SITE_ACTION_COPY.execution.tracking.requestsObserved)
  })

  it.each(['qualified response', 'unqualified response', 'suppressed attempt', 'library transfer'] as const)(
    'shows what the browser established for a %s without claiming provider recording', kind => {
      const copy = SITE_ACTION_COPY.execution.tracking
      const pageUrl = 'https://example.com/'
      const now = new Date('2026-10-11T12:00:00Z')
      const library = kind === 'library transfer'
      const receipt = observedReceipt('measurement', library ? ['tracking-library'] : ['tracking-initiation', 'tracking-http-response'])
      const assertions = receipt.assertions.map(assertion => {
        if (assertion.key === 'tracking-initiation') return { ...assertion, disposition: 'observed', complete: true }
        if (library) return { ...assertion, libraryResponseQualified: true, complete: true }
        if (kind === 'suppressed attempt') return { ...assertion, passed: false, complete: false,
          observed: '1 attempt was intentionally stopped by FixFlags before delivery.' }
        return { ...assertion, complete: true, ...(kind === 'qualified response' ? { eventResponseQualified: true } : {}) }
      })
      const facts = buildCoverageFacts({ auditStatus: 'COMPLETED', completedAt: now, now, flags: [],
        pageScope: { auditId: 'current', pages: [pageUrl], tracking: true, search: false, securityTransport: false },
        verifierExecutions: [{ targetKey: 'module:measurement', status: 'COMPLETED', detail: { ...receipt,
          execution: { ...receipt.execution, source: 'browser-network' }, assertions,
        } }],
      })
      const labels = {
        'qualified response': ['Tracking endpoint responded', 'The browser confirmed a response. It could not confirm what the analytics provider recorded.'],
        'unqualified response': [copy.requestsObserved, 'The browser saw a request start. Delivery and provider recording remain unverified.'],
        'suppressed attempt': [copy.requestsObserved, copy.deliveryLimit],
        'library transfer': [copy.libraryObserved, 'The library loaded during this check. Event delivery remains unverified.'],
      }
      expect(facts.find(fact => fact.area === 'tracking')).toMatchObject({ state: 'unknown', evidenced: false,
        label: labels[kind][0], detail: labels[kind][1],
      })
    })

  it('retains dated evidence without showing expired health while checking', () => {
    const prior = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-01T12:00:00Z'),
      now: new Date('2026-09-02T12:00:00Z'),
      evidenceCoverage: { desktopPageSpeed: true },
      flags: [],
    })
    const facts = buildCoverageFacts({
      auditStatus: 'CHECKING',
      completedAt: null,
      now: new Date('2026-09-29T12:00:00Z'),
      evidenceCoverage: null,
      flags: [],
      lastKnown: prior,
      retainLastKnownWhileChecking: true,
    })
    expect(facts.find((f) => f.area === 'performance')).toMatchObject({ state: 'unknown', stale: true, evidenced: true, checkedAt: '2026-09-01T12:00:00.000Z' })
  })

  it('marks problem when open critical flags exist after completion', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: null,
      flags: [
        {
          checkId: 'no-cta-detected',
          rubric: 'MESSAGE',
          severity: 'CRITICAL',
          impactTag: 'CONVERSION',
          status: 'OPEN',
        },
      ],
    })
    const conversion = facts.find((f) => f.area === 'conversion')
    expect(conversion?.state).toBe('problem')
    expect(conversion?.openFlagCount).toBe(1)
  })

  it('does not call a finished scan healthy when starter areas are unknown', () => {
    const coverage = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: { desktopScreenshot: true },
      flags: [],
    })
    const health = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage,
      now: new Date('2026-09-09T12:00:00Z'),
    })
    expect(health.state).toBe('unknown')
    expect(health.answer).not.toMatch(/looking good/i)
  })

  it('can be healthy only when required starter areas were evidenced', () => {
    const coverage = buildCoverageFacts({
      auditStatus: 'COMPLETED',
      completedAt: new Date('2026-09-08T12:00:00Z'),
      now: new Date('2026-09-09T12:00:00Z'),
      evidenceCoverage: { desktopScreenshot: true },
      flags: [],
    }).map((fact) => ({
      ...fact,
      state: 'healthy' as const,
      evidenced: true,
      label: 'Evidence checked',
      checkedAt: new Date('2026-09-08T12:00:00Z').toISOString(),
    }))
    const health = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage,
      now: new Date('2026-09-09T12:00:00Z'),
    })
    expect(health.state).toBe('healthy')
    expect(health.answer).toBe('0 Flags')

    const stale = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage,
      now: new Date('2026-09-09T12:00:00Z'),
      outcomes: [{ state: 'STALE', enabled: true }],
    })
    expect(stale.state).not.toBe('healthy')
    expect(stale.statusLabel).toBe('Stale')
    expect(stale.answer).not.toBe('0 Flags')

    const unverified = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage,
      now: new Date('2026-09-09T12:00:00Z'),
      outcomes: [{ state: 'COULD_NOT_VERIFY', enabled: true }],
    })
    expect(unverified.statusLabel).toBe('Couldn’t verify')

    const flagged = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage,
      now: new Date('2026-09-09T12:00:00Z'),
      outcomes: [{ state: 'FLAG', enabled: true }],
    })
    expect(flagged.state).not.toBe('healthy')
    expect(flagged.statusLabel).toBe(SITE_BOARD_COPY.flagStatus)

    const paused = siteCardHealth({
      inFlight: false,
      finished: true,
      hasLastKnown: false,
      flags: [],
      coverage,
      now: new Date('2026-09-09T12:00:00Z'),
      outcomes: [{ state: 'STALE', enabled: false }],
    })
    expect(paused.state).toBe('healthy')
    expect(paused.answer).toBe('0 Flags')
  })

  it('does not treat PARTIAL as a finished AuditStatus', () => {
    const facts = buildCoverageFacts({
      auditStatus: 'PARTIAL',
      completedAt: null,
      now: new Date('2026-09-29T12:00:00Z'),
      evidenceCoverage: null,
      flags: [],
    })
    expect(facts.every((f) => f.state === 'unknown' && f.label === 'Waiting for evidence')).toBe(true)
  })
})
