import { siteScopeCounts } from '@/lib/sites/scope-counts'
import { siteViewerActions } from '@/lib/sites/viewer-actions'
import { act, fireEvent, render as renderView, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SWRConfig } from 'swr'
import { SiteBoard } from '../SiteBoard'
import { SiteSettingsView } from '../SiteSettingsView'
import { SiteShell } from '../SiteShell'
import { MeProvider, type MeUser } from '@/hooks/useMe'
import type { SiteHomeView } from '@/lib/sites/application/queries'
import type { BoardCardView } from '@/lib/sites/board-card'
import { AUDIT_ERRORS, CARE_HOME, WATCH_ALERT_DELIVERY } from '@/lib/marketing/copy-barrel'
import { checkoutResultCopy, UNASSESSED_OUTCOME_SUMMARY } from '@/lib/sites/outcome-state'
import type { SiteOutcomeView } from '@/lib/sites/outcomes'
import type { SiteFlagSeed } from '@/lib/sites/coverage'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { SITE_BOARD_COPY, SITE_PRESENTATION_COPY } from '@/lib/marketing/copy/terminology'
import { PLAN_LIMIT_NOTICE } from '@/lib/marketing/copy/auth'

const SITE_PATH = '/sites/p_example'
beforeEach(() => { window.history.replaceState(null, '', '/sites/p_example') })

it('keeps Site checking usable after a stream interruption while showing the disconnected status', async () => {
  const listeners = new Map<string, () => void>()
  vi.stubGlobal('EventSource', class {
    addEventListener(name: string, listener: () => void) { listeners.set(name, listener) }
    close() {}
  })
  const initial = boardView()
  const fetch = vi.fn(async (_url: string, options?: RequestInit) => Response.json(options?.method === 'POST'
    ? { runId: 'run', auditId: 'next-audit', outcomeIds: [], reused: false } : initial))
  vi.stubGlobal('fetch', fetch)
  const rendered = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
  try {
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    act(() => listeners.get('error')?.())
    expect(screen.getByText('Updates disconnected', { exact: true })).toBeVisible()
    const check = screen.getByRole('button', { name: SITE_BOARD_COPY.checkAgain })
    expect(check).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Retry updates' })).toBeEnabled()
    fireEvent.click(check)
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/sites/p_example/runs', expect.objectContaining({ method: 'POST' })))
    expect(await screen.findByText(SITE_BOARD_COPY.checkStarted)).toBeVisible()
  } finally { rendered.unmount(); vi.unstubAllGlobals() }
})

it('gives a disconnected active analysis one status and stops promising live results', async () => {
  const listeners = new Map<string, () => void>()
  vi.stubGlobal('EventSource', class {
    addEventListener(name: string, listener: () => void) { listeners.set(name, listener) }
    close() {}
  })
  const initial = boardView()
  initial.presentation.run.state = 'running'
  initial.audit.status = 'RUNNING'
  const fetch = vi.fn(async () => Response.json(initial))
  vi.stubGlobal('fetch', fetch)
  const rendered = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
  try {
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    expect(screen.getByText(SITE_ACTION_COPY.execution.live)).toBeVisible()
    act(() => listeners.get('error')?.())
    expect(screen.getAllByText('Updates disconnected', { exact: true })).toHaveLength(1)
    expect(screen.queryByText(SITE_ACTION_COPY.execution.live)).not.toBeInTheDocument()
  } finally { rendered.unmount(); vi.unstubAllGlobals() }
})

it('recovers unavailable Site reads without reloading or starting a check', async () => {
  vi.stubGlobal('EventSource', undefined)
  const initial = boardView()
  let recover!: (response: Response) => void
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { recover = resolve }))
  vi.stubGlobal('fetch', fetch)
  const rendered = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
  try {
    const retry = await screen.findByRole('button', { name: 'Retry updates' })
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toBeDisabled()
    retry.focus()
    fireEvent.click(retry); fireEvent.click(retry)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(retry).toBeDisabled()
    await act(async () => { recover(Response.json(initial)) })
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Retry updates' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    expect(fetch.mock.calls.every(([, options]) => options?.method !== 'POST')).toBe(true)
  } finally { rendered.unmount(); vi.unstubAllGlobals() }
})

it('keeps one Site stream when an owner opens Flag actions inside the dashboard', async () => {
  const streams: Array<{ closed: boolean }> = []
  vi.stubGlobal('EventSource', class {
    closed = false
    constructor() { streams.push(this) }
    addEventListener() {}
    close() { this.closed = true }
  })
  const initial = boardView({ flags: [openFlag({ repairGuidance: 'pending' })] })
  const flag = initial.flags[0]
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith(`/flags/${flag.id}`) ? Response.json({ flag: {
    ...flag, sourceFlagId: flag.id, sourceAuditId: 'audit-1', evidenceMissing: false,
    expectedBehavior: 'The action works', viewport: null, supportingObservations: [], supportingEvidenceUnreadable: false,
    performanceEvidenceSource: null, verifying: false,
  }, capture: null }) : Response.json(initial)))
  const rendered = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} initialFlag={flag.id} /></MeProvider>)
  try {
    expect(await screen.findByText(SITE_ACTION_COPY.repairGuidance.pending)).toBeVisible()
    expect(streams).toHaveLength(1)
  } finally { rendered.unmount(); vi.unstubAllGlobals() }
  expect(streams[0].closed).toBe(true)
})

it('returns Timeline uptime evidence to the loaded overview and focuses its card without another Site read', async () => {
  const initial = boardView({ uptimeEvents: [{ id: 'incident', targetUrl: 'https://example.com/',
    startedAt: '2026-11-03T12:00:00Z', confirmedAt: '2026-11-03T12:01:00Z', recoveredAt: null, supersededAt: null, reason: 'response_error' }] })
  vi.stubGlobal('EventSource', undefined)
  const fetch = vi.fn(async () => Response.json(initial)); vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', SITE_PATH + '?view=timeline#timeline')
  const previousScroll = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const rendered = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} viewMode="timeline" /></MeProvider>)
  try {
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const link = screen.getByRole('link', { name: 'Uptime details' })
    expect(link).toHaveAttribute('href', SITE_PATH + '#category-uptime')
    link.focus(); fireEvent.click(link)
    expect(document.getElementById('category-uptime')).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Uptime details' })).toBeVisible()
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(SITE_PATH + '#category-uptime')
    expect(fetch).toHaveBeenCalledOnce()
    window.history.back()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Timeline', level: 1 })).toBeVisible())
    expect(screen.getByRole('heading', { name: 'Timeline', level: 1 })).toHaveFocus()
    expect(fetch).toHaveBeenCalledOnce()
  } finally { rendered.unmount(); HTMLElement.prototype.scrollIntoView = previousScroll; vi.unstubAllGlobals() }
})

function render(ui: ReactNode) {
  // Each fixture owns the cache and in-flight request deduplication together.
  const provider = () => new Map()
  return renderView(ui, { wrapper: ({ children }) => <SWRConfig value={{ provider }}>{children}</SWRConfig> })
}

async function openCategoryCheckDetails() {
  const dialog = screen.getByRole('dialog')
  fireEvent.click(await within(dialog).findByText('Check details', { selector: 'summary' }))
  await waitFor(() => expect(within(dialog).getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toBeVisible())
}

const push = vi.hoisted(() => vi.fn())

// The builder question makes its own request; it is covered in SiteBuilderQuestion.test.tsx.
vi.mock('@/components/sites/SiteBuilderQuestion', () => ({ SiteBuilderQuestion: () => <p>builder question</p> }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => SITE_PATH,
  useSearchParams: () => new URLSearchParams(window.location.search),
}))

const signedInUser = {
  id: 'u1',
  email: 'owner@example.com',
  plan: 'FREE',
} as MeUser

function card(partial: Partial<BoardCardView> & Pick<BoardCardView, 'id' | 'name' | 'state'>): BoardCardView {
  return {
    question: partial.question ?? 'Checked area',
    status: partial.status ?? 'Not checked yet',
    answer: partial.answer ?? 'Not checked yet',
    detail: null,
    facts: [],
    coverage: null,
    evidenced: partial.evidenced ?? false,
    openFlagCount: 0,
    checkedAt: null,
    flagIds: [],
    flagChips: [],
    sources: ['FixFlags browser'],
    activity: null,
    wide: partial.id === 'site',
    captureUrl: null,
    captureAlt: null,
    cropUrl: null,
    cropAlt: null,
    problem: null,
    ...partial,
  }
}

function boardView(overrides: Partial<SiteHomeView> = {}): SiteHomeView {
  const view: SiteHomeView = {
    schemaVersion: 2, counts: siteScopeCounts([], [], 0), actions: siteViewerActions(true), inventoryPageCount: 0, activeRuns: [], monitoringHistory: [], monitoringTrend: [],
    site: {
      siteId: 'p_example',
      kind: 'project',
      url: 'https://example.com',
      canonicalHost: 'example.com',
      name: 'example.com',
      projectId: 'p_example',
      provisionalSiteId: 'example',
      primaryAuditId: 'audit-1',
      watchInterval: null,
      watchNextRunAt: null,
      watchLastRunAt: null,
      watchLastError: null,
      watchConsecutiveFailures: 0,
      userId: 'u1',
    },
    presentation: {
      identity: { siteId: 'p_example', name: 'example.com', host: 'example.com', preview: null },
      result: { state: 'flags', label: 'Flags found' },
      monitoring: { state: 'not_monitored', label: 'Not monitored' },
      coverage: { pagesReached: 0, pagesExpected: 0, label: '0 pages', complete: false },
      freshness: { checkedAt: null, stale: false, label: 'No completed check' },
      flags: { count: 0, label: '0 Flags', fixFirstCount: 0 },
      run: { state: 'idle', label: 'Run details', auditId: 'audit-1', recoveryAction: null },
      categories: [],
    },
    audit: { id: 'audit-1', status: 'COMPLETED', progress: 100, walkFinished: false, failureCode: null },
    cards: [
      card({ id: 'site', name: 'Pages', state: 'attention', answer: '2 Flags', status: 'Needs a fix' }),
      card({
        id: 'conversion',
        name: 'Conversion',
        state: 'problem',
        answer: 'Headline does not convey usage context',
        status: 'Needs a fix',
        openFlagCount: 1,
      }),
      card({
        id: 'search',
        name: 'Search',
        state: 'attention',
        answer: 'Meta description is missing',
        status: 'Needs a fix',
        openFlagCount: 1,
      }),
      card({
        id: 'performance',
        name: 'Performance',
        state: 'healthy',
        answer: 'Desktop speed measured',
        status: '0 Flags',
      }),
      card({ id: 'security', name: 'Security', state: 'unknown', answer: SITE_BOARD_COPY.notCheckedYet }),
      card({ id: 'tracking', name: 'Tracking', state: 'unknown', answer: SITE_BOARD_COPY.notCheckedYet }),
      card({ id: 'uptime', name: 'Uptime', state: 'unknown', answer: SITE_BOARD_COPY.notCheckedYet }),
      card({ id: 'accessibility', name: 'Accessibility', state: 'unknown', answer: SITE_BOARD_COPY.notCheckedYet }),
    ],
    flags: [],
    recommendations: [],
    resolvedFlags: [],
    outcomes: [],
    watch: {
      state: 'off',
      eligible: true,
      interval: null,
      nextRunAt: null,
      lastRunAt: null,
      lastError: null,
      covered: false,
      label: 'Not monitored',
      alert: { state: 'none', status: null, attempts: 0, at: null },
    },
    settings: { github: { configured: true, status: 'not_connected', login: null },
      notificationLevel: 'FLAGS', notifyOnRecovery: true,
      shopify: { configured: true, state: 'not_connected', domain: null },
      searchConsole: { provider: 'SEARCH_CONSOLE', configured: false, status: 'not_connected', propertyLabel: null, detail: null, lastSyncedAt: null },
      analytics: { provider: 'ANALYTICS', configured: false, status: 'not_connected', propertyLabel: null, detail: null, lastSyncedAt: null },
    },
    ...overrides,
  }
  view.presentation.categories = view.cards.map((item, index) => ({
      id: item.id,
      name: item.name,
      state: item.id === 'site'
        ? view.presentation.result.state === 'checking' ? 'checking' : view.presentation.coverage.complete ? 'healthy' : 'unknown'
        : item.state,
      answer: item.id === 'site' ? view.presentation.coverage.label : item.answer,
      status: item.id === 'site' ? view.presentation.result.label : item.status,
      flagCount: item.id === 'site' ? 0 : item.openFlagCount,
      fixFirstCount: 0,
      checkedAt: item.checkedAt,
      freshness: view.presentation.freshness.label,
      coverageLimitation: item.incompleteReason ?? null,
      rank: index,
      href: `/sites/p_example?category=${item.id}`,
  }))
  view.counts = siteScopeCounts(view.flags, view.checkedPages ?? [], view.inventoryPageCount)
  return view
}

