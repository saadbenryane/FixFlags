import { describe, expect, it } from 'vitest'
import { projectPageResults } from '../page-results'
import { readWorkspaceLocation, siteWorkspaceHref } from '../workspace-location'
import { projectSiteBoard } from '../board-view'
import { siteFlagFixture, siteViewFixture } from './site-view-fixture'
import { BOARD_PREVIEW_COPY as B } from '@/lib/marketing/copy/board-preview'
import { UPTIME_COPY as U } from '@/lib/marketing/copy/uptime'

const root = 'https://example.com/'
const pricing = 'https://example.com/pricing'
describe('workspace projections', () => {
  it('names a category once and keeps explicit page and visitor-action scope', () => {
    const view = siteViewFixture()
    const entry = { checkedAt: '2026-11-03T00:00:00Z', evidenceAt: '2026-11-03T00:00:00Z', flagCount: 0,
      executionState: 'COMPLETED' as const, trigger: 'MANUAL' as const, result: 'CLEAR' as const }
    view.monitoringHistory = [
      { ...entry, id: 'category', scope: 'CATEGORY', targetLabel: 'Performance' },
      { ...entry, id: 'diagnostic', scope: 'DIAGNOSTIC', targetLabel: '/pricing' },
      { ...entry, id: 'outcome', scope: 'OUTCOMES', targetLabel: 'Reach checkout' },
    ]
    const events = projectSiteBoard(view, view.site.siteId, true, false, null).timelineEvents
    expect(events.find(item => item.id === 'category')?.detail).toBe(`${B.history.manual}, Performance`)
    expect(events.find(item => item.id === 'diagnostic')?.detail).toBe(`${B.history.manual}, ${B.history.diagnostic}, /pricing`)
    expect(events.find(item => item.id === 'outcome')?.detail).toBe(`${B.history.manual}, ${B.history.outcomes}, Reach checkout`)
  })
  it('keeps a recovered repair in the Timeline alongside other findings from that run', () => {
    const view = siteViewFixture()
    view.monitoringHistory = [{ checkedAt: '2026-11-03T00:00:00Z', scope: 'OUTCOMES', afterFix: true,
      executionState: 'COMPLETED', completionState: 'COMPLETED', result: 'CLEAR', flagCount: 1,
      flags: [{ id: 'other', title: 'An unrelated finding' }] }]
    expect(projectSiteBoard(view, view.site.siteId, true, false, null).timelineEvents[0]).toMatchObject({
      state: 'healthy', resultLabel: B.history.recovered, flags: [{ id: 'other' }],
    })
  })
  it('places an uptime target change in the Timeline with the original checked URL', () => {
    const view = siteViewFixture()
    const confirmedAt = '2026-11-03T00:00:00Z', supersededAt = '2026-11-05T00:00:00Z'
    view.uptimeEvents = [{ id: 'incident', targetUrl: pricing, startedAt: confirmedAt, confirmedAt,
      recoveredAt: null, supersededAt, reason: 'response_error', failureStatusCode: 404 }]
    const events = projectSiteBoard(view, view.site.siteId, true, false, null).timelineEvents.filter(event => event.id.startsWith('uptime-'))
    expect(events).toMatchObject([
      { title: U.targetChanged, detail: pricing, dateTime: supersededAt, state: 'unknown',
        evidenceHref: `/sites/${view.site.siteId}#category-uptime` },
      { title: U.eventDown, detail: pricing, dateTime: confirmedAt, state: 'attention', resultLabel: 'HTTP 404' },
    ])
  })
  it('keeps one shared Flag on each affected page with only that page’s capture', () => {
    const shared = siteFlagFixture({ affectedPaths: [root, pricing] })
    const pages = projectPageResults([{ url: root, title: 'Home', status: 'COMPLETED', checkedAt: '2026-10-24T12:00:00Z',
      capture: { url: '/api/screenshots/home', viewport: 'desktop', recordedAt: null } }], [shared])
    expect(pages).toHaveLength(2)
    expect(pages.map(page => page.flags.map(flag => flag.id))).toEqual([['flag-1'], ['flag-1']])
    expect(pages[0].capture?.src).toBe('/api/screenshots/home')
    expect(pages[1]).toMatchObject({ status: 'UNKNOWN', capture: null })
    expect(shared.affectedPaths).toEqual([root, pricing])
  })
  it('disambiguates recorded query and host identity without inventing page evidence', () => {
    const urls = ['https://example.com/pricing?plan=a', 'https://example.com/pricing?plan=b', 'https://other.example/pricing']
    const pages = projectPageResults(urls.map(url => ({ url, title: null, status: 'FAILED', checkedAt: '2026-10-24T12:00:00Z' })), [])
    expect(pages.map(page => page.label)).toEqual(['example.com/pricing?plan=a', 'example.com/pricing?plan=b', 'other.example/pricing'])
    expect(pages.every(page => page.capture === null && page.flags.length === 0)).toBe(true)
    expect(projectPageResults([], [siteFlagFixture({ pageUrl: null, affectedPaths: [] })])).toEqual([])
  })
  it('parses only supported navigation and bounded Flag identity', () => {
    expect(readWorkspaceLocation(new URLSearchParams('view=pages&category=performance&flag=one'))).toEqual({ viewMode: 'pages', selectedCard: null, selectedFlag: 'one' })
    expect(readWorkspaceLocation(new URLSearchParams({ view: 'unknown', category: 'unknown', flag: 'x'.repeat(201) }))).toEqual({ viewMode: 'home', selectedCard: null, selectedFlag: null })
    expect(siteWorkspaceHref('site with space', 'pages')).toBe('/sites/site%20with%20space?view=pages#pages')
    expect(siteWorkspaceHref('one', 'settings')).toBe('/sites/one/settings')
  })
  it('distinguishes same-day checks and keeps incomplete observations as gaps', () => {
    const view = siteViewFixture()
    view.monitoringTrend = [
      { checkedAt: '2026-10-24T12:00:00Z', flagCount: 5, scope: 'SITE', evidenceAt: '2026-10-24T12:00:00Z', executionState: 'COMPLETED', completionState: 'COMPLETED' },
      { checkedAt: '2026-10-24T12:05:00Z', flagCount: 0, scope: 'SITE', evidenceAt: '2026-10-24T12:05:00Z', executionState: 'COMPLETED', completionState: 'PARTIAL' },
      { checkedAt: '2026-10-24T12:10:00Z', flagCount: 0, scope: 'CATEGORY', evidenceAt: '2026-10-24T12:10:00Z', executionState: 'COMPLETED', completionState: 'COMPLETED' },
    ]
    const { monitoringPoints } = projectSiteBoard(view, view.site.siteId, true, false, null)
    expect(monitoringPoints).toHaveLength(2)
    expect(monitoringPoints[0].label).not.toBe(monitoringPoints[1].label)
    expect(monitoringPoints.map(point => point.flagCount)).toEqual([5, null])
    expect(monitoringPoints.every(point => point.label.includes('UTC'))).toBe(true)
  })
  it('does not turn interrupted collection into a clear history event or a comparable zero', () => {
    const view = siteViewFixture()
    const entry = { id: 'interrupted', checkedAt: '2026-10-24T12:00:00Z', evidenceAt: '2026-10-24T12:00:00Z',
      flagCount: 0, scope: 'SITE' as const, status: 'COMPLETED' as const, executionState: 'PARTIAL' as const,
      completionState: 'COMPLETED' as const, result: 'CLEAR' as const }
    view.monitoringHistory = [entry]; view.monitoringTrend = [entry]
    const board = projectSiteBoard(view, view.site.siteId, true, false, null)
    expect(board.timelineEvents[0]).toMatchObject({ title: 'Check incomplete', state: 'unknown' })
    expect(board.monitoringPoints[0].flagCount).toBeNull()
  })
})

