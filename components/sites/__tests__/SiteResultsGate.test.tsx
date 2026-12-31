import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SITE_RESULTS_GATE_POLL_MS, SiteResultsGate } from '../SiteResultsGate'
import { SITE_RESULTS_GATE as C } from '@/lib/marketing/copy/site-results-gate'
import { readSitePreview, type SiteResultsGateView } from '@/lib/sites/results-gate-contract'

vi.mock('@/lib/analytics/events', () => ({ trackEvent: vi.fn() }))

const running: SiteResultsGateView = { kind: 'results_gate', siteId: 'p_visitor', host: 'example.com', state: 'running', stage: 1, continuation: 'sign_in', observations: [], limitedCoverage: false }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Site results gate', () => {
  it.each(['at_capacity', 'preview_only'] as const)('keeps evidence readable without sending %s visitors through sign-in again', continuation => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, continuation,
      observations: [{ check: 'resource-transport', result: 'attention' }] }} />)
    expect(screen.getByText(C.checks['resource-transport'].action)).toBeVisible()
    expect(screen.getByText(C[continuation])).toBeVisible()
    const full = continuation === 'at_capacity'
    expect(screen.getByRole('link', { name: full ? C.manageSites : C.noAccess.start })).toHaveAttribute('href', full ? '/dashboard' : '/#analyze')
    for (const name of [C.signUp, C.claim, C.signIn]) expect(screen.queryByRole('link', { name })).toBeNull()
  })

  it('puts a confirmed HTTP resource problem before metadata and scopes a certificate pass', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, observations: [
      { check: 'title-presence', result: 'attention' }, { check: 'tls-certificate', result: 'passed' },
      { check: 'resource-transport', result: 'attention' },
    ] }} />)
    expect(screen.getByText(C.firstAction).parentElement).toHaveTextContent(C.checks['resource-transport'].action)
    expect(screen.getByText(C.checks['tls-certificate'].passed)).toBeVisible()
    expect(screen.getByText(C.securityScope)).toBeVisible()
    expect(screen.queryByText(/couldn’t confirm .*page resources/)).toBeNull()
  })

  it('does not infer safe resources from a verified certificate', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, observations: [
      { check: 'tls-certificate', result: 'passed' },
    ] }} />)
    expect(screen.getByText(/couldn’t confirm .*page resources/)).toBeVisible()
    expect(screen.queryByText(C.checks['resource-transport'].passed)).toBeNull()
  })

  it('lets a signed-out visitor wait for evidence without a signup prompt', () => {
    render(<SiteResultsGate initial={running} />)
    expect(screen.getByRole('heading', { name: C.running.title('example.com') })).toBeVisible()
    expect(screen.queryByRole('link', { name: C.signUp })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: C.signIn })).toHaveAttribute('href', '/sign-in?next=%2Fsites%2Fp_visitor')
    const stages = screen.getAllByRole('listitem')
    expect(stages.map(stage => stage.dataset.state)).toEqual(['done', 'active', 'pending', 'pending'])
  })

  it('keeps the check time and puts the page failure before metadata even if it arrived later', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, startedAt: '2026-12-18T10:24:00Z',
      lastActivityAt: '2026-12-18T10:27:00Z', observations: [
        { check: 'title-presence', result: 'attention' },
        { check: 'tls-certificate', result: 'passed' },
        { check: 'resource-transport', result: 'attention' },
        { check: 'page-response', result: 'attention', pageResponse: { kind: 'http_error', status: 503 } },
      ] }} />)
    expect(screen.getByText('Dec 18, 2026, 10:24 AM UTC')).toHaveAttribute('datetime', '2026-12-18T10:24:00Z')
    expect(screen.queryByText(/10:27/)).toBeNull()
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(C.pageResponse.errorTitle)
    expect(screen.getByText(C.firstAction).parentElement).toHaveTextContent(C.pageResponse.httpErrorAction)
    const secondary = screen.getByText(C.otherObservations).closest('details')!
    expect(secondary).not.toHaveAttribute('open')
    expect(secondary).toHaveTextContent(C.errorPageNote)
    expect(secondary).toHaveTextContent(C.problems['resource-transport'])
    expect(screen.queryByText(C.checks['resource-transport'].action)).toBeNull()
    expect(screen.getByText(C.checks['tls-certificate'].passed)).toBeVisible()
    expect(secondary).toHaveTextContent(C.problems['title-presence'])
    expect(screen.queryByText(C.checks['title-presence'].action)).toBeNull()
  })

  it('leads with a confirmed action failure and keeps the private report behind save', () => {
    const failure = { action: 'Get started', response: { kind: 'not_found', status: 404 } } as const
    const link = { check: 'link-failure', result: 'attention', linkFailure: failure } as const
    const view = { ...running, state: 'ready', stage: 3, observations: [
      { check: 'title-presence', result: 'attention' }, { check: 'page-response', result: 'passed' }, link,
    ] } satisfies SiteResultsGateView
    render(<SiteResultsGate initial={view} />)
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(C.linkFailure.title(failure.action))
    expect(screen.getByText(C.firstAction).parentElement).toHaveTextContent(C.linkFailure.restore)
    expect(screen.getByText(C.saveLinkNote)).toBeVisible()
    expect(screen.getByText(C.linkFailure.missing(404))).toBeVisible()
    expect(screen.queryByText(C.ready.passed)).toBeNull()
    expect(screen.queryByText(C.recheckPage)).toBeNull()
    expect(readSitePreview(view, view.siteId)).toEqual(view)
    for (const extra of [{ action: 'secret' }, { url: 'https://private.example' }, { response: { kind: 'not_found', status: 200 } }]) {
      expect(readSitePreview({ ...view, observations: [{ ...link, linkFailure: { ...failure, ...extra } }] }, view.siteId)).toBeNull()
    }
  })

  it('keeps a partial result distinct from a clean page and omits unknown timing', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3,
      observations: [{ check: 'page-response', result: 'passed' }] }} />)
    expect(document.querySelector('time')).toBeNull()
    expect(screen.queryByText(C.ready.passed)).toBeNull()
    expect(screen.getByText(/couldn’t confirm/)).toBeVisible()
  })

  it('shows recorded checks, an action, and limited coverage before signup', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...running, state: 'ready', stage: 3, limitedCoverage: true,
      observations: [{ check: 'page-response', result: 'passed' }, { check: 'title-presence', result: 'attention' }] })))
    render(<SiteResultsGate initial={running} />)
    const sample = screen.getByRole('link', { name: C.sample })
    const live = document.querySelector('[aria-live="polite"][aria-relevant="additions text"]')
    expect(live).toBeInTheDocument()
    sample.focus()
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    expect(screen.getByRole('heading', { name: C.ready.title(running.host) })).toBeVisible()
    expect(screen.getByText(C.ready.body)).toBeVisible()
    expect(screen.getByRole('link', { name: C.signUp })).toHaveAttribute('href', '/sign-up?next=%2Fsites%2Fp_visitor')
    expect(sample).toHaveFocus()
    expect(live).toContainElement(screen.getByText(C.checks['title-presence'].action))
    expect(screen.getByText(C.checks['title-presence'].action)).toBeVisible()
    expect(screen.getByText(C.checks['page-response'].passed)).toBeVisible()
    const coverage = screen.getByText('We couldn’t confirm the page description, mobile viewport, and HTTPS certificate for this page.')
    expect(coverage).toBeVisible()
    expect(live).toContainElement(coverage)
    expect(screen.queryByRole('list', { name: C.ready.title(running.host) })).not.toBeInTheDocument()
  })

  const pageResponses = [
    [{ kind: 'http_error', status: 404 }, C.pageResponse.notFound(404), C.pageResponse.notFoundAction],
    [{ kind: 'http_error', status: 503 }, C.pageResponse.httpError(503), C.pageResponse.httpErrorAction],
    [{ kind: 'missing_page' }, C.pageResponse.missingPage, C.pageResponse.notFoundAction],
    [{ kind: 'redirect_loop' }, C.pageResponse.redirectLoop, C.pageResponse.redirectLoopAction],
  ] as const

  it.each(pageResponses)('shows the observed page problem and its action before progress and signup (%j)', (pageResponse, body, action) => {
    render(<SiteResultsGate initial={{ ...running, observations: [{ check: 'page-response', result: 'attention', pageResponse }] }} />)
    expect(screen.getByText(body)).toBeVisible()
    expect(screen.getByText(C.saveNote)).toBeVisible()
    expect(screen.getByText(/within 30 days/)).toBeVisible()
    expect(screen.getAllByText(/paid plan|paid monitoring/i)).toHaveLength(1)
    const recommendation = screen.getByText(action)
    expect(recommendation).toBeVisible()
    const summary = screen.getByText(C.progressDetails)
    expect(summary.closest('details')).not.toHaveAttribute('open')
    expect(recommendation.compareDocumentPosition(summary))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(recommendation.compareDocumentPosition(screen.getByRole('link', { name: C.signUp })))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('keeps detailed progress available and restores focus when the active disclosure is removed', async () => {
    const observations = [{ check: 'page-response', result: 'passed' }] as const
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...running, state: 'ready', stage: 3, observations })))
    render(<SiteResultsGate initial={{ ...running, observations: [...observations] }} />)
    const summary = screen.getByText(C.progressDetails)
    fireEvent.click(summary)
    expect(summary.closest('details')).toHaveAttribute('open')
    expect(screen.getByRole('list', { name: C.running.title(running.host) })).toBeVisible()
    summary.focus()
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    expect(screen.queryByText(C.progressDetails)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: C.ready.title(running.host) })).toHaveFocus()
  })

  it('only accepts bounded response facts on a matching page-response observation', () => {
    const response = { check: 'page-response', result: 'attention', pageResponse: { kind: 'http_error', status: 503 } }
    const parse = (row: object) => readSitePreview({ ...running, observations: [row] }, running.siteId)
    expect(parse(response)).toMatchObject({ observations: [response] })
    expect(parse({ ...response, result: 'passed' })).toBeNull()
    expect(parse({ ...response, check: 'title-presence' })).toBeNull()
    expect(parse({ ...response, pageResponse: { ...response.pageResponse, status: 429 } })).toBeNull()
    expect(parse({ ...response, pageResponse: { ...response.pageResponse, url: 'https://example.com/?private=1' } })).toBeNull()
  })

  it('lets a signed-in visitor save an in-progress check on the same Site', () => {
    render(<SiteResultsGate initial={{ ...running, continuation: 'claim' }} />)
    expect(screen.getByRole('link', { name: C.claim })).toHaveAttribute('href', '/post-login?next=%2Fsites%2Fp_visitor')
    expect(screen.queryByRole('link', { name: C.signIn })).not.toBeInTheDocument()
  })

  it('does not stack reads while the current status request is pending, and aborts it on exit', async () => {
    let signal: AbortSignal | undefined
    const fetcher = vi.fn((_url, options) => { signal = options.signal; return new Promise<Response>(() => {}) })
    vi.stubGlobal('fetch', fetcher)
    const view = render(<SiteResultsGate initial={running} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(fetcher).toHaveBeenCalledOnce()
    view.unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('preserves the last stage through a failed read and retries without starting another check', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(Response.json({ ...running, state: 'ready', stage: 3, observations: [{ check: 'page-response', result: 'passed' }] }))
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={running} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    expect(screen.getByRole('status')).toHaveTextContent(C.disconnected)
    expect(screen.getAllByRole('listitem').map(item => item.dataset.state)).toEqual(['done', 'active', 'pending', 'pending'])
    const retry = screen.getByRole('button', { name: C.retry })
    retry.focus()
    fireEvent.click(retry)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    const heading = screen.getByRole('heading', { name: C.ready.title(running.host) })
    expect(heading).toBeVisible()
    expect(heading).toHaveFocus()
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/sites/p_visitor?scope=preview')
    expect(fetcher.mock.calls.every(([, options]) => options.method === undefined)).toBe(true)
  })

  it('keeps one status read while a manual retry is in progress', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockImplementation(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={running} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    const retry = screen.getByRole('button', { name: C.retry })
    fireEvent.click(retry)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    fireEvent.click(retry)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1]?.[1].signal.aborted).toBe(false)
  })

  it('says a queued check is waiting, with no stage running and no start time', () => {
    render(<SiteResultsGate initial={{ ...running, stage: 0, queued: true, startedAt: new Date(Date.now() - 4 * 60_000).toISOString(), lastActivityAt: new Date().toISOString() }} />)
    expect(screen.getByRole('heading', { name: C.queued.title('example.com') })).toBeVisible()
    expect(screen.getByText(C.queued.body)).toBeVisible()
    expect(screen.getAllByRole('listitem').map(item => item.dataset.state)).toEqual(['pending', 'pending', 'pending', 'pending'])
    expect(screen.getByText(C.requested(4))).toBeVisible()
    expect(screen.queryByText(C.elapsed(4))).not.toBeInTheDocument()
    expect(screen.queryByText(C.slow)).not.toBeInTheDocument()
    expect(screen.queryByText(C.lastActivity, { exact: false })).not.toBeInTheDocument()
  })

  it('shows a terminal interruption without an in-progress timeline', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'failed', stage: 1, limitedCoverage: true }} />)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.getByText(C.unavailable)).toBeVisible()
    expect(screen.getByText(C.saveFailedNote)).toBeVisible()
    expect(screen.getByRole('link', { name: C.noAccess.start })).toHaveAttribute('href', '/#analyze')
    expect(screen.queryByRole('heading', { name: C.observations })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: C.retryCheck })).not.toBeInTheDocument()
  })

  it('offers a new check first when a finished preview has no confirmed observations', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, limitedCoverage: true }} />)
    expect(screen.getByRole('heading', { name: 'No results to show for example.com' })).toBeVisible()
    expect(screen.queryByText(C.ready.body)).not.toBeInTheDocument()
    expect(screen.queryByText(C.saveNote)).not.toBeInTheDocument()
    const start = screen.getByRole('link', { name: C.noAccess.start })
    expect(start).toHaveAttribute('href', '/#analyze')
    expect(start.compareDocumentPosition(screen.getByRole('link', { name: C.signUp })))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('limits a clean preview to page basics when all required observations pass', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, observations: [
      { check: 'page-response', result: 'passed' }, { check: 'title-presence', result: 'passed' },
      { check: 'description-presence', result: 'passed' }, { check: 'viewport-presence', result: 'passed' },
      { check: 'tls-certificate', result: 'passed' }, { check: 'resource-transport', result: 'passed' },
    ] }} />)
    expect(screen.getByText(C.ready.passed)).toHaveTextContent('doesn’t confirm whether links or forms work')
    expect(screen.queryByText(C.firstAction)).toBeNull()
  })

  it('shows all confirmed preview results without inheriting a broader coverage warning', () => {
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, limitedCoverage: true, observations: [
      { check: 'page-response', result: 'passed' }, { check: 'title-presence', result: 'attention' },
      { check: 'description-presence', result: 'passed' }, { check: 'viewport-presence', result: 'passed' },
      { check: 'tls-certificate', result: 'passed' }, { check: 'resource-transport', result: 'passed' },
    ] }} />)
    expect(screen.getByRole('heading', { name: C.observations })).toBeVisible()
    expect(screen.queryByText(/couldn’t confirm the|coverage was limited/i)).not.toBeInTheDocument()
  })

  it.each([false, true])('confirms a retry on the same Site when the POST response was lost = %s', async lost => {
    const admission = { status: 'QUEUED', auditId: 'retry-audit', siteId: running.siteId, reused: false }
    const fetcher = vi.fn()
    if (lost) fetcher.mockRejectedValueOnce(new Error('Connection interrupted'))
    else fetcher.mockResolvedValueOnce(Response.json(admission))
    fetcher.mockResolvedValueOnce(Response.json({ ...running, stage: 0, queued: true }))
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={{ ...running, state: 'failed', stage: 0, limitedCoverage: true, retryAuditId: 'initial-audit' }} />)
    const button = screen.getByRole('button', { name: C.retryCheck })
    fireEvent.click(button)
    fireEvent.click(button)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenNthCalledWith(1, '/api/reports/initial-audit/retry', expect.objectContaining({ method: 'POST' }))
    expect(fetcher).toHaveBeenNthCalledWith(2, '/api/sites/p_visitor?scope=preview', expect.not.objectContaining({ method: 'POST' }))
    expect(screen.getByRole('heading', { name: C.queued.title(running.host) })).toHaveFocus()
    expect(screen.queryByRole('link', { name: C.signUp })).not.toBeInTheDocument()
  })

  it('offers an immediate route to start a check when the server reports missing evidence', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={{ ...running, state: 'unavailable', stage: 0 }} />)
    expect(screen.getByRole('heading', { name: C.noAccess.title })).toBeVisible()
    expect(screen.getByRole('link', { name: C.noAccess.start })).toHaveAttribute('href', '/#analyze')
    expect(screen.getByRole('link', { name: C.noAccess.saved })).toHaveAttribute('href', '/sign-in?next=%2Fdashboard')
    expect(screen.queryByRole('link', { name: C.signUp })).not.toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('offers a direct recheck after a recorded page error and shows fresh evidence on the same preview', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ status: 'QUEUED', auditId: 'next-check', siteId: running.siteId, reused: false }))
      .mockResolvedValueOnce(Response.json({ ...running, stage: 0, queued: true }))
      .mockResolvedValueOnce(Response.json({ ...running, state: 'ready', stage: 3,
        observations: [{ check: 'page-response', result: 'passed', pageResponse: { kind: 'success', status: 200 } }] }))
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={{ ...running, state: 'ready', stage: 3, retryAuditId: 'first-check',
      observations: [{ check: 'page-response', result: 'attention', pageResponse: { kind: 'http_error', status: 503 } }] }} />)
    expect(screen.getByText(C.pageResponse.httpError(503))).toBeVisible()
    const recheck = screen.getByRole('button', { name: C.recheckPage })
    expect(recheck.compareDocumentPosition(screen.getByRole('link', { name: C.signUp }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    recheck.focus()
    fireEvent.click(recheck)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(screen.getByRole('heading', { name: C.queued.title(running.host) })).toHaveFocus()
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    expect(fetcher).toHaveBeenNthCalledWith(1, '/api/reports/first-check/retry', expect.objectContaining({ method: 'POST' }))
    expect(screen.getByText(C.pageResponse.success(200))).toBeVisible()
    expect(screen.queryByText(C.pageResponse.httpError(503))).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: C.recheckPage })).not.toBeInTheDocument()
  })

  it('keeps the visitor’s new focus when a recheck finishes admitting in the background', async () => {
    let admitted!: (value: Response) => void
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { admitted = resolve }))
      .mockResolvedValueOnce(Response.json({ ...running, stage: 0, queued: true }))
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={{ ...running, state: 'failed', stage: 0, retryAuditId: 'first-check' }} />)
    const recheck = screen.getByRole('button', { name: C.retryCheck })
    recheck.focus()
    fireEvent.click(recheck)
    const sample = screen.getByRole('link', { name: C.sample })
    sample.focus()
    await act(async () => {
      admitted(Response.json({ status: 'QUEUED', auditId: 'new-check', siteId: running.siteId, reused: false }))
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(screen.getByRole('heading', { name: C.queued.title(running.host) })).toBeVisible()
    expect(sample).toHaveFocus()
  })

  it('retires retained observations and stops polling when access is refused', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ code: 'HTTP_404' }, { status: 404 }))
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={{ ...running, observations: [{ check: 'page-response', result: 'passed' }] }} />)
    expect(screen.getByText(C.checks['page-response'].passed)).toBeVisible()
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(screen.getByRole('heading', { name: C.noAccess.title })).toBeVisible()
    expect(screen.queryByText(C.checks['page-response'].passed)).not.toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('keeps the last confirmed observations when a refresh has an invalid observation', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...running, state: 'ready', stage: 3,
      observations: [{ check: 'unrecognized', result: 'passed' }] }))
    vi.stubGlobal('fetch', fetcher)
    render(<SiteResultsGate initial={{ ...running, observations: [{ check: 'page-response', result: 'passed' }] }} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    expect(screen.getByRole('status')).toHaveTextContent(C.disconnected)
    expect(screen.getByText(C.checks['page-response'].passed)).toBeVisible()
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('suspends status reads in hidden tabs and checks the same Site when visible again', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...running, state: 'ready', stage: 3, observations: [{ check: 'page-response', result: 'passed' }] }))
    vi.stubGlobal('fetch', fetcher)
    try {
      render(<SiteResultsGate initial={running} />)
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
      expect(fetcher).not.toHaveBeenCalled()
      visibility.mockReturnValue('visible')
      fireEvent(document, new Event('visibilitychange'))
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(fetcher).toHaveBeenCalledOnce()
      expect(screen.getByRole('heading', { name: C.ready.title(running.host) })).toBeVisible()
    } finally { visibility.mockRestore() }
  })

  it('recognizes only the ownership signal for the requested Site', () => {
    expect(readSitePreview({ kind: 'site_owned', siteId: running.siteId }, running.siteId)).toEqual({ kind: 'site_owned', siteId: running.siteId })
    expect(readSitePreview({ kind: 'site_owned', siteId: 'another-site' }, running.siteId)).toBeNull()
    expect(readSitePreview({ site: { siteId: running.siteId } }, running.siteId)).toBeNull()
    expect(readSitePreview({ ...running, state: 'ready', stage: 1 }, running.siteId)).toBeNull()
  })

  it('rejects another Site’s status and explains a long wait without making up results', async () => {
    const now = new Date().toISOString()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...running, siteId: 'another-site', state: 'ready' })))
    render(<SiteResultsGate initial={{ ...running, startedAt: new Date(Date.now() - 5 * 60_000).toISOString(), lastActivityAt: now }} />)
    expect(screen.getByText(C.slow)).toBeVisible()
    expect(screen.getByText(C.elapsed(5))).toBeVisible()
    await act(async () => { await vi.advanceTimersByTimeAsync(SITE_RESULTS_GATE_POLL_MS) })
    expect(screen.getByRole('status')).toHaveTextContent(C.disconnected)
    expect(screen.queryByRole('heading', { name: C.ready.title(running.host) })).not.toBeInTheDocument()
  })
})