function renderBoard(user: MeUser | null) {
  return render(
    <MeProvider initialUser={user}>
      <SiteBoard siteId="p_example" initial={boardView({ actions: siteViewerActions(Boolean(user)) })} />
    </MeProvider>
  )
}

it('reopens a requested category and preserves that destination through authentication', async () => {
  render(<MeProvider initialUser={null}><SiteBoard siteId="p_example" initial={boardView({ actions: siteViewerActions(false) })} initialCategory="search" /></MeProvider>)
  const dialog = await screen.findByRole('dialog', {}, { timeout: 5000 })
  expect(within(dialog).getByRole('heading', { name: 'Search', exact: true })).toBeVisible()
  await openCategoryCheckDetails()
  expect(within(dialog).getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toHaveAttribute('data-site-auth-next', SITE_PATH + '?category=search')
})

function watchedOutcome(partial: Partial<SiteOutcomeView> & Pick<SiteOutcomeView, 'name' | 'state' | 'summary'>): SiteOutcomeView {
  return {
    id: 'out-1',
    slug: 'checkout',
    description: null,
    inferenceSource: 'browser',
    confirmedAt: '2026-10-05T17:00:00.000Z',
    pageIds: [],
    pageUrls: [],
    kind: 'CHECKOUT',
    criticality: 'CRITICAL',
    environment: 'production',
    enabled: true,
    staleAfterMinutes: 60,
    expectation: 'The selected product appears in the cart and checkout opens.',
    bindings: [{ key: 'checkout-browser-v1', required: true, scope: null, mechanism: 'BROWSER_JOURNEY', version: 1 }],
    coverage: null,
    lastVerifiedAt: '2026-10-05T18:00:00.000Z',
    validUntil: '2026-10-06T18:00:00.000Z',
    flagId: null,
    latestRunId: 'run-1',
    running: false,
    ...partial,
  }
}

function openFlag(partial: Partial<SiteFlagSeed> = {}): SiteFlagSeed {
  return {
    id: 'flag-1', sourceFlagId: null, confidence: 0.95, improvementId: 'improvement-1', checkId: 'page-availability', rubric: 'REACH', severity: 'IMPORTANT', impactTag: null,
    problem: 'Pricing page is unavailable', evidence: 'The page returned 404.', whyItMatters: 'Customers cannot see pricing.', fix: 'Restore the pricing page.', pageUrl: 'https://example.com/pricing', status: 'OPEN', resolvedInId: null,
    area: 'site', affectedPaths: ['/pricing'], affectedPageCount: 1, priorityBand: 'fix_first', priorityScore: 90, relatedOutcome: null, verificationState: 'unverified', latestOccurrenceAt: '2026-10-10T09:00:00.000Z',
    ...partial,
  }
}

describe('SiteBoard chrome', () => {
  it('checks the whole Site again from one overview action while preserving the recorded Flag on refusal', async () => {
    const title = 'Page title is missing'
    const view = boardView({ cards: [card({ id: 'search', name: 'Search', state: 'problem', openFlagCount: 1,
      answer: title, incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete,
      flagChips: [{ id: 'flag-1', title, href: '#flag-1' }] })] })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/runs')
      ? Response.json({ message: 'Please try again.' }, { status: 503 }) : Response.json(view))
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
      // Categories on the overview no longer carry their own recheck; that lives in the category detail.
      expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Search') })).not.toBeInTheDocument()
      const retry = screen.getByRole('button', { name: SITE_BOARD_COPY.checkAgain })
      fireEvent.click(retry)
      expect(await screen.findByText('Please try again.')).toBeVisible()
      expect(fetchMock).toHaveBeenCalledWith('/api/sites/p_example/runs', expect.objectContaining({ method: 'POST' }))
      expect(screen.getByRole('button', { name: `Open ${title}` })).toBeEnabled()
      expect(retry).toBeEnabled()
    } finally { vi.unstubAllGlobals() }
  })
  it('keeps the check time with website identity without repeating it on category rows', () => {
    const initial = boardView({ cards: [card({ id: 'search', name: 'Search', state: 'unknown', checkedAt: '2026-10-19T12:00:00Z' })] })
    initial.presentation.categories[0].freshness = SITE_PRESENTATION_COPY.freshness.minutes(2)
    initial.presentation.freshness.checkedAt = '2026-10-19T12:00:00Z'
    initial.presentation.freshness.label = SITE_PRESENTATION_COPY.freshness.minutes(2)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-19T12:02:00Z'))
    const page = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    try {
      const time = screen.getByText(SITE_PRESENTATION_COPY.freshness.minutes(2), { selector: 'time' })
      expect(time).toHaveAttribute('datetime', '2026-10-19T12:00:00Z')
      expect(time.closest('p')).toHaveTextContent(`${SITE_BOARD_COPY.lastChecked} ${SITE_PRESENTATION_COPY.freshness.minutes(2)}`)
      expect(within(screen.getByRole('article', { name: 'Search' })).queryByText(SITE_PRESENTATION_COPY.freshness.minutes(2))).not.toBeInTheDocument()
    } finally { page.unmount(); clock.mockRestore() }
  })

  it('offers one site-wide Check again action for an incomplete analysis', async () => {
    const initial = boardView()
    const view = boardView({
      presentation: { ...initial.presentation, run: { state: 'partial', label: 'Analysis incomplete', auditId: 'audit-1', recoveryAction: 'retry' } },
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/runs')
      ? { ok: false, status: 503, json: async () => ({ message: 'Try again later.' }) }
      : { ok: true, status: 200, json: async () => view })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
      expect(screen.getByText('Analysis incomplete')).toHaveClass('sr-only')
      expect(screen.queryByRole('button', { name: 'Run details' })).not.toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Analysis incomplete' })).not.toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: 'Check again', exact: true })).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: 'Check again', exact: true }))
      expect(await screen.findByText('Try again later.')).toBeVisible()
      expect(fetchMock).toHaveBeenCalledWith('/api/sites/p_example/runs', expect.objectContaining({
        method: 'POST', body: JSON.stringify({ scope: 'site', outcomeIds: [] }),
      }))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('gives signed-out visitors a recheck path that returns to their Site', async () => {
    renderBoard(null)
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toHaveAttribute('data-site-auth-next', SITE_PATH)
  })

  it('keeps Check again available with the website actions when a public action was refused', async () => {
    const view = boardView({
      cards: [card({ id: 'conversion', name: 'Conversion', state: 'unknown', evidenced: true, answer: SITE_BOARD_COPY.cardCheckIncomplete, status: SITE_BOARD_COPY.siteCoverageIncomplete, incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })],
      executionProgress: {
        total: 1, completed: 0, running: 0, pending: 0, recovering: 0, unknown: 0, inapplicable: 0,
        recoveryUntil: null, eventCursor: null,
        recovery: { action: 'access', reasons: ['PROTECTED_ACTION_REQUIRES_FIXTURE'] },
        categoryRecovery: { conversion: { action: 'access', reasons: ['PROTECTED_ACTION_REQUIRES_FIXTURE'] } },
        tasks: [],
      },
    })
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    const header = screen.getByRole('heading', { name: 'example.com', level: 1 }).closest('header')!
    const actions = screen.getByRole('group', { name: 'Website actions' })
    expect(within(header).getAllByText('example.com')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'example.com', level: 1 })).toBeVisible()
    expect(within(actions).getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toBeVisible()
    expect(screen.queryByRole('link', { name: SITE_ACTION_COPY.recovery.access })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Conversion') })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    expect(await screen.findByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Conversion') })).toBeVisible()
    expect(screen.getAllByText(SITE_BOARD_COPY.cardCheckIncomplete + '. ' + SITE_BOARD_COPY.cardRetryExplanation)).toHaveLength(1)
    expect(within(header).queryByText(SITE_BOARD_COPY.siteCoverageIncomplete)).not.toBeInTheDocument()
  })

  it('keeps access setup when the page itself requires sign-in', () => {
    const view = boardView({
      cards: [card({ id: 'conversion', name: 'Conversion', state: 'unknown', evidenced: true, answer: 'Sign-in required', status: SITE_BOARD_COPY.siteCoverageIncomplete, incompleteReason: 'Sign-in required' })],
      executionProgress: {
        total: 1, completed: 0, running: 0, pending: 0, recovering: 0, unknown: 0, inapplicable: 0,
        recoveryUntil: null, eventCursor: null,
        recovery: { action: 'access', reasons: ['PAGE_AUTH_REQUIRED'] },
        categoryRecovery: { conversion: { action: 'access', reasons: ['PAGE_AUTH_REQUIRED'] } },
        tasks: [],
      },
    })
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    const header = screen.getByRole('button', { name: 'Monitoring: Not monitored' }).closest('header')!
    const actions = screen.getByRole('group', { name: 'Website actions' })
    expect(within(header).getAllByText('example.com')).toHaveLength(1)
    expect(within(actions).getByRole('link', { name: SITE_ACTION_COPY.recovery.access })).toHaveAttribute('href', '/sites/p_example/settings#scan-access')
    expect(within(actions).queryByRole('button', { name: SITE_BOARD_COPY.checkAgain })).not.toBeInTheDocument()
  })

  it('keeps manual checks available and offers paid monitoring separately to free owners', () => {
    const view = boardView()
    view.watch.eligible = false
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    expect(screen.queryByRole('button', { name: 'Turn on weekly monitoring' })).not.toBeInTheDocument()
    const result = screen.getByRole('group', { name: 'Website status summary' })
    const offer = screen.getByRole('link', { name: 'Join the monitoring waitlist' })
    expect(result.compareDocumentPosition(offer)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getByRole('link', { name: 'Join the monitoring waitlist' })).toHaveAttribute('href', '/waitlist/pro')
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toBeEnabled()
  })
  it('takes the owner of a suspended schedule to the pause control instead of another waitlist', () => {
    const view = boardView()
    view.watch.eligible = false
    view.site.watchInterval = 'weekly'
    view.watch.interval = 'weekly'
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    expect(screen.getByRole('link', { name: 'Manage saved schedule' })).toHaveAttribute('href', '/sites/p_example/settings#watch')
    expect(screen.queryByRole('link', { name: 'Join the monitoring waitlist' })).toBeNull()
  })
  it.each([
    ['could_not_verify', 'Couldn’t verify'], ['stale', 'Out of date'], ['failed', 'Check incomplete'],
  ] as const)('uses the actual result instead of a zero count for %s', (state, label) => {
    const view = boardView()
    view.presentation.result = { state, label }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    const result = screen.getByRole('group', { name: 'Website status summary' })
    expect(result).toHaveTextContent(label)
    expect(within(result).queryByText('0')).toBeNull()
  })
  it('starts weekly monitoring only by explicit owner action, with the displayed target', async () => {
    const initial = boardView()
    const fetch = vi.fn(async (_url: string, options?: RequestInit) => Response.json(options?.method === 'POST'
      ? { ok: true, interval: 'weekly', nextRunAt: '2026-12-20T00:00:00Z', firstCheck: 'requested', reused: false, outcomeId: 'page' } : initial))
    vi.stubGlobal('fetch', fetch)
    const rendered = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    try {
      expect(fetch.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false)
      expect(screen.getByRole('link', { name: 'Review email alerts' })).toHaveAttribute('href', '/sites/p_example/settings#notifications')
      const activate = screen.getByRole('button', { name: 'Turn on weekly monitoring' })
      expect(activate).toHaveAccessibleDescription(`${initial.site.url} Website review every week Availability check every 10 minutes`)
      fireEvent.click(activate)
      await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/sites/p_example/watch/activate', expect.objectContaining({
        method: 'POST', body: JSON.stringify({ interval: 'weekly', initialTarget: initial.site.url }),
      })))
    } finally { rendered.unmount(); vi.unstubAllGlobals() }
  })
  it('keeps header monitoring collapsed and restores focus after Escape', () => {
    renderBoard(signedInUser)
    const monitoring = screen.getByRole('button', { name: 'Monitoring: Not monitored' })
    expect(monitoring).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(monitoring)
    expect(screen.getByRole('region', { name: 'Monitoring' })).toHaveTextContent('No next check scheduled')
    expect(screen.getByRole('link', { name: 'Set up monitoring' })).toHaveAttribute('href', '/sites/p_example/settings#watch')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Monitoring' })).not.toBeInTheDocument()
    expect(monitoring).toHaveFocus()
    fireEvent.click(monitoring)
    fireEvent.pointerDown(document.body)
    expect(monitoring).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows monitoring information without owner controls to a visitor', () => {
    renderBoard(null)
    fireEvent.click(screen.getByRole('button', { name: 'Monitoring: Not monitored' }))
    expect(screen.getByRole('region', { name: 'Monitoring' })).toHaveTextContent('No next check scheduled')
    expect(screen.queryByRole('link', { name: 'Edit schedule' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Set up monitoring', exact: true })).not.toBeInTheDocument()
  })

  it('does not present a future cadence slot as the first monitoring result', () => {
    const view = boardView()
    view.watch = { ...view.watch, label: 'First scheduled check pending', state: 'watching', interval: 'weekly',
      nextRunAt: '2099-10-11T09:00:00.000Z', lastRunAt: null }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    const monitoring = screen.getByRole('button', { name: 'Monitoring: First scheduled check pending' })
    expect(monitoring).toHaveAttribute('data-state', 'unknown')
    fireEvent.click(monitoring)
    const panel = within(screen.getByRole('region', { name: 'Monitoring' }))
    expect(panel.getByText('Monitoring is on. Your first scheduled check hasn’t finished yet.')).toBeVisible()
    expect(panel.queryByText(/^Next check/)).not.toBeInTheDocument()
    expect(panel.getByRole('link', { name: 'Edit schedule' })).toBeVisible()
  })

  it('opens the scheduled visitor action from the same monitoring control on Timeline', () => {
    const view = boardView()
    view.watch = { ...view.watch, label: 'Paused', state: 'paused', interval: 'daily', nextRunAt: '2099-10-11T09:00:00.000Z',
      priorityChecks: [{ id: 'checkout', name: 'Reach checkout' }] }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} viewMode="timeline" /></MeProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Monitoring: Paused' }))
    const panel = within(screen.getByRole('region', { name: 'Monitoring' }))
    expect(panel.getByText('Scheduled checks are paused.')).toBeVisible()
    expect(within(panel.getByRole('list', { name: 'Priority checks' })).getByRole('link', { name: 'Reach checkout' }))
      .toHaveAttribute('href', '/sites/p_example/outcomes/checkout?view=timeline')
    expect(panel.queryByText(/Next check/)).not.toBeInTheDocument()
    expect(panel.getByRole('link', { name: 'Edit schedule' })).toHaveAttribute('href', '/sites/p_example/settings#watch')
  })

  it('adds an exact page check from Pages and offers the schedule separately', async () => {
    const pageUrl = 'https://example.com/checkout?language=fr'
    const page = { url: pageUrl, title: 'Checkout', status: 'PARTIAL', checkedAt: '2026-11-30T12:00:00Z', watchEligible: true as const }
    const initial = boardView({ checkedPages: [page] })
    const watch = { id: 'checkout-check', enabled: true }
    let current = initial
    const fetch = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === 'POST') {
        current = { ...initial, checkedPages: [{ ...page, watch }], watch: { ...initial.watch,
          priorityChecks: [{ id: watch.id, name: '/checkout opens' }] } }
        return Response.json({ ok: true, outcome: watch })
      }
      return Response.json(current)
    })
    vi.stubGlobal('fetch', fetch)
    const rendered = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} viewMode="pages" /></MeProvider>)
    try {
      const button = screen.getByRole('button', { name: 'Watch this page (/checkout)' })
      expect(button).toHaveAccessibleDescription(/availability check tests whether a page opens.*other Flags/)
      button.focus()
      fireEvent.click(button)
      const link = await screen.findByRole('link', { name: 'View availability check (/checkout)' })
      expect(link).toHaveFocus()
      expect(link).toHaveAttribute('href', '/sites/p_example/outcomes/checkout-check?view=pages')
      expect(screen.getByRole('link', { name: 'View monitoring options' })).toHaveAttribute('href', '/sites/p_example/settings#watch')
      expect(fetch).toHaveBeenCalledWith('/api/sites/p_example/outcomes', expect.objectContaining({
        method: 'POST', body: JSON.stringify({ action: 'watch-recorded-page', auditId: 'audit-1', pageUrl }),
      }))
      await waitFor(() => expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1))
    } finally { rendered.unmount(); vi.unstubAllGlobals() }
  })

  it('keeps incomplete Search visible for a visitor even without usable evidence', async () => {
    render(<MeProvider initialUser={null}><SiteBoard siteId="p_example" initial={boardView({
      actions: siteViewerActions(false),
      cards: [card({ id: 'search', name: 'Search', state: 'unknown', evidenced: false,
        answer: 'Search partially checked', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })],
    })} /></MeProvider>)
    const search = screen.getByRole('article', { name: 'Search' })
    expect(within(search).getByRole('button', { name: 'Open Search' })).toHaveAccessibleDescription(/Search partially checked/)
    expect(within(search).queryByText(/Unfinished checks:/)).not.toBeInTheDocument()
    expect(within(search).queryByRole('link', { name: SITE_BOARD_COPY.signInToCheckAgain })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Open Search' }))
    const detail = await screen.findByRole('dialog')
    expect(within(detail).getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toHaveAttribute('data-site-auth-next', SITE_PATH + '?category=search')
  })

  it('puts actionable Flags before monitoring and keeps unfinished coverage visible', () => {
    const view = boardView({ cards: [
      card({ id: 'security', name: 'Security', state: 'healthy', evidenced: true, answer: 'Protected' }),
      card({ id: 'search', name: 'Search', state: 'healthy', evidenced: true, answer: 'Crawl access checked', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete }),
      card({ id: 'conversion', name: 'Conversion', state: 'problem', openFlagCount: 1, answer: 'Cart stays empty' }),
    ] })
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    const conversion = screen.getByRole('article', { name: 'Conversion' })
    const search = screen.getByRole('article', { name: 'Search' })
    expect(conversion.compareDocumentPosition(search)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(within(search).getByRole('button', { name: 'Open Search' })).toHaveAccessibleDescription(/Crawl access checked/)
    expect(within(search).queryByText(/Unfinished checks:/)).not.toBeInTheDocument()
    const uptime = screen.getByRole('article', { name: 'Uptime' })
    expect(conversion.compareDocumentPosition(uptime)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(uptime.compareDocumentPosition(screen.getByRole('button', { name: 'Open Security' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const findings = screen.getByRole('region', { name: 'Flags summary' })
    expect(findings.compareDocumentPosition(screen.getByRole('region', { name: 'Website preview' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('starts a fresh Search category check and retains saved results on refusal', async () => {
    const view = boardView({ cards: [card({ id: 'search', name: 'Search', state: 'unknown',
      answer: 'Search partially checked', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })] })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/runs')
      ? { ok: false, status: 503, json: async () => ({ message: 'The scanner is temporarily unavailable. Try again.' }) }
      : { ok: true, status: 200, json: async () => view })
    vi.stubGlobal('fetch', fetchMock)
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Open Search' }))
    fireEvent.click(await screen.findByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Search') }))
    expect(await screen.findByText('The scanner is temporarily unavailable. Try again.')).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith('/api/sites/p_example/runs', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ scope: 'category', area: 'search' }),
      headers: expect.objectContaining({ 'Idempotency-Key': expect.stringMatching(/^web:/) }),
    }))
    expect(screen.getByRole('button', { name: 'Open Search', hidden: true })).toHaveAccessibleDescription(/Search partially checked/)
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Search') })).toBeEnabled()
    vi.unstubAllGlobals()
  })

  it('submits one fresh check and shows its queued state after the server accepts it', async () => {
    const initial = boardView({ cards: [card({ id: 'search', name: 'Search', state: 'unknown',
      answer: 'Search partially checked', incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete })] })
    let current = initial
    let accept!: () => void
    const pending = new Promise<void>(resolve => { accept = resolve })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/runs')) {
        await pending
        return { ok: true, status: 202, json: async () => ({ runId: 'run-2', auditId: 'audit-2', outcomeIds: [], reused: false }) }
      }
      return { ok: true, status: 200, json: async () => current }
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Open Search' }))
    const action = await screen.findByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Search') })
    fireEvent.click(action)
    fireEvent.click(action)
    expect(action).toBeDisabled()
    expect(action).toHaveTextContent(SITE_BOARD_COPY.starting)
    expect(screen.getByRole('button', { name: 'Open Search', hidden: true })).toHaveAccessibleDescription(/Search partially checked/)
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/runs'))).toHaveLength(1)
    current = boardView({ ...initial,
      audit: { ...initial.audit, id: 'audit-2', status: 'QUEUED', progress: 0 },
      presentation: { ...initial.presentation, run: { state: 'queued', label: 'Queued', auditId: 'audit-2', recoveryAction: 'view_details' } },
    })
    accept()
    expect(await screen.findByText(SITE_BOARD_COPY.checkStarted)).toBeVisible()
    await waitFor(() => expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Search') })).toHaveTextContent(SITE_BOARD_COPY.checking))
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAreaAgain('Search') })).toBeDisabled()
    vi.unstubAllGlobals()
  })

  it('reports interrupted Outcome verification without changing the recorded verdict', async () => {
    const view = boardView({ outcomes: [watchedOutcome({ name: 'Checkout', state: 'FLAG', summary: 'Checkout did not open' })] })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/verify')) throw new TypeError('Network interrupted')
      return { ok: true, status: 200, json: async () => view }
    }))
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)

    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')
    fireEvent.click(within(screen.getByRole('heading', { name: 'Checkout' }).closest('section')!).getByRole('button', { name: 'Check now' }))
    expect(await screen.findByText(SITE_BOARD_COPY.connectionInterrupted)).toBeVisible()
    expect(await screen.findByText('Checkout did not open')).toBeVisible()
    expect(within(screen.getByRole('heading', { name: 'Checkout' }).closest('section')!).getByRole('button', { name: 'Check now' })).toBeEnabled()
    vi.unstubAllGlobals()
  })
  it('leads with the Checkout result and links to its complete details', async () => {
    const summary = checkoutResultCopy('no_buy_control').summary
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            outcomes: [watchedOutcome({ name: 'Checkout', state: 'COULD_NOT_VERIFY', summary })],
          })}
        />
      </MeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')

    expect(screen.getByRole('heading', { name: 'Checkout' })).toBeVisible()
    expect(screen.getByText(summary)).toBeVisible()
    expect(screen.queryByText('The selected product appears in the cart and checkout opens.')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Checkout', exact: true })).toHaveAttribute('href', '/sites/p_example/outcomes/out-1?view=home&category=conversion')
    expect(screen.getByText('Couldn’t verify')).toBeVisible()
  })

  it('keeps an unassessed Outcome on its expectation', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            outcomes: [watchedOutcome({
              name: 'Checkout',
              state: 'COULD_NOT_VERIFY',
              summary: UNASSESSED_OUTCOME_SUMMARY,
              lastVerifiedAt: null,
              validUntil: null,
              latestRunId: null,
            })],
          })}
        />
      </MeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')

    expect(screen.getByText('The selected product appears in the cart and checkout opens.')).toBeVisible()
    expect(screen.queryByText(UNASSESSED_OUTCOME_SUMMARY)).not.toBeInTheDocument()
  })

  it('keeps a first availability check pending without presenting its expectation as a result', async () => {
    const expectation = 'The public page responds successfully.'
    const view = boardView({ inventoryPageCount: 1, outcomes: [watchedOutcome({
      name: 'This page loads', kind: 'AVAILABILITY', state: 'COULD_NOT_VERIFY',
      summary: UNASSESSED_OUTCOME_SUMMARY, expectation, running: true,
      lastVerifiedAt: null, latestRunId: null,
    })] })
    view.presentation.run.state = 'running'
    view.presentation.result = { state: 'checking', label: 'Checking' }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)


    fireEvent.click(screen.getByRole('button', { name: 'Uptime details' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Check details', { selector: 'summary' }))
    fireEvent.click(screen.getByText('Rendered-page verification'))
    const outcome = screen.getByRole('heading', { name: 'Page availability' }).closest('section')!
    expect(within(outcome).getByRole('status')).toHaveTextContent('Checking…')
    expect(within(outcome).getByRole('link', { name: 'Page availability' })).toHaveAttribute('href', '/sites/p_example/outcomes/out-1?view=home')
    expect(screen.queryByText(expectation)).not.toBeInTheDocument()
    expect(screen.queryByText('Website check')).not.toBeInTheDocument()
    expect(screen.queryByText('No completed verification yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Checking again…' })).not.toBeInTheDocument()
    expect(screen.queryByText('0 pages')).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Open Pages' })).toHaveAccessibleDescription(/Checking pages/)
    expect(screen.queryByRole('group', { name: 'Website status summary' })).not.toBeInTheDocument()
  })

  it('identifies a retained result as previous evidence while its next verification runs', async () => {
    const summary = 'The page returned an error when checked.'
    const view = boardView({ outcomes: [watchedOutcome({
      name: 'This page loads', kind: 'AVAILABILITY', state: 'FLAG', summary, running: true,
    })] })
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)

    fireEvent.click(screen.getByRole('button', { name: 'Uptime details' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Check details', { selector: 'summary' }))
    fireEvent.click(screen.getByText('Rendered-page verification'))
    const outcome = screen.getByRole('heading', { name: 'Page availability' }).closest('section')!
    expect(within(outcome).getByRole('status')).toHaveTextContent('Checking…')
    expect(within(outcome).getByText(summary)).toBeVisible()
    expect(within(outcome).getByText(/Previous evidence, Last verified/)).toBeVisible()
    expect(within(outcome).queryByRole('button', { name: 'Check now' })).not.toBeInTheDocument()
  })

  it('tells Home that a stale Clear needs a fresh verification', async () => {
    const summary = 'FixFlags completed every required check for this Outcome.'
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            outcomes: [watchedOutcome({
              name: 'Page loads',
              kind: 'AVAILABILITY',
              state: 'STALE',
              summary,
              staleAfterMinutes: 11520,
              lastVerifiedAt: '2026-09-23T22:57:02.000Z',
            })],
          })}
        />
      </MeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open Pages' }))
    await screen.findByRole('dialog')

    expect(within(screen.getByRole('heading', { name: 'Page loads' }).closest('section')!).getByRole('status')).toHaveTextContent('Stale')
    expect(screen.getByText(summary)).toBeVisible()
    expect(screen.getByText('Run a fresh verification before relying on this result.')).toBeVisible()
    expect(screen.getByText(/A result stays current for 8 days/)).toBeVisible()
    expect(screen.getByText(/This result is past that window/)).toBeVisible()
  })

  it('keeps a current Clear free of the stale next step', async () => {
    const summary = 'FixFlags completed every required check for this Outcome.'
    const verifiedAt = new Date()
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            outcomes: [watchedOutcome({
              name: 'Page loads',
              kind: 'AVAILABILITY',
              state: 'CLEAR',
              summary,
              staleAfterMinutes: 11520,
              lastVerifiedAt: verifiedAt.toISOString(),
              validUntil: new Date(verifiedAt.getTime() + 11520 * 60_000).toISOString(),
            })],
          })}
        />
      </MeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open Pages' }))
    await screen.findByRole('dialog')

    expect(within(screen.getByRole('heading', { name: 'Page loads' }).closest('section')!).getByRole('status')).toHaveTextContent('Clear')
    expect(screen.getByText('This page opened when we checked.')).toBeVisible()
    expect(screen.queryByText(summary)).not.toBeInTheDocument()
    expect(screen.queryByText('Run a fresh verification before relying on this result.')).not.toBeInTheDocument()
    expect(screen.queryByText(/past that window/)).not.toBeInTheDocument()
  })

  it('offers to watch the page after a finished walk with no Outcome', async () => {
    render(
      <MeProvider initialUser={null}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            audit: { id: 'audit-1', status: 'COMPLETED', progress: 100, walkFinished: true, failureCode: null },
          })}
        />
      </MeProvider>
    )
    expect(screen.getByRole('heading', { name: SITE_BOARD_COPY.cardsHeading })).toHaveClass('sr-only')
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.addCard })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm this page' })).not.toBeInTheDocument()
    expect(screen.queryByText(SITE_BOARD_COPY.cardGuidance)).not.toBeInTheDocument()
  })

  it('offers monitoring directly without a separate confirmation step or hiding results', async () => {
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={boardView({ audit: { id: 'audit-1', status: 'COMPLETED', progress: 100, walkFinished: true, failureCode: null } })} /></MeProvider>)
    expect(screen.queryByRole('button', { name: 'Turn on monitoring' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm this page' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Pages' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Open Search' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Confirm this page' })).not.toBeInTheDocument()
  })

  it('offers sign-in without opening a check configuration wizard', async () => {
    renderBoard(null)
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.addCard })).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', `/sign-in?next=${encodeURIComponent(SITE_PATH)}`)
  })

  it('shows a failed check as failed and retries that check', async () => {
    let releaseRefresh: () => void = () => {}
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/retry')) {
        return { ok: true, json: async () => ({ status: 'QUEUED', auditId: 'audit-retry' }) }
      }
      expect(init?.cache).toBe('no-store')
      await refreshGate
      return {
        ok: true,
        json: async () => boardView({
          statusLabel: 'Learning your website',
          statusState: 'checking',
          coverageSummary: 'Learning your website. Cards update as each area finishes.',
          audit: { id: 'audit-1', status: 'QUEUED', progress: 0, walkFinished: false, failureCode: null },
        }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const view = render(
      <MeProvider initialUser={null}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            presentation: { ...boardView().presentation, run: { state: 'failed', label: 'Check failed', auditId: 'audit-1', recoveryAction: 'retry' } },
            statusLabel: 'Couldn’t verify',
            statusState: 'unknown',
            coverageSummary: 'This check did not finish',
            audit: {
              id: 'audit-1',
              status: 'FAILED',
              progress: 0,
              walkFinished: false,
              failureCode: 'SITE_UNREACHABLE',
            },
          })}
        />
      </MeProvider>
    )

    expect(within(screen.getByRole('alert')).getByText('Check failed')).toBeVisible()
    expect(screen.getByText(AUDIT_ERRORS.unreachable)).toBeVisible()
    expect(screen.queryByText('Learning your website')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/reports/audit-1/retry', expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }))
    })
    expect(await screen.findByText(SITE_BOARD_COPY.checkStarted)).toBeVisible()
    // The command receipt is visible immediately, but a pending refresh cannot
    // replace the previously recorded verdict with an invented queued state.
    expect(within(screen.getByRole('alert')).getByText('Check failed')).toBeVisible()
    releaseRefresh()
    await waitFor(() => expect(screen.queryByText('Check failed')).not.toBeInTheDocument())
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/sites/p_example', expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }))
    })
    view.unmount()
    vi.unstubAllGlobals()
  })

  it('explains unavailable AI review once alongside saved results without suggesting a failed run', async () => {
    render(
      <MeProvider initialUser={null}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            audit: {
              id: 'audit-1',
              status: 'COMPLETED',
              progress: 100,
              walkFinished: true,
              failureCode: 'AI_PROVIDER_NOT_CONFIGURED',
            },
          })}
        />
      </MeProvider>
    )
    expect(screen.getByText(AUDIT_ERRORS.aiReviewUnavailable)).toBeVisible()
    expect(screen.queryByText('Check failed')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(screen.getByText('Headline does not convey usage context')).toBeVisible()
  })

  it('names a Flag by its card and severity, not the internal ids', async () => {
    render(
      <MeProvider initialUser={null}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            flags: [{ affectedPaths: [],
              id: 'flag-1',
              improvementId: null,
              checkId: 'meta-description',
              rubric: 'REACH',
              severity: 'IMPORTANT',
              impactTag: null,
              problem: 'Meta description is missing',
              evidence: 'The page has no meta description.',
              whyItMatters: 'Search results invent a snippet.',
              fix: 'Add a meta description.',
              pageUrl: 'https://example.com/',
              status: 'OPEN',
              area: 'search',
            }],
            presentation: {
              ...boardView().presentation,
              flags: { count: 1, label: '1 Flag', fixFirstCount: 0 },
            },
          })}
        />
      </MeProvider>
    )
    expect(within(screen.getByRole('group', { name: 'Website status summary' })).getByText('Flag')).toBeVisible()
    expect(screen.queryByText('Search · Important Flag')).not.toBeInTheDocument()
  })

  it('keeps findings inside Overview categories and keeps the Site tabs on this Site', async () => {
    renderBoard(signedInUser)
    const rail = screen.getByRole('navigation', { name: 'Site' })
    expect(within(rail).getAllByRole('link').map(link => link.textContent?.trim())).toEqual(['Overview', 'Pages', 'Timeline', 'Settings'])
    expect(within(screen.getByRole('navigation', { name: 'Mobile Site' })).queryByRole('link', { name: 'Help' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Pages' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Flags', level: 2 })).not.toBeInTheDocument()
  })

  it('switches Overview, Timeline, and Integrations without a server navigation', async () => {
    renderBoard(signedInUser)
    expect(document.title).toBe('example.com · FixFlags')
    const rail = screen.getByRole('navigation', { name: 'Site' })
    const timeline = within(rail).getByRole('link', { name: 'Timeline' })
    expect(within(rail).queryByRole('link', { name: 'Integrations' })).not.toBeInTheDocument()
    const settings = within(rail).getByRole('link', { name: 'Settings' })
    expect(timeline).toHaveAttribute('href', '/sites/p_example?view=timeline#timeline')
    expect(settings).toHaveAttribute('href', '/sites/p_example/settings')
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    timeline.dispatchEvent(modified)
    expect(modified.defaultPrevented).toBe(false)
    expect(screen.getByRole('button', { name: 'Open Pages' })).toBeVisible()
    const leaving = new MouseEvent('click', { bubbles: true, cancelable: true })
    settings.dispatchEvent(leaving)
    expect(leaving.defaultPrevented).toBe(false)
    expect(screen.getByRole('heading', { name: 'example.com', level: 1 })).toBeVisible()
    timeline.focus()
    fireEvent.click(timeline)
    expect(screen.getByRole('heading', { name: 'Timeline', level: 2 })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Timeline', level: 1 })).toHaveFocus()
    expect(document.title).toBe('Timeline · example.com · FixFlags')
    expect(screen.queryByRole('button', { name: 'Open Pages' })).not.toBeInTheDocument()
    expect(timeline).toHaveAttribute('aria-current', 'page')
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/sites/p_example?view=timeline#timeline')
    // Integrations live in Settings while GitHub is the only live connection.
  })

  it('opens the shared schedule editor for the owner and saves an allowed cadence', async () => {
    const view = boardView()
    view.watch = { ...view.watch, state: 'watching', interval: 'daily', label: 'Daily', nextRunAt: '2099-10-11T09:00:00.000Z' }
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith('/watch')) return Response.json(options?.method === 'POST' ? { ok: true, interval: 'weekly' } : { intervals: ['daily', 'weekly'] })
      return Response.json(view)
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<MeProvider initialUser={signedInUser}><SiteSettingsView siteId="p_example" view={view} /></MeProvider>)
      fireEvent.click(screen.getByRole('button', { name: 'Edit schedule' }))
      const dialog = screen.getByRole('dialog')
      const frequency = within(dialog).getByRole('combobox', { name: 'Check frequency' })
      await waitFor(() => expect(frequency).toBeEnabled())
      fireEvent.change(frequency, { target: { value: 'hourly' } })
      expect(within(dialog).getByRole('button', { name: 'Save schedule' })).toBeDisabled()
      expect(within(dialog).getByText('This schedule is not available on your plan.')).toBeVisible()
      fireEvent.change(frequency, { target: { value: 'weekly' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save schedule' }))
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/sites/p_example/watch', expect.objectContaining({
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ interval: 'weekly' }),
      })))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    } finally { vi.unstubAllGlobals() }
  })

  it('shows the affected page count without counting two Flags on one page twice', async () => {
    const flag = openFlag()
    const initial = boardView({ flags: [{ ...flag, id: 'f1', area: 'site', pageUrl: 'https://example.com/pricing' }, { ...flag, id: 'f2', area: 'site', pageUrl: 'https://example.com/pricing' }] })
    initial.inventoryPageCount = 12
    initial.presentation.coverage.pagesExpected = 12
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    const pages = screen.getByRole('article', { name: 'Pages' })
    expect(within(pages).getByRole('button', { name: 'Open Pages' })).toHaveAccessibleDescription(/1 needs attention/)
  })

  it('opens Pages from the summary and discloses each capture with its recorded check state', async () => {
    const initial = boardView({ checkedPages: [
      { url: 'https://example.com/', title: 'Home', status: 'COMPLETED', checkedAt: '2026-10-12T12:00:00Z', capture: { url: '/api/screenshots/audit-1/desktop?page=home', viewport: '1280 × 720', recordedAt: '2026-10-12T12:00:00Z' } },
      { url: 'https://example.com/contact', title: 'Contact', status: 'PARTIAL', checkedAt: '2026-10-12T12:00:00Z' },
    ] })
    initial.presentation.coverage.discovery = { limitReached: true, sourceIncomplete: null, unfinished: false }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    const summary = screen.getByRole('group', { name: 'Website status summary' })
    fireEvent.click(within(summary).getByRole('button', { name: '2 Pages' }))
    const pages = screen.getByRole('region', { name: 'Pages' })
    expect(within(pages).getByText('This check reached its page or link limit.')).toBeVisible()
    expect(within(pages).getByText('/contact')).toBeVisible()
    expect(within(pages).getByRole('heading', { name: 'Page checks incomplete' })).toBeVisible()
    expect(within(pages).getByText('Homepage')).not.toBeVisible()
    fireEvent.click(within(pages).getByText('1 other page', { selector: 'summary' }))
    expect(within(pages).getByRole('img', { name: 'Home' })).toHaveAttribute('src', '/api/screenshots/audit-1/desktop?page=home')
    expect(within(pages).getByRole('img', { name: 'Preview of /contact: No screenshot recorded' })).toBeVisible()
    expect(within(pages).getByText('Checked')).toBeVisible()
    expect(within(pages).getByText('Check incomplete')).toBeVisible()
    expect(window.location.search).toBe('?view=pages')
  })

  it('keeps a zero-Flag summary static while recorded Pages stay actionable', () => {
    const initial = boardView({ cards: [card({ id: 'security', name: 'Security', state: 'healthy', openFlagCount: 0 })],
      checkedPages: [{ url: 'https://example.com/', title: 'Home', status: 'COMPLETED', checkedAt: '2026-10-12T12:00:00Z' }] })
    initial.presentation.result = { state: 'clear', label: 'Clear' }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    const summary = within(screen.getByRole('group', { name: 'Website status summary' }))
    expect(summary.getByText('0')).toBeVisible()
    expect(summary.getByText('Flags')).toBeVisible()
    expect(summary.queryByRole('button', { name: '0 Flags' })).not.toBeInTheDocument()
    fireEvent.click(summary.getByRole('button', { name: '1 Page' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Pages' })).toHaveFocus()
  })

  it('keeps the Flag summary actionable when there is a current finding to inspect', () => {
    const initial = boardView({ flags: [openFlag({ area: 'search' })],
      cards: [card({ id: 'search', name: 'Search', state: 'problem', openFlagCount: 1 })] })
    initial.presentation.flags = { count: 1, label: '1 Flag', fixFirstCount: 0 }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    const target = document.getElementById('category-search')!
    target.scrollIntoView = vi.fn()
    const summary = within(screen.getByRole('group', { name: 'Website status summary' }))
    fireEvent.click(summary.getByRole('button', { name: '1 Flag' }))
    expect(target).toHaveFocus()
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'instant', block: 'start' })
  })

  it('shows available Timeline data to an authorized signed-out scan visitor', () => {
    const initial = boardView({ actions: siteViewerActions(false), monitoringHistory: [
      { id: 'current', checkedAt: '2026-10-23T09:00:00Z', flagCount: 1, scope: 'SITE', status: 'COMPLETED', executionState: 'COMPLETED', evidenceAt: '2026-10-23T09:00:00Z' },
    ] })
    render(<MeProvider initialUser={null}><SiteBoard siteId="p_example" initial={initial} viewMode="timeline" /></MeProvider>)
    expect(screen.getByRole('list', { name: 'Check history' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: SITE_ACTION_COPY.access.historyTitle })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toHaveAttribute('data-site-auth-next', SITE_PATH)
  })

  it('omits an empty overview trend while preserving the first recorded check in Timeline', () => {
    const view = boardView({ monitoringHistory: [
      { id: 'first', checkedAt: '2026-10-23T09:00:00Z', flagCount: 0, scope: 'SITE', status: 'COMPLETED', executionState: 'COMPLETED', completionState: 'PARTIAL' },
    ] })
    view.monitoringTrend = view.monitoringHistory
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    expect(screen.queryByText('Flags over time')).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Site' })).getByRole('link', { name: 'Timeline', exact: true }))
    expect(screen.getByRole('list', { name: 'Check history' })).toBeVisible()
  })

  it('shows real monitoring history in the same Site shell', async () => {
    const view = boardView({
      monitoringHistory: [
        { checkedAt: '2026-10-09T09:00:00.000Z', flagCount: 0, executionState: 'COMPLETED' },
        { checkedAt: '2026-10-10T09:00:00.000Z', flagCount: 1, executionState: 'COMPLETED', flags: [{ id: 'flag-1', title: 'Pricing page is unavailable' }] },
      ],
      flags: [openFlag()],
    })
    view.monitoringTrend = view.monitoringHistory.map(entry => ({ ...entry, scope: 'SITE', status: 'COMPLETED', evidenceAt: entry.checkedAt }))
    view.presentation.monitoring = { state: 'daily', label: 'Daily' }
    view.watch = { ...view.watch, state: 'watching', interval: 'daily', nextRunAt: '2026-10-11T09:00:00.000Z', covered: true, label: 'Daily' }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} viewMode="timeline" /></MeProvider>)
    expect(screen.getByRole('heading', { name: 'Timeline', level: 2 })).toBeVisible()
    expect(screen.getByText('Flags over time')).toBeVisible()
    const history = screen.getByRole('list', { name: 'Check history' })
    expect(history).toBeVisible()
    expect(history.compareDocumentPosition(screen.getByRole('img')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Pricing page is unavailable' })).toHaveAttribute('href', '/sites/p_example/flags/flag-1?view=timeline')
    expect(screen.queryByRole('button', { name: 'Edit schedule' })).not.toBeInTheDocument()
  })

  it('shows incomplete Watch coverage alongside the Flag it found', async () => {
    const view = boardView({
      monitoringHistory: [
        { id: 'previous', checkedAt: '2026-10-10T09:00:00.000Z', flagCount: 0, executionState: 'COMPLETED',
          status: 'COMPLETED', completionState: 'COMPLETED', scope: 'SITE', trigger: 'SCHEDULED', result: 'CLEAR' },
        { id: 'partial', checkedAt: '2026-10-11T09:00:00.000Z', flagCount: 1, executionState: 'COMPLETED',
          status: 'COMPLETED', completionState: 'PARTIAL', scope: 'SITE', trigger: 'SCHEDULED', result: 'FLAG',
          discovery: { limitReached: false, sourceIncomplete: true, unfinished: true },
          flags: [{ id: 'flag-1', title: 'Pricing page is unavailable' }] },
      ],
      flags: [openFlag()],
    })
    view.monitoringTrend = view.monitoringHistory.map(entry => ({ ...entry, evidenceAt: entry.checkedAt }))
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} viewMode="timeline" /></MeProvider>)
    const event = screen.getByText('Check incomplete').closest('li')!
    expect(within(event).getByText('Scheduled check, Website check')).toBeVisible()
    expect(within(event).getByText('We couldn’t read all the links on some pages. Link discovery didn’t finish.')).toBeVisible()
    expect(within(event).getByRole('link', { name: 'Pricing page is unavailable' })).toHaveAttribute('href', '/sites/p_example/flags/flag-1?view=timeline')
    expect(within(event).queryByText('Check completed')).not.toBeInTheDocument()
    expect(within(event).queryByText('0 Flags')).not.toBeInTheDocument()
    expect(screen.queryByText('Flags over time')).not.toBeInTheDocument()
  })

  it('shows a manual recovery check by scope without including it in the Site-wide trend', async () => {
    const view = boardView({ monitoringHistory: [
      { id: 'site-1', checkedAt: '2026-10-09T09:00:00.000Z', flagCount: 2, executionState: 'COMPLETED', scope: 'SITE', trigger: 'SCHEDULED' },
      { id: 'site-2', checkedAt: '2026-10-10T09:00:00.000Z', flagCount: 1, executionState: 'COMPLETED', scope: 'SITE', trigger: 'SCHEDULED' },
      { id: 'fix-1', checkedAt: '2026-10-11T09:00:00.000Z', flagCount: 0, executionState: 'COMPLETED', scope: 'OUTCOMES', trigger: 'MANUAL', afterFix: true, targetLabel: 'Reach checkout', result: 'CLEAR' },
    ] })
    view.monitoringTrend = view.monitoringHistory.filter(entry => entry.scope === 'SITE').map(entry => ({ ...entry, status: 'COMPLETED', evidenceAt: entry.checkedAt }))
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} viewMode="timeline" /></MeProvider>)
    expect(screen.getByRole('img', { name: 'Flag count across 2 checks' })).toBeVisible()
    const event = screen.getByText('Check after a fix').closest('li')!
    expect(within(event).getByText('Manual check, Selected visitor actions, Reach checkout')).toBeVisible()
    expect(within(event).getByText('Fix verified')).toBeVisible()
    expect(within(event).queryByText('0 Flags')).not.toBeInTheDocument()
  })

  it('restores and saves custom timing through the shared editor', async () => {
    const initial = boardView()
    initial.presentation.monitoring = { state: 'custom', label: 'Every 3 hours' }
    initial.watch = { ...initial.watch, state: 'watching', interval: 'custom', everyMinutes: 180, nextRunAt: '2099-10-11T09:00:00.000Z', covered: true }
    let current = initial
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith('/watch')) {
        if (options?.method !== 'POST') return Response.json({ intervals: ['daily', 'weekly', 'hourly', 'custom'] })
        const body = JSON.parse(String(options.body))
        current = { ...initial, watch: { ...initial.watch, everyMinutes: body.everyMinutes } }
        return Response.json({ ok: true, ...body })
      }
      return Response.json(current)
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<MeProvider initialUser={signedInUser}><SiteSettingsView siteId="p_example" view={initial} /></MeProvider>)
      fireEvent.click(screen.getByRole('button', { name: 'Edit schedule' }))
      const dialog = screen.getByRole('dialog')
      await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Check frequency' })).toBeEnabled())
      expect(within(dialog).getByRole('spinbutton', { name: 'Every' })).toHaveValue(3)
      expect(within(dialog).getByRole('combobox', { name: 'Time unit' })).toHaveValue('hours')
      fireEvent.change(within(dialog).getByRole('combobox', { name: 'Time unit' }), { target: { value: 'days' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save schedule' }))
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/sites/p_example/watch', expect.objectContaining({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ interval: 'custom', everyMinutes: 4320 }) })))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(screen.getByRole('button', { name: 'Edit schedule' })).toBeVisible()
    } finally { vi.unstubAllGlobals() }
  })

  it('shows connection logos and states in the same Site shell', async () => {
    const view = boardView()
    view.settings.shopify = { configured: true, state: 'connected', domain: 'example.myshopify.com' }
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} viewMode="integrations" /></MeProvider>)
    expect(screen.getByRole('heading', { name: 'Integrations', level: 2 })).toBeVisible()
    expect(await screen.findByText('Shopify')).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Analytics' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Search Console' })).not.toBeInTheDocument()
    expect(screen.getByText('example.myshopify.com')).not.toBeVisible()
    fireEvent.click(screen.getByText('Review connection'))
    expect(screen.getByText('example.myshopify.com')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Disconnect Shopify' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Manage GitHub connection' })).toHaveTextContent('Connect')
    expect(screen.getAllByText('Coming soon')).toHaveLength(9)
    expect(screen.getByRole('link', { name: 'Manage GitHub connection' })).toHaveAttribute('href', '/settings/integrations?next=%2Fsites%2Fp_example%3Fview%3Dintegrations')
  })

  it('shows detected website technology before the summary', async () => {
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={boardView({
      technology: { status: 'complete', detectedAt: '2026-10-10T09:00:00.000Z', items: [{ slug: 'next-js', name: 'Next.js', category: 'framework', confidenceBand: 'verified' }] },
    })} /></MeProvider>)
    expect(screen.getByRole('region', { name: 'Detected technologies' })).toBeVisible()
    expect(screen.getByText('Next.js')).toBeVisible()
    expect(screen.getByRole('img', { name: 'Next.js logo' })).toBeVisible()
  })

  it('shows active work in its cards and retains recorded results', async () => {
    const view = boardView({ executionProgress: {
      total: 4, completed: 1, running: 2, pending: 1, recovering: 0, unknown: 0, inapplicable: 0,
      recoveryUntil: null, eventCursor: null,
      tasks: [
        { id: 'browser', kind: 'browser', pageUrl: 'https://example.com', state: 'RUNNING', attempts: 1, reason: null, retryAt: null },
        { id: 'flow', kind: 'flow', pageUrl: 'https://example.com', state: 'RUNNING', attempts: 1, reason: null, retryAt: null },
        { id: 'security', kind: 'check', module: 'security', pageUrl: 'https://example.com', state: 'COMPLETED', attempts: 1, reason: null, retryAt: null },
        { id: 'speed', kind: 'pagespeed', pageUrl: 'https://example.com', state: 'WAITING', attempts: 0, reason: null, retryAt: null },
      ],
    } })
    view.presentation.run.state = 'running'
    view.presentation.result.state = 'checking'
    view.audit.status = 'RUNNING'
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    const pages = screen.getByRole('article', { name: 'Pages' })
    expect(within(pages).getByRole('button', { name: 'Open Pages' })).toHaveAccessibleDescription(/Running/)
    expect(within(pages).queryByText('Rendered content and semantics')).not.toBeInTheDocument()
    const conversion = screen.getByRole('article', { name: 'Conversion' })
    expect(within(conversion).getByText('Running')).toBeVisible()
    expect(within(conversion).getByText('Headline does not convey usage context')).toBeVisible()
    expect(within(screen.getByRole('article', { name: 'Performance' })).queryByText(/running/)).not.toBeInTheDocument()
    expect(within(screen.getByRole('article', { name: 'Performance' })).getByRole('button', { name: 'Open Performance' })).toHaveAccessibleDescription(/Waiting/)
    // A running check is not described with the previous result's gaps.
    for (const button of screen.getAllByRole('button', { name: /^Open / })) expect(button).not.toHaveAccessibleDescription(/Couldn’t verify|didn’t finish/)
    expect(screen.queryByText('No completed check')).not.toBeInTheDocument()
    const header = screen.getByRole('heading', { name: 'example.com', level: 1 }).closest('header')!
    const status = within(header).getByRole('status')
    expect(status).toHaveTextContent('Checking')
    expect(status.querySelector('svg')).not.toBeNull()
    expect(within(header).getAllByText('Checking')).toHaveLength(1)
    // The header owns run status; running cards do not repeat it as text.
    expect(screen.getAllByText('Checking', { selector: ':not(.sr-only)' })).toHaveLength(1)
    expect(screen.queryByText('0 pages')).not.toBeInTheDocument()
    expect(within(header).queryByText('0 pages')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Checking' })).not.toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Run details' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Technical details')).not.toBeInTheDocument()
    expect(screen.queryByText('Monitoring is off.')).not.toBeInTheDocument()
  })

  it('shows Sign in with a next path for logged-out visitors', async () => {
    renderBoard(null)
    const links = screen.getAllByRole('link', { name: CARE_HOME.signIn })
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) {
      expect(link).toHaveAttribute(
        'href',
        `/sign-in?next=${encodeURIComponent(SITE_PATH)}`
      )
      expect(link).toHaveAttribute('data-site-return-focus', 'account')
    }
    expect(screen.queryByRole('link', { name: 'All Sites' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Keep watching' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm this page' })).not.toBeInTheDocument()
    expect(screen.queryByText('Monitoring off')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Turn on monitoring' })).not.toBeInTheDocument()
    const rail = screen.getByRole('navigation', { name: 'Site' })
    expect(rail).toBeInTheDocument()
    expect(rail).toHaveTextContent('Overview')
    expect(rail).toHaveTextContent('Timeline')
    expect(within(rail).queryByRole('link', { name: 'Flags', exact: true })).not.toBeInTheDocument()
    expect(rail).toHaveTextContent('Settings')
    for (const link of screen.getAllByRole('link', { name: 'Settings' })) {
      expect(link).toHaveAttribute('href', `/sign-in?next=${encodeURIComponent(`${SITE_PATH}/settings`)}`)
    }
    expect(screen.queryByRole('link', { name: 'More' })).not.toBeInTheDocument()
    expect(rail).not.toHaveTextContent('Not watching')
    expect(rail).not.toHaveTextContent('Keep watching')
    expect(rail).not.toHaveTextContent('All Sites')
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.addCard })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Security' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tracking' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Pages' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Conversion' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Search' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Performance' })).toBeInTheDocument()
  })

  it('orders Settings by customer responsibility and keeps connection cards subordinate', async () => {
    render(
      <MeProvider initialUser={null}>
        <SiteSettingsView siteId="p_example" view={boardView()} />
      </MeProvider>
    )
    expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Automatic account checks' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Advanced settings').closest('summary')!)
    await screen.findByRole('heading', { name: 'Automatic account checks' })
    // Core controls come first. Removal follows all website settings.
    expect(screen.getAllByRole('heading', { level: 2 }).slice(0, 4).map((heading) => heading.textContent)).toEqual([
      'Website',
      'Monitoring',
      'Notifications',
      'Automatic account checks',
    ])
    expect(screen.queryByRole('heading', { name: 'Shopify', level: 3 })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Search Console', level: 3 })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Analytics', level: 3 })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Site' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Integrations', level: 2 })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).at(-1)).toHaveTextContent('Remove Site')
  })

  it('keeps watch and All Sites for signed-in owners', async () => {
    renderBoard(signedInUser)
    expect(screen.queryByRole('link', { name: CARE_HOME.signIn })).not.toBeInTheDocument()
    // The app panel opens on this website, with every other one a choice away in its selector.
    const panel = screen.getByRole('complementary', { name: 'App' })
    expect(within(panel).getByRole('button', { name: /Choose a website: / })).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByRole('button', { name: 'Monitoring: Not monitored' }))
    expect(screen.getByRole('link', { name: 'Set up monitoring' })).toHaveAttribute('href', `${SITE_PATH}/settings#watch`)
    expect(screen.queryByRole('button', { name: 'Turn on monitoring' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.addCard })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Security' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Tracking' })).toBeInTheDocument()
    for (const link of screen.getAllByRole('link', { name: 'Settings' })) {
      expect(link).toHaveAttribute('href', `${SITE_PATH}/settings`)
    }
  })

  it('uses the saved website name as the owner’s Overview heading', () => {
    const view = boardView()
    view.presentation.identity.name = 'Northside Bookkeeping'
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    const overview = within(screen.getByRole('main'))
    expect(overview.getByRole('heading', { name: 'Northside Bookkeeping', level: 1 })).toBeVisible()
    expect(overview.getByRole('link', { name: 'example.com' })).toHaveAttribute('href', '/sites/p_example')
  })

  it('hides optional areas without evidence for logged-out visitors', async () => {
    renderBoard(null)
    expect(screen.queryByRole('button', { name: 'Uptime' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accessibility' })).not.toBeInTheDocument()
  })

  it('combines page reachability in the Pages card', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={boardView({
          checkedPages: [
            { url: 'https://example.com', title: 'Home', status: 'COMPLETED' },
            { url: 'https://example.com/about', title: 'About', status: 'COMPLETED' },
            { url: 'https://example.com/contact', title: 'Contact', status: 'FAILED' },
          ],
          presentation: {
            ...boardView().presentation,
            coverage: { pagesReached: 2, pagesExpected: 3, label: '2 of 3 pages', complete: false },
          },
        })} />
      </MeProvider>
    )
    expect(screen.getByRole('button', { name: 'Open Pages' })).toHaveAccessibleDescription(/2 of 3 pages/)
    expect(screen.queryByRole('button', { name: 'Uptime' })).not.toBeInTheDocument()
  })

  it('keeps reachability combined with Pages even when legacy uptime evidence exists', async () => {
    const cards = boardView().cards.map((item) =>
      item.id === 'uptime'
        ? card({
            id: 'uptime',
            name: 'Uptime',
            state: 'healthy',
            answer: 'Page reached',
            status: 'Checked recently',
            checkedAt: '2026-10-01T10:00:00.000Z',
            evidenced: true,
          })
        : item
    )
    render(
      <MeProvider initialUser={null}>
        <SiteBoard siteId="p_example" initial={boardView({ cards })} />
      </MeProvider>
    )
    expect(screen.queryByRole('button', { name: 'Uptime' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accessibility' })).not.toBeInTheDocument()
  })

  it('keeps stale optional evidence visible instead of turning missing freshness into missing coverage', async () => {
    const cards = boardView().cards.map((item) =>
      item.id === 'accessibility'
        ? card({
            id: 'accessibility',
            name: 'Accessibility',
            state: 'unknown',
            answer: SITE_BOARD_COPY.checkOutOfDate,
            status: SITE_BOARD_COPY.checkOutOfDate,
            checkedAt: '2026-09-01T10:00:00.000Z',
            evidenced: true,
          })
        : item
    )
    render(
      <MeProvider initialUser={null}>
        <SiteBoard siteId="p_example" initial={boardView({ cards })} />
      </MeProvider>
    )
    expect(screen.getByRole('button', { name: 'Open Accessibility' })).toBeVisible()
  })

  it('keeps stale starter evidence visible while hiding areas that were never checked', async () => {
    const checkedAt = '2026-09-01T10:00:00.000Z'
    const cards = boardView().cards.map((item) =>
      item.id === 'conversion'
        ? card({
            id: 'conversion',
            name: 'Conversion',
            state: 'unknown',
            answer: SITE_BOARD_COPY.checkOutOfDate,
            status: SITE_BOARD_COPY.checkOutOfDate,
            detail: SITE_BOARD_COPY.checkOutOfDateDetail,
            coverage: SITE_BOARD_COPY.checkOutOfDateDetail,
            checkedAt,
            evidenced: true,
          })
        : item
    )
    render(
      <MeProvider initialUser={null}>
        <SiteBoard siteId="p_example" initial={boardView({ cards })} />
      </MeProvider>
    )

    expect(screen.getByRole('button', { name: 'Open Conversion' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Security' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')
    await openCategoryCheckDetails()
    expect(screen.getByRole('dialog')).toHaveTextContent(SITE_BOARD_COPY.checkOutOfDateDetail)
    expect(document.querySelector(`time[datetime="${checkedAt}"]`)).not.toBeNull()
  })

  it('lets an owner refresh stale broad evidence through the Site run endpoint', async () => {
    let releaseRefresh: () => void = () => {}
    const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve })
    const checkedAt = '2026-09-01T10:00:00.000Z'
    const cards = boardView().cards.map((item) => item.id === 'conversion'
      ? card({
          id: 'conversion', name: 'Conversion', state: 'unknown',
          answer: SITE_BOARD_COPY.checkOutOfDate, status: SITE_BOARD_COPY.checkOutOfDate,
          coverage: SITE_BOARD_COPY.checkOutOfDateDetail, checkedAt, evidenced: true,
        })
      : item)
    const ownedView = boardView({
      cards,
      site: { ...boardView().site, projectId: 'project-1', userId: signedInUser.id },
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/runs')) {
        return { ok: true, status: 202, json: async () => ({ runId: 'run-1', auditId: 'audit-new', outcomeIds: [], reused: false }) }
      }
      await refreshGate
      return { ok: true, status: 200, json: async () => ownedView }
    })
    vi.stubGlobal('fetch', fetchMock)
    const rendered = render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={ownedView} />
      </MeProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/sites/p_example/runs',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ scope: 'category', area: 'conversion' }),
      }),
    ))
    expect(await screen.findByText('New check started')).toBeVisible()
    expect(screen.getByText('New check started')).toBeVisible()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/check-results'))).toBe(false)
    releaseRefresh()
    rendered.unmount()
    vi.unstubAllGlobals()
  })

  it('asks an anonymous visitor to claim the Site before refreshing stale evidence', async () => {
    const cards = boardView().cards.map((item) => item.id === 'conversion'
      ? card({
          id: 'conversion', name: 'Conversion', state: 'unknown',
          answer: SITE_BOARD_COPY.checkOutOfDate, status: SITE_BOARD_COPY.checkOutOfDate,
          coverage: SITE_BOARD_COPY.checkOutOfDateDetail, checkedAt: '2026-09-01T10:00:00.000Z', evidenced: true,
        })
      : item)
    render(
      <MeProvider initialUser={null}>
        <SiteBoard siteId="p_example" initial={boardView({ cards, actions: siteViewerActions(false) })} />
      </MeProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.checkAgain })).toHaveAttribute('data-site-auth-next', SITE_PATH + '?category=conversion')
  })

  it('keeps stale evidence available when a new Site check cannot start', async () => {
    const cards = boardView().cards.map((item) => item.id === 'conversion'
      ? card({
          id: 'conversion', name: 'Conversion', state: 'unknown',
          answer: SITE_BOARD_COPY.checkOutOfDate, status: SITE_BOARD_COPY.checkOutOfDate,
          coverage: SITE_BOARD_COPY.checkOutOfDateDetail, checkedAt: '2026-09-01T10:00:00.000Z', evidenced: true,
        })
      : item)
    const ownedView = boardView({
      cards,
      site: { ...boardView().site, projectId: 'project-1', userId: signedInUser.id },
    })
    // A spent allowance answers 402 with the server's own wording. Stale evidence
    // has to stay readable either way, and the reason has to be the limit.
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      if (url === '/api/sites/p_example') return Response.json(ownedView)
      return {
        ok: false,
        status: 402,
        json: async () => ({
          code: 'UPGRADE_REQUIRED',
          message: PLAN_LIMIT_NOTICE.copy['check-limit'].body,
        }),
      }
    }))
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={ownedView} />
      </MeProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')
    await openCategoryCheckDetails()
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))

    expect(await screen.findByText(PLAN_LIMIT_NOTICE.copy['check-limit'].body)).toBeVisible()
    // The generic start-failure copy would be a lie here: nothing broke.
    expect(screen.queryByText(SITE_BOARD_COPY.checkStartFailed)).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent(SITE_BOARD_COPY.checkOutOfDateDetail)
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled()
    vi.unstubAllGlobals()
  })

  it('shows the server reason when Check again cannot start', async () => {
    const cards = boardView().cards.map((item) => item.id === 'conversion'
      ? card({
          id: 'conversion', name: 'Conversion', state: 'unknown',
          answer: SITE_BOARD_COPY.checkOutOfDate, status: SITE_BOARD_COPY.checkOutOfDate,
          coverage: SITE_BOARD_COPY.checkOutOfDateDetail, checkedAt: '2026-09-01T10:00:00.000Z', evidenced: true,
        })
      : item)
    const ownedView = boardView({
      cards,
      site: { ...boardView().site, projectId: 'project-1', userId: signedInUser.id },
    })
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      if (url === '/api/sites/p_example') return Response.json(ownedView)
      return {
        ok: false,
        status: 409,
        json: async () => ({
          code: 'SITE_RUN_REFUSED',
          message: 'Another Site run is already in progress',
        }),
      }
    }))
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={ownedView} />
      </MeProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    await screen.findByRole('dialog')
    await openCategoryCheckDetails()
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))

    expect(await screen.findByText('Another Site run is already in progress')).toBeVisible()
    expect(screen.queryByText(SITE_BOARD_COPY.checkStartFailed)).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent(SITE_BOARD_COPY.checkOutOfDateDetail)
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled()
    vi.unstubAllGlobals()
  })

  it('reveals an optional area with an open Flag even for an older view without evidence metadata', async () => {
    const flagged = card({
      id: 'accessibility',
      name: 'Accessibility',
      state: 'problem',
      answer: 'Form controls are missing labels',
      status: SITE_BOARD_COPY.flagStatus,
      openFlagCount: 1,
      flagIds: ['flag-accessibility'],
    })
    delete (flagged as Partial<BoardCardView>).evidenced
    const cards = boardView().cards.map((item) => item.id === 'accessibility' ? flagged : item)
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={boardView({ cards })} />
      </MeProvider>
    )
    expect(screen.getByRole('button', { name: 'Open Accessibility' })).toBeVisible()
  })
})