describe('board summary tone', () => {
  it('distinguishes an unstarted check from an active check before the first finding', () => {
    const view = siteViewFixture({ flags: [] })
    view.audit.id = null
    view.presentation.result = { state: 'could_not_verify', label: 'Couldn’t verify' }
    view.presentation.flags.count = 0
    const summary = (running: boolean) => projectSiteBoard(view, view.site.siteId, true, running, null).summaryItems[0]
    expect(summary(false)).toMatchObject({ value: 'Not checked yet', interactive: false, format: 'status' })
    expect(summary(true)?.id).not.toBe('flags')
  })

  it('reserves healthy zero counts for complete results and leaves running status to the header', () => {
    const view = siteViewFixture({ flags: [] })
    const tone = (state: string, checking = false) => projectSiteBoard({ ...view, presentation: { ...view.presentation,
      flags: { ...view.presentation.flags, count: 0 }, result: { ...view.presentation.result, state } } } as typeof view,
      view.site.siteId, true, checking, null).summaryItems.find(item => item.id === 'flags')?.state
    expect(tone('clear')).toBe('healthy')
    expect(tone('could_not_verify')).toBe('unknown')
    expect(tone('clear', true)).toBeUndefined()
  })
})


it('distinguishes a confirmed failed repair from partial evidence collection', () => {
  const view = siteViewFixture()
  const target = { checkedAt: '2026-12-14T12:52:00Z', scope: 'DIAGNOSTIC', afterFix: true,
    executionState: 'PARTIAL', completionState: 'COMPLETED', flagCount: 1 } as const
  view.monitoringHistory = [{ ...target, result: 'FLAG' }]
  expect(projectSiteBoard(view, view.site.siteId, true, false, null).timelineEvents[0]).toMatchObject({
    state: 'attention', resultLabel: B.history.stillOpen, detail: expect.stringContaining(B.history.partialCoverage),
  })
  view.monitoringHistory = [{ ...target, result: 'CLEAR' }]
  expect(projectSiteBoard(view, view.site.siteId, true, false, null).timelineEvents[0]).toMatchObject({
    state: 'unknown', resultLabel: B.history.uncertain,
  })
})