it('returns a signed-out visitor to the saved check without offering a second claim', () => {
  render(<SiteResultsGate initial={{ ...running, state: 'saved', stage: 0 }} />)
  expect(screen.getByRole('link', { name: C.saved.action })).toHaveAttribute('href', '/sign-in?next=%2Fsites%2Fp_visitor')
  expect(screen.queryByRole('link', { name: C.signUp })).not.toBeInTheDocument()
  expect(screen.queryByText(C.saveEmptyNote)).not.toBeInTheDocument()
})

describe('page response comparison', () => {
  const previousPage = { startedAt: '2026-12-18T10:24:01Z', response: { kind: 'http_error', status: 503 } } as const
  const retry = { ...running, state: 'ready', stage: 3, previousPage, startedAt: '2026-12-18T10:24:48Z' } as const

  it('dates both checks to the second and preserves outstanding findings after a successful response', () => {
    render(<SiteResultsGate initial={{ ...retry, observations: [
      { check: 'page-response', result: 'passed', pageResponse: { kind: 'success', status: 200 } },
      { check: 'title-presence', result: 'attention' },
    ] }} />)
    expect(screen.getByRole('heading', { name: C.comparison.recovered })).toBeVisible()
    expect(screen.getByText('Server error · HTTP 503')).toBeVisible()
    expect(screen.getByText('Success · HTTP 200')).toBeVisible()
    expect(screen.getByText(/10:24:01 AM UTC/)).toHaveAttribute('datetime', previousPage.startedAt)
    expect(screen.getByText(/10:24:48 AM UTC/)).toHaveAttribute('datetime', retry.startedAt)
    expect(screen.getByText(C.checks['title-presence'].action)).toBeVisible()
    expect(screen.queryByText(C.ready.passed)).toBeNull()
    expect(document.querySelectorAll('time')).toHaveLength(2)
  })

  it('explains the new failure when the response changes', () => {
    render(<SiteResultsGate initial={{ ...retry, observations: [
      { check: 'page-response', result: 'attention', pageResponse: { kind: 'redirect_loop' } },
    ] }} />)
    expect(screen.getByText(C.comparison.repeated)).toBeVisible()
    expect(screen.getByText(C.pageResponse.redirectLoopAction)).toBeVisible()
    expect(screen.queryByText(C.pageResponse.httpErrorAction)).toBeNull()
  })

  it.each(['passed', 'attention'] as const)('keeps a %s observation without inferring a comparable HTTP response', result => {
    render(<SiteResultsGate initial={{ ...retry, observations: [{ check: 'page-response', result }] }} />)
    expect(screen.getByText(C.comparison.unconfirmed)).toBeVisible()
    expect(screen.getByText(result === 'passed' ? C.comparison.passedWithoutStatus : C.comparison.failedWithoutStatus)).toBeVisible()
    expect(screen.queryByText(C.comparison.recovered)).toBeNull()
    expect(screen.queryByText(C.comparison.unknown)).toBeNull()
  })

  it('shows a missing response once when the recheck recorded only metadata', () => {
    render(<SiteResultsGate initial={{ ...retry, observations: [
      { check: 'title-presence', result: 'passed' }, { check: 'description-presence', result: 'passed' },
      { check: 'viewport-presence', result: 'passed' },
    ] }} />)
    expect(screen.getByText(C.comparison.unknown)).toBeVisible()
    expect(screen.queryByText(/couldn’t confirm the page response/)).toBeNull()
  })

  it('does not infer recovery from an absent response', () => {
    render(<SiteResultsGate initial={{ ...retry, observations: [] }} />)
    expect(screen.getByText(C.comparison.unconfirmed)).toBeVisible()
    expect(screen.queryByText(C.comparison.recovered)).toBeNull()
  })

  it('rejects out-of-order, unrelated, overexposed and nonterminal comparisons', () => {
    const parse = (fields: object) => readSitePreview({ ...retry, ...fields }, retry.siteId)
    expect(parse({})).toEqual(retry)
    expect(parse({ startedAt: previousPage.startedAt })).toBeNull()
    expect(parse({ startedAt: null })).toBeNull()
    expect(parse({ previousPage: { ...previousPage, url: 'https://private.example/' } })).toBeNull()
    expect(parse({ previousPage: { ...previousPage, response: { kind: 'success', status: 200 } } })).toBeNull()
    for (const state of ['running', 'unavailable', 'saved']) expect(parse({ state })).toBeNull()
  })
})