/**
 * Watch is sold on telling you when your site breaks. A delivery channel that
 * failed quietly turns a working promise into a false one, so a Site whose
 * checks are running but whose alerts never arrived has to say so, on its own.
 */
describe('an undelivered Watch alert', () => {
  const watching = {
    state: 'watching' as const,
    interval: 'weekly' as const,
    nextRunAt: '2026-10-06T00:00:00.000Z',
    lastRunAt: null,
    lastError: null,
    // Coverage is untouched. The Site really is being checked.
    covered: true,
    label: 'Weekly',
  }
  const undelivered = {
    ...watching,
    alert: { state: 'undelivered' as const, status: 'FAILED' as const, attempts: 5, at: '2026-09-20T10:00:00.000Z' },
  }

  function weeklyBoard(watch: typeof undelivered) {
    const view = boardView({ watch, watching: true })
    view.presentation = { ...view.presentation, monitoring: { state: 'weekly', label: 'Weekly' } }
    return view
  }

  it('states the failure on the Site home rather than leaving a healthy-looking board', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={weeklyBoard(undelivered)} />
      </MeProvider>
    )
    expect(screen.getByRole('heading', { name: WATCH_ALERT_DELIVERY.undeliveredTitle })).toBeInTheDocument()
    // The board must still say checks are happening. Delivery failed, not coverage.
    expect(screen.getByRole('button', { name: 'Monitoring: Weekly' })).toBeInTheDocument()
    expect(screen.getByText(/keeps checking/i)).toBeInTheDocument()
  })

  it('shows when it happened, so a stale failure is not read as current', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={boardView({ watch: undelivered, watching: true })} />
      </MeProvider>
    )
    expect(screen.getByText(/Sep 20, 2026/)).toBeInTheDocument()
  })

  it.each(['off', 'paused', 'delayed', 'quota'] as const)('retains the delivery warning without claiming coverage when monitoring is %s', state => {
    const view = boardView({ watch: { ...undelivered, state, covered: false }, watching: false })
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={view} /></MeProvider>)
    expect(screen.getByRole('heading', { name: WATCH_ALERT_DELIVERY.undeliveredTitle })).toBeInTheDocument()
    expect(screen.queryByText(/keeps checking/i)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: WATCH_ALERT_DELIVERY.undeliveredAction })).toHaveAttribute('href', '/settings')
  })

  it.each(['off', 'paused', 'delayed', 'quota'] as const)('keeps the Settings delivery warning separate from %s coverage', state => {
    const view = boardView({ watch: { ...undelivered, state, covered: false }, watching: false })
    render(<MeProvider initialUser={signedInUser}><SiteSettingsView siteId="p_example" view={view} /></MeProvider>)
    expect(screen.getByText(WATCH_ALERT_DELIVERY.undeliveredTitle)).toBeInTheDocument()
    expect(screen.queryByText(/keeps checking/i)).not.toBeInTheDocument()
  })

  it('leads to the email FixFlags sends to', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard siteId="p_example" initial={boardView({ watch: undelivered, watching: true })} />
      </MeProvider>
    )
    const action = screen.getByRole('link', { name: WATCH_ALERT_DELIVERY.undeliveredAction })
    expect(action).toHaveAttribute('href', '/settings')
  })

  it('also appears in Settings, where a customer would go to fix it', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteSettingsView siteId="p_example" view={boardView({ watch: undelivered, watching: true })} />
      </MeProvider>
    )
    expect(screen.getByText(WATCH_ALERT_DELIVERY.undeliveredTitle)).toBeInTheDocument()
  })

  it('keeps Settings quiet while the projected alert still has delivery attempts remaining', () => {
    render(<MeProvider initialUser={signedInUser}>
      <SiteSettingsView siteId="p_example" view={boardView({ watch: { ...watching,
        alert: { state: 'delivering', status: 'FAILED', attempts: 6, at: null } }, watching: true })} />
    </MeProvider>)
    expect(screen.queryByText(WATCH_ALERT_DELIVERY.undeliveredTitle)).not.toBeInTheDocument()
  })

  it('stays quiet for an alert still being delivered', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            watch: { ...watching, alert: { state: 'delivering', status: 'SENDING', attempts: 1, at: null } },
            watching: true,
          })}
        />
      </MeProvider>
    )
    expect(screen.queryByRole('heading', { name: WATCH_ALERT_DELIVERY.undeliveredTitle })).not.toBeInTheDocument()
  })

  it.each([2, 6])('stays quiet for a failure still being retried under its saved ceiling: %s', async attempts => {
    // A false alarm about a system that is still working is its own kind of lie.
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            watch: { ...watching, alert: { state: 'delivering', status: 'FAILED', attempts, at: null } },
            watching: true,
          })}
        />
      </MeProvider>
    )
    expect(screen.queryByRole('heading', { name: WATCH_ALERT_DELIVERY.undeliveredTitle })).not.toBeInTheDocument()
  })

  it('says nothing when delivery worked', async () => {
    render(
      <MeProvider initialUser={signedInUser}>
        <SiteBoard
          siteId="p_example"
          initial={boardView({
            watch: { ...watching, alert: { state: 'accepted', status: 'SENT', attempts: 1, at: '2026-09-20T10:00:00.000Z' } },
            watching: true,
          })}
        />
      </MeProvider>
    )
    expect(screen.queryByRole('heading', { name: WATCH_ALERT_DELIVERY.undeliveredTitle })).not.toBeInTheDocument()
  })
})


it('names the current detail and Site in the browser tab', () => {
  const view = boardView()
  render(<MeProvider initialUser={signedInUser}><SiteShell siteId="p_example" activeRoute="home" title="Checkout unavailable"
    description="" actions={view.actions} presentation={view.presentation} watch={view.watch}>
    <p>Recorded evidence</p>
  </SiteShell></MeProvider>)
  expect(document.title).toBe('Checkout unavailable · example.com · FixFlags')
})

it('keeps the dashboard and category behind a Flag and restores them on close', async () => {
  const flag = openFlag({ area: 'conversion', affectedPaths: ['https://example.com/pricing'], repairGuidance: 'ready' })
  const initial = boardView({ flags: [flag], actions: siteViewerActions(false) })
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => String(url).includes('/flags/') ? Response.json({ flag: {
    ...flag, sourceAuditId: 'audit-1', expectedBehavior: 'The page opens.', evidenceMissing: false,
    viewport: 'mobile', supportingObservations: [], supportingEvidenceUnreadable: false,
    performanceEvidenceSource: null, verifying: false,
  }, capture: null }) : Response.json(initial))
  vi.stubGlobal('fetch', fetchMock)
  try {
    render(<MeProvider initialUser={null}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    const category = await screen.findByRole('dialog')
    const opener = within(category).getByRole('link', { name: flag.problem! })
    expect(opener).toHaveAttribute('href', '/sites/p_example/flags/flag-1?view=home&category=conversion')
    fireEvent.click(opener)
    const observation = await screen.findByText(flag.evidence)
    const panel = observation.closest('[role="dialog"]')!
    expect(within(panel).getByRole('link', { name: 'Full details and history' })).toHaveAttribute('href', '/sites/p_example/flags/flag-1?view=home&category=conversion')
    expect(window.location.pathname).toBe(SITE_PATH)
    expect(new URLSearchParams(window.location.search).get('flag')).toBe('flag-1')
    expect(new URLSearchParams(window.location.search).get('category')).toBe('conversion')
    fireEvent.keyDown(panel, { key: 'Escape' })
    await waitFor(() => expect(new URLSearchParams(window.location.search).has('flag')).toBe(false))
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Conversion' })).toBeVisible()
    await waitFor(() => expect(opener).toHaveFocus())
  } finally { vi.unstubAllGlobals() }
})

it.each(['category', 'flag'] as const)('returns from a $0 dialog after live recovery removes its opener', async depth => {
  const flag = openFlag({ area: 'conversion', repairGuidance: 'ready' })
  const initial = boardView({ flags: [flag], actions: siteViewerActions(false) })
  const recovered = boardView({
    flags: [], resolvedFlags: [{ ...flag, status: 'VERIFIED' }], actions: initial.actions,
    cards: initial.cards.map(card => card.id === 'conversion' ? { ...card, openFlagCount: 0, state: 'healthy', answer: 'No current Flags' } : card),
  })
  let finishRead!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => String(url).includes('/flags/') ? Response.json({ flag: {
    ...flag, sourceAuditId: 'audit-1', expectedBehavior: 'The page opens.', evidenceMissing: false,
    viewport: 'mobile', supportingObservations: [], supportingEvidenceUnreadable: false,
    performanceEvidenceSource: null, verifying: false,
  }, capture: null }) : new Promise<Response>(resolve => { finishRead = resolve })))
  const rendered = render(<MeProvider initialUser={null}><SiteBoard siteId="p_example" initial={initial} /></MeProvider>)
  try {
    const categoryOpener = screen.getByRole('button', { name: 'Open Conversion' })
    fireEvent.click(categoryOpener)
    const category = await screen.findByRole('dialog')
    const flagOpener = await within(category).findByRole('link', { name: flag.problem! })
    if (depth === 'flag') {
      fireEvent.click(flagOpener)
      await screen.findByText(flag.evidence)
    }
    await waitFor(() => expect(finishRead).toBeDefined())
    await act(async () => { finishRead(Response.json(recovered)) })
    await waitFor(() => expect(categoryOpener.isConnected).toBe(false))
    expect(flagOpener.isConnected).toBe(false)
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    if (depth === 'flag') {
      await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Conversion' })).toHaveFocus())
    } else {
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(document.getElementById('category-conversion')).toHaveFocus()
    }
  } finally { rendered.unmount(); vi.unstubAllGlobals() }
})

describe('builder question placement', () => {
  it('asks where the Site was built only beside a fix to hand off', () => {
    const quiet = render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={boardView()} /></MeProvider>)
    expect(screen.queryByText('builder question')).not.toBeInTheDocument()
    quiet.unmount()
    render(<MeProvider initialUser={signedInUser}><SiteBoard siteId="p_example" initial={boardView({ flags: [openFlag()] })} /></MeProvider>)
    expect(screen.getByText('builder question')).toBeInTheDocument()
  })
})
