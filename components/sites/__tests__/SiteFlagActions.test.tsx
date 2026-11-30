import { siteFlagFixture, siteViewFixture } from '@/lib/sites/__tests__/site-view-fixture'
import type { SiteHomeView } from '@/lib/sites/application/queries'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { SiteResourceUpdate } from '@/hooks/useSiteResource'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { SiteFlagActions } from '../SiteFlagActions'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { readVerificationIntent, completeVerificationIntent } from '@/lib/sites/client-verification-intent'

function copyResponse(prompt: string) {
  return vi.fn(async (_url, options) => ({ ok: true, json: async () => JSON.parse(options!.body as string).action === 'prepare'
    ? { ok: true, prompt, sourceFlagId: 'flag-1', promptHash: 'a'.repeat(64) }
    : { ok: true, prompt, handoff: { flagId: 'flag-1', action: 'HANDOFF_COPIED', improvementId: 'improvement-1', sourceReviewId: 'audit-1' } } }))
}

const refresh = vi.fn()
const resource = vi.hoisted(() => ({ view: null as SiteHomeView | null, update: undefined as ((update: SiteResourceUpdate) => void) | undefined, refresh: vi.fn() }))
vi.mock('@/hooks/useSiteResource', () => ({ useSiteResource: (_siteId: string, initial: unknown, update?: (update: SiteResourceUpdate) => void) => {
  resource.update = update
  return { view: resource.view ?? initial, refresh: resource.refresh, disconnected: false }
} }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
}))

describe('SiteFlagActions', () => {
  const scheduledRun: SiteHomeView['activeRuns'][number] = {
    id: 'watch-run', auditId: 'watch-audit', scope: 'SITE', targetLabel: null, trigger: 'SCHEDULED',
    status: 'RUNNING', requestedAt: '2026-11-09T12:00:00Z', progress: 25,
  }

  it('keeps the verification draft available while a recorded Site check owns admission', () => {
    const initial = siteViewFixture()
    initial.activeRuns = [scheduledRun]
    const props = { repairGuidance: 'pending' as const, initial, siteId: 'p_site', flagId: 'flag-1' }
    const rendered = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    const dialog = within(screen.getByRole('dialog'))
    const note = dialog.getByRole('textbox')
    fireEvent.change(note, { target: { value: 'Published the button label.' } })
    expect(dialog.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeDisabled()
    expect(dialog.getByRole('status')).toHaveTextContent(SITE_ACTION_COPY.verificationBlockedByRun)
    resource.view = { ...initial, activeRuns: [] }
    rendered.rerender(<SiteFlagActions {...props} />)
    expect(dialog.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    expect(note).toHaveValue('Published the button label.')
  })

  it('lets the server reclaim an interrupted run when verification is requested', () => {
    const initial = siteViewFixture()
    initial.activeRuns = [{ ...scheduledRun, status: 'INTERRUPTED' }]
    render(<SiteFlagActions repairGuidance="pending" initial={initial} siteId="p_site" flagId="flag-1" />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    expect(dialog.queryByText(SITE_ACTION_COPY.verificationBlockedByRun)).not.toBeInTheDocument()
  })

  it('refreshes after a run admission conflict and retries the original declaration', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ code: 'SITE_RUN_IN_PROGRESS', message: 'Another Site run is already in progress' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ok: true, accepted: true, siteId: 'p_site', flagId: 'flag-1', verificationAuditId: 'verification',
        runId: 'run', runRequestId: 'run', attemptId: 'attempt', parentAuditId: 'original', expectedBehavior: null }))
    vi.stubGlobal('fetch', fetchMock)
    const initial = siteViewFixture()
    const props = { repairGuidance: 'pending' as const, initial, siteId: 'p_site', flagId: 'flag-1' }
    const rendered = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    const dialog = within(screen.getByRole('dialog'))
    const note = dialog.getByRole('textbox')
    fireEvent.change(note, { target: { value: 'Published the button label.' } })
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })) })
    expect(resource.refresh).toHaveBeenCalledOnce()
    expect(dialog.getByRole('alert')).toHaveTextContent(SITE_ACTION_COPY.verificationRetry)
    resource.view = { ...initial, activeRuns: [scheduledRun] }
    rendered.rerender(<SiteFlagActions {...props} />)
    expect(dialog.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeDisabled()
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
    resource.view = { ...initial, activeRuns: [] }
    rendered.rerender(<SiteFlagActions {...props} />)
    expect(note).toHaveValue('Published the button label.')
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ body: fetchMock.mock.calls[0][1].body, headers: fetchMock.mock.calls[0][1].headers })
    expect(screen.getByText(SITE_BOARD_COPY.verificationStarted)).toBeVisible()
  })

  it('keeps a recorded verification pending when the Site summary still predates it', () => {
    const initial = siteViewFixture()
    initial.flags = [siteFlagFixture({ repairGuidance: 'pending', verificationState: 'unverified' })]
    render(<SiteFlagActions repairGuidance="pending" initial={initial} siteId="p_site" flagId="flag-1" verifying />)
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifying })).toBeDisabled()
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.verifyFix })).not.toBeInTheDocument()
  })

  it('waits for the exact repair check even when Timeline shows it as completed or omits it', async () => {
    const auditId = 'exact-settlement-audit'
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ ok: true, accepted: true,
      siteId: 'p_site', flagId: 'flag-1', verificationAuditId: auditId, runId: 'run', runRequestId: 'run',
      attemptId: 'attempt', parentAuditId: 'original', expectedBehavior: null }))
      .mockResolvedValueOnce(Response.json({ auditId, verifying: true }))
      .mockResolvedValueOnce(Response.json({ auditId, verifying: false }))
    vi.stubGlobal('fetch', fetchMock)
    const initial = siteViewFixture()
    const onVerificationSettled = vi.fn().mockResolvedValue(undefined)
    const props = { repairGuidance: 'pending' as const, initial, siteId: 'p_site', flagId: 'flag-1', compact: true, onVerificationSettled }
    const rendered = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix })) })
    resource.view = { ...initial, monitoringHistory: [{ id: auditId, status: 'COMPLETED',
      executionState: 'COMPLETED', completionState: 'PARTIAL', flagCount: 0, checkedAt: '2026-11-09T12:00:00.000Z' }] }
    rendered.rerender(<SiteFlagActions {...props} />)
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifying })).toBeDisabled()
    const finalize = { type: 'projection', notice: { auditId, version: 1, kind: 'finalize',
      state: 'COMPLETED', taskId: 'finalize', observationReference: null } } as const
    await act(async () => resource.update?.({ ...finalize, notice: { ...finalize.notice, auditId: 'other' } }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => resource.update?.(finalize))
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifying })).toBeDisabled()
    resource.view = { ...initial, monitoringHistory: [] }
    rendered.rerender(<SiteFlagActions {...props} />)
    await act(async () => resource.update?.({ type: 'reconnected' }))
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    expect(onVerificationSettled).toHaveBeenCalledOnce()
    expect(screen.queryByText(SITE_BOARD_COPY.verificationStarted)).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/sites/p_site/flags/flag-1?verification=${auditId}`, expect.objectContaining({ cache: 'no-store' }))
  })

  it('rechecks an already admitted historical repair when there is no live notice', async () => {
    const auditId = 'retained-active-verification'
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ auditId, verifying: false }))
    vi.stubGlobal('fetch', fetchMock)
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="retained-flag"
      initialVerificationAuditId={auditId} verifying />)
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifying })).toBeDisabled()
    expect(await screen.findByRole('button', { name: SITE_BOARD_COPY.verifyFix }, { timeout: 4500 })).toBeEnabled()
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(`/api/sites/p_site/flags/retained-flag?verification=${auditId}`, expect.anything())
    expect(refresh).toHaveBeenCalledOnce()
  })

  it.each([false, true])('lets customers refresh an exact finished result without starting a second check (compact: %s)', async compact => {
    const auditId = `result-read-failure-${compact}`
    const failure = new Error('Connection interrupted')
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ auditId, verifying: false }))
    vi.stubGlobal('fetch', fetchMock)
    const loadDetail = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined)
    if (!compact) resource.refresh.mockRejectedValueOnce(failure)
    render(<SiteFlagActions compact={compact} repairGuidance="pending" initial={siteViewFixture()} siteId="p_site" flagId="flag-1"
      initialVerificationAuditId={auditId} verifying onVerificationSettled={compact ? loadDetail : undefined} />)

    await act(async () => resource.update?.({ type: 'reconnected' }))
    expect(screen.getByRole('button', { name: SITE_ACTION_COPY.verificationResult.finished })).toBeDisabled()
    expect(screen.getByText(SITE_ACTION_COPY.verificationResult.unavailable)).toBeVisible()
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.verifyFix })).not.toBeInTheDocument()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: SITE_ACTION_COPY.verificationResult.refresh })))
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    expect(screen.queryByText(SITE_ACTION_COPY.verificationResult.unavailable)).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(`/api/sites/p_site/flags/flag-1?verification=${auditId}`, expect.not.objectContaining({ method: 'POST' }))
    expect(resource.refresh).toHaveBeenCalledTimes(2)
    expect(loadDetail).toHaveBeenCalledTimes(compact ? 2 : 0)
    expect(refresh).toHaveBeenCalledTimes(compact ? 0 : 1)
  })

  it.each([false, true])('follows verification started in another session without losing the open declaration (compact: %s)', compact => {
    vi.stubGlobal('fetch', vi.fn())
    const initial = siteViewFixture()
    initial.flags = [siteFlagFixture({ repairGuidance: 'pending' })]
    const props = { compact, repairGuidance: 'pending' as const, initial, siteId: 'p_site', flagId: 'flag-1' }
    const rendered = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    const note = within(screen.getByRole('dialog')).getByRole('textbox')
    fireEvent.change(note, { target: { value: 'Keep my publication note.' } })
    resource.view = { ...initial, flags: [{ ...initial.flags[0], verificationState: 'verifying' }] }
    rendered.rerender(<SiteFlagActions {...props} />)
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifying })).toBeDisabled()
    expect(note).toHaveValue('Keep my publication note.')
    resource.view = { ...initial, flags: [{ ...initial.flags[0], verificationState: 'still_open' }] }
    rendered.rerender(<SiteFlagActions {...props} />)
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    expect(note).toHaveValue('Keep my publication note.')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('retires a confirmed declaration before a slow follow-up read even if the Flag closes', async () => {
    let finishRefresh!: () => void
    resource.refresh.mockImplementationOnce(() => new Promise<void>(resolve => { finishRefresh = resolve }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ok: true, accepted: true,
      siteId: 'p_site', flagId: 'flag-1', verificationAuditId: 'verification', runId: 'run', runRequestId: 'run',
      attemptId: 'attempt', parentAuditId: 'original', expectedBehavior: null })))
    const props = { repairGuidance: 'pending' as const, initial: siteViewFixture(), siteId: 'p_site', flagId: 'flag-1' }
    const first = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), { target: { value: 'Published the first repair.' } })
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix })) })
    expect(screen.getByText(SITE_BOARD_COPY.verificationStarted)).toBeVisible()
    expect(resource.refresh).toHaveBeenCalledOnce()
    first.unmount()
    render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('')
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).not.toHaveAttribute('readonly')
    await act(async () => { finishRefresh() })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('restores the submitted declaration after the Flag closes and retries it without changing the request', async () => {
    let finish!: (response: Response) => void
    const accepted = { ok: true, accepted: true, siteId: 'p_site', flagId: 'flag-1',
      verificationAuditId: 'verification', runId: 'run', runRequestId: 'run', attemptId: 'attempt',
      parentAuditId: 'original', expectedBehavior: 'The recorded control has a name.' }
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
      .mockResolvedValueOnce(Response.json(accepted))
    vi.stubGlobal('fetch', fetcher)
    const props = { repairGuidance: 'pending' as const, initial: siteViewFixture(), siteId: 'p_site', flagId: 'flag-1' }
    const first = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), { target: { value: 'Published the original contact repair.' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    first.unmount()
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true)
    await act(async () => { finish(Response.json(accepted)) })
    const reopened = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    const note = within(screen.getByRole('dialog')).getByRole('textbox')
    expect(note).toHaveValue('Published the original contact repair.')
    expect(note).toHaveAttribute('readonly')
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix })) })
    expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[0][1].body)
    expect(fetcher.mock.calls[1][1].headers['Idempotency-Key']).toBe(fetcher.mock.calls[0][1].headers['Idempotency-Key'])
    expect(screen.getByText(SITE_BOARD_COPY.verificationStarted)).toBeVisible()
    reopened.unmount()
    render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('')
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).not.toHaveAttribute('readonly')
  })

  it.each(['site', 'flag', 'reference', 'source'] as const)('retires the verification draft when the selected %s changes', change => {
    const props = { repairGuidance: 'pending' as const, initial: siteViewFixture(), siteId: 'p_site', flagId: 'flag-1',
      referenceFlagId: 'incident-1', sourceAuditId: 'original-audit' }
    const rendered = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), { target: { value: 'A note for the first repair.' } })
    const next = { ...props, ...(change === 'site' ? { siteId: 'other-site' } : change === 'flag' ? { flagId: 'other-flag' }
      : change === 'reference' ? { referenceFlagId: 'displayed-capture' } : { sourceAuditId: 'later-audit' }) }
    rendered.rerender(<SiteFlagActions {...next} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('')
  })

  it.each(['flag', 'owner'] as const)('retires a command after a %s change without letting its late receipt refresh the new selection or consume the original retry key', async change => {
    let finish!: (response: Response) => void
    const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
      .mockResolvedValueOnce(Response.json({ ok: true, accepted: true, siteId: 'p_site', flagId: 'flag-1',
        verificationAuditId: 'verification', runId: 'run', runRequestId: 'run', attemptId: 'attempt',
        parentAuditId: 'original', expectedBehavior: 'The recorded control has a name.' }))
    vi.stubGlobal('fetch', fetch)
    const props = { repairGuidance: 'pending' as const, initial: siteViewFixture(), siteId: 'p_site', flagId: 'flag-1' }
    const rendered = render(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), { target: { value: 'Published the original button label.' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    const key = fetch.mock.calls[0][1].headers['Idempotency-Key']
    rendered.rerender(<SiteFlagActions {...props} {...(change === 'flag' ? { flagId: 'flag-2' }
      : { initial: { ...props.initial, site: { ...props.initial.site, userId: 'another-owner' } } })} />)
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('')
    await act(async () => { finish(Response.json({ ok: true, accepted: true, siteId: 'p_site', flagId: 'flag-1',
      verificationAuditId: 'late-verification', runId: 'late-run', runRequestId: 'late-run', attemptId: 'late-attempt',
      parentAuditId: 'original', expectedBehavior: null })) })
    expect(refresh).not.toHaveBeenCalled()
    expect(screen.queryByText(SITE_BOARD_COPY.verificationStarted)).not.toBeInTheDocument()
    rendered.rerender(<SiteFlagActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Published the original button label.')
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveAttribute('readonly')
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix })) })
    expect(fetch.mock.calls[1][1].headers['Idempotency-Key']).toBe(key)
    expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body)
    expect(screen.getByText(SITE_BOARD_COPY.verificationStarted)).toBeVisible()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('releases an interrupted verification for retry with its note and original request key intact', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockResolvedValueOnce(Response.json({ ok: true, accepted: true, siteId: 'p_site', flagId: 'flag-1',
        verificationAuditId: 'verification', runId: 'run', runRequestId: 'run', attemptId: 'attempt',
        parentAuditId: 'original', expectedBehavior: 'The recorded control has a name.' }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<SiteFlagActions repairGuidance="pending" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
      fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Published the button label.' } })
      fireEvent.click(within(dialog).getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
      expect(within(dialog).getByRole('alert')).toHaveTextContent(SITE_ACTION_COPY.interrupted)
      expect(within(dialog).getByRole('textbox')).toHaveValue('Published the button label.')
      expect(within(dialog).getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
      expect(screen.queryByText(SITE_BOARD_COPY.verificationStarted)).not.toBeInTheDocument()
      await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: SITE_BOARD_COPY.verifyFix })) })
      expect(screen.getByText(SITE_BOARD_COPY.verificationStarted)).toBeVisible()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock.mock.calls[1][1]).toEqual(expect.objectContaining({
        body: JSON.stringify({ changeSummary: 'Published the button label.' }),
        headers: expect.objectContaining({ 'Idempotency-Key': fetchMock.mock.calls[0][1].headers['Idempotency-Key'] }),
      }))
    } finally { vi.useRealTimers() }
  })
  it.each([false, true])('preserves recovery after a pending verification dialog closes (compact: %s)', async compact => {
    const previousHref = window.location.href
    window.history.replaceState(null, '', '/sites/p_site?view=pages&flag=flag-1')
    let respond!: (response: Response) => void
    const response = new Promise<Response>(resolve => { respond = resolve })
    const fetchMock = vi.fn(() => response)
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<SiteFlagActions compact={compact} repairGuidance="pending" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
      fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Published the button label.' } })
      fireEvent.click(within(dialog).getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
      fireEvent.click(within(dialog).getByRole('button', { name: SITE_ACTION_COPY.cancel }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await act(async () => { respond(Response.json({ message: 'Your session has expired.' }, { status: 401 })) })
      expect(await screen.findByRole('alert')).toHaveTextContent('Your session has expired.')
      const signIn = screen.getByRole('link', { name: SITE_ACTION_COPY.signInAction })
      expect(new URL(signIn.getAttribute('href')!, window.location.origin).searchParams.get('next')).toBe('/sites/p_site?view=pages&flag=flag-1')
      expect(screen.queryByText(SITE_BOARD_COPY.verificationStarted)).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
      expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Published the button label.')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally { window.history.replaceState(null, '', previousHref) }
  })
  it('copies and verifies the selected incident while retaining its source-specific guidance', async () => {
    const fetchMock = copyResponse('Task for the selected incident')
    vi.stubGlobal('fetch', fetchMock)
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" referenceFlagId="incident-1" />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt, exact: true }))
    await act(async () => {})
    expect(fetchMock.mock.calls[0][0]).toBe('/api/sites/p_site/flags/incident-1/fix')
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix, exact: true }))
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), { target: { value: 'Named the existing control' } })
    fetchMock.mockImplementationOnce(async () => ({ ok: true, json: async () => ({ ok: true, accepted: true,
      siteId: 'p_site', flagId: 'incident-1', verificationAuditId: 'verification', runId: 'run', runRequestId: 'run',
      attemptId: 'attempt', parentAuditId: 'original', expectedBehavior: 'The recorded controls have names' }) }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SITE_BOARD_COPY.verifyFix, exact: true }))
    await act(async () => {})
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe('/api/sites/p_site/flags/incident-1/verify')
    expect(screen.getByText(SITE_BOARD_COPY.verificationStarted)).toBeVisible()
  })
  it.each(['pending', 'unavailable'] as const)('keeps compact %s guidance concise while preserving verification', repairGuidance => {
    render(<SiteFlagActions compact repairGuidance={repairGuidance} initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    expect(screen.getByText(SITE_ACTION_COPY.repairGuidance[repairGuidance])).toBeVisible()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.copyPrompt })).not.toBeInTheDocument()
  })
  it.each(['COMPLETED', 'BLOCKED', 'EXHAUSTED'])('refreshes pending historical guidance from its own %s prescription notice', state => {
    const initial = siteViewFixture()
    render(<SiteFlagActions repairGuidance="pending" sourceAuditId="original-audit" initial={initial} siteId="p_site" flagId="historical-flag" />)
    const notice = { version: 1 as const, auditId: 'original-audit', kind: 'prescription', state, taskId: 'prescription-task', observationReference: null }
    for (const unrelated of [{ ...notice, auditId: 'newer-audit' }, { ...notice, kind: 'browser' }, { ...notice, state: 'RUNNING' }])
      act(() => resource.update?.({ type: 'projection', notice: unrelated }))
    expect(refresh).not.toHaveBeenCalled()
    act(() => resource.update?.({ type: 'projection', notice }))
    expect(refresh).toHaveBeenCalledTimes(1)
    act(() => resource.update?.({ type: 'projection', notice }))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(screen.getByText(SITE_ACTION_COPY.repairGuidance.pending)).toBeVisible()
  })

  it('catches up historical guidance after reconnect without borrowing another occurrence', () => {
    const initial = siteViewFixture()
    initial.flags = [siteFlagFixture({ repairGuidance: 'ready', sourceFlagId: 'another-source' })]
    const rendered = render(<SiteFlagActions repairGuidance="pending" sourceAuditId="original-audit" initial={initial} siteId="p_site" flagId="historical-flag" />)
    act(() => resource.update?.({ type: 'reconnected' }))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.copyPrompt })).not.toBeInTheDocument()
    rendered.rerender(<SiteFlagActions repairGuidance="ready" sourceAuditId="original-audit" initial={initial} siteId="p_site" flagId="historical-flag" />)
    act(() => resource.update?.({ type: 'reconnected' }))
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it.each(['ready', 'unavailable'] as const)('publishes %s guidance automatically from the same source finding', repairGuidance => {
    const initial = siteViewFixture()
    initial.flags = [siteFlagFixture({ repairGuidance: 'pending' })]
    const rendered = render(<SiteFlagActions repairGuidance="pending" initial={initial} siteId="p_site" flagId="flag-1" />)
    resource.view = { ...initial, flags: [siteFlagFixture({ repairGuidance, fix: repairGuidance === 'ready' ? 'Restore the label.' : '' })] }
    rendered.rerender(<SiteFlagActions repairGuidance="pending" initial={initial} siteId="p_site" flagId="flag-1" />)
    expect(repairGuidance === 'ready' ? screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt })
      : screen.getByRole('link', { name: SITE_ACTION_COPY.repairGuidance.overview })).toBeVisible()
    expect(refresh).toHaveBeenCalledTimes(1)
    rendered.rerender(<SiteFlagActions repairGuidance="pending" initial={initial} siteId="p_site" flagId="flag-1" />)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('does not borrow readiness from another source occurrence of the same incident', () => {
    const initial = siteViewFixture()
    initial.flags = [siteFlagFixture({ id: 'flag-1', sourceFlagId: 'another-source', improvementId: 'flag-1', repairGuidance: 'ready' })]
    render(<SiteFlagActions repairGuidance="pending" initial={initial} siteId="p_site" flagId="flag-1" />)
    expect(screen.getByText(SITE_ACTION_COPY.repairGuidance.pending)).toBeVisible()
    expect(refresh).not.toHaveBeenCalled()
  })

  it('refreshes a changed explanation once while preserving an open verification draft', () => {
    const initial = siteViewFixture()
    initial.flags = [siteFlagFixture({ repairGuidance: 'ready', fix: 'Original guidance.' })]
    const rendered = render(<SiteFlagActions repairGuidance="ready" initialFix="Original guidance." initial={initial} siteId="p_site" flagId="flag-1" />)
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), { target: { value: 'My unfinished verification note' } })
    resource.view = { ...initial, flags: [siteFlagFixture({ repairGuidance: 'ready', fix: 'Updated guidance for the original button.' })] }
    rendered.rerender(<SiteFlagActions repairGuidance="ready" initialFix="Original guidance." initial={initial} siteId="p_site" flagId="flag-1" />)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('My unfinished verification note')
    rendered.rerender(<SiteFlagActions repairGuidance="ready" initialFix="Updated guidance for the original button." initial={initial} siteId="p_site" flagId="flag-1" />)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it.each(['pending', 'unavailable'] as const)('explains %s repair guidance without offering a copied handoff', async repairGuidance => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<SiteFlagActions repairGuidance={repairGuidance} initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.copyPrompt })).not.toBeInTheDocument()
    expect(screen.getByText(SITE_ACTION_COPY.repairGuidance[repairGuidance])).toBeVisible()
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeEnabled()
    if (repairGuidance === 'pending') {
      fireEvent.click(screen.getByRole('button', { name: SITE_ACTION_COPY.repairGuidance.refresh }))
      expect(refresh).toHaveBeenCalledTimes(1)
    } else expect(screen.getByRole('link', { name: SITE_ACTION_COPY.repairGuidance.overview })).toHaveAttribute('href', '/sites/p_site')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['ready', 'unavailable'] as const)('restores keyboard focus when the requested guidance refresh becomes %s', repairGuidance => {
    const view = render(<SiteFlagActions repairGuidance="pending" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    const refreshGuidance = screen.getByRole('button', { name: SITE_ACTION_COPY.repairGuidance.refresh })
    refreshGuidance.focus()
    fireEvent.click(refreshGuidance)
    view.rerender(<SiteFlagActions repairGuidance={repairGuidance} initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    expect(repairGuidance === 'ready' ? screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt })
      : screen.getByRole('link', { name: SITE_ACTION_COPY.repairGuidance.overview })).toHaveFocus()
  })

  it('groups applying and checking a fix and submits one scoped check with the optional change summary', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202, json: async () => ({
      ok: true, accepted: true, runRequestId: 'run-1', runId: 'run-1', verificationAuditId: 'audit-1',
      siteId: 'p_site', flagId: 'flag-1', attemptId: 'attempt-1', parentAuditId: 'parent-1', expectedBehavior: 'The product appears in the cart',
    }) })
    vi.stubGlobal('fetch', fetchMock)
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    expect(screen.getByRole('heading', { name: SITE_BOARD_COPY.fixStep })).toBeVisible()
    expect(screen.getByRole('heading', { name: SITE_BOARD_COPY.verifyStep })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Recheck' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Updated the cart handler' } })
    const check = within(dialog).getByRole('button', { name: 'Recheck' })
    fireEvent.click(check)
    fireEvent.click(check)
    expect(await screen.findByText(SITE_BOARD_COPY.verificationStarted)).toBeVisible()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/sites/p_site/flags/flag-1/verify', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ changeSummary: 'Updated the cart handler' }),
      headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
    }))
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  })

  afterEach(() => {
    for (const key of Object.keys(sessionStorage).filter(key => key.startsWith('fixflags:verification:'))) {
      const saved = JSON.parse(sessionStorage.getItem(key)!)
      const intent = readVerificationIntent(saved.selection, saved.flagId)
      if (intent) completeVerificationIntent(saved.selection, intent)
    }
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    resource.view = null
    resource.update = undefined
    resource.refresh.mockReset().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    })
  })

  it('keeps modal actions compact while preserving the full prompt and verification dialog', async () => {
    vi.stubGlobal('fetch', copyResponse('Canonical task with recorded evidence.'))
    render(<SiteFlagActions compact repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    expect(screen.queryByRole('heading', { name: SITE_BOARD_COPY.fixStep })).not.toBeInTheDocument()
    const preview = await screen.findByLabelText('View instructions', { selector: 'summary' })
    fireEvent.click(preview)
    await waitFor(() => expect(screen.getByRole('textbox', { name: SITE_BOARD_COPY.fixPromptLabel })).toHaveValue('Canonical task with recorded evidence.'))
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }))
    expect(within(screen.getByRole('dialog')).getByRole('textbox', { name: SITE_BOARD_COPY.changeLabel })).toBeVisible()
  })

  it('copies the fix prompt without treating copy as verification', async () => {
    const fetchMock = copyResponse('FixFlags Flag: Show a confirmation.')
    vi.stubGlobal('fetch', fetchMock)
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeInTheDocument()
    await screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt }).click()
    expect(await screen.findByText(SITE_BOARD_COPY.copyPromptCopied)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sites/p_site/flags/flag-1/fix',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'copy', promptHash: 'a'.repeat(64) }),
      })
    )
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/sites/p_site/flags/flag-1/verify',
      expect.anything()
    )
    expect(refresh).not.toHaveBeenCalled()
  })

  it('keeps long guidance available without pushing the copy and verification actions below it', () => {
    const initial = siteViewFixture()
    const guidance = 'Restore the button label and publish the change.'
    initial.flags = [siteFlagFixture({ repairGuidance: 'ready', fix: guidance })]
    render(<SiteFlagActions repairGuidance="ready" initialFix={guidance} initial={initial} siteId="p_site" flagId="flag-1" />)
    const explanation = screen.getByText(guidance)
    expect(explanation).not.toBeVisible()
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt })).toBeVisible()
    expect(screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix })).toBeVisible()
    fireEvent.click(screen.getByText(SITE_BOARD_COPY.readFixGuidance))
    expect(explanation).toBeVisible()
  })

  it('copies a prompt without starting verify or exposing a private share action', async () => {
    const fetchMock = copyResponse('FixFlags Flag: No confirmation after contact')
    vi.stubGlobal('fetch', fetchMock)
    const writeText = vi.mocked(navigator.clipboard.writeText)
    render(
      <SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />
    )
    await screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt }).click()
    expect(await screen.findByText(SITE_BOARD_COPY.copyPromptCopied)).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith('FixFlags Flag: No confirmation after contact')
    expect(screen.queryByRole('button', { name: SITE_BOARD_COPY.share })).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/sites/p_site/flags/flag-1/verify',
      expect.anything()
    )
  })

  it('reveals the complete selected prompt when clipboard access fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })
    vi.stubGlobal('fetch', copyResponse('FixFlags Flag: Manual copy prompt'))
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)

    await screen.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt }).click()

    const prompt = await screen.findByRole('textbox', { name: SITE_BOARD_COPY.fixPromptLabel })
    expect(prompt).toHaveValue('FixFlags Flag: Manual copy prompt')
    expect(prompt).toHaveFocus()
    expect(screen.getByText(SITE_BOARD_COPY.manualCopyBody)).toBeVisible()
  })

  it('shows the server reason when Flag verification cannot start', async () => {
    const reason = 'This Flag has no comparable source scope to verify.'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ message: reason, code: 'HTTP_400' }),
    }))
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)

    await screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }).click()
    const dialog = await screen.findByRole('dialog')
    await screen.getAllByRole('button', { name: SITE_BOARD_COPY.verifyFix }).at(-1)!.click()

    expect(await within(dialog).findByText(reason)).toBeVisible()
    expect(dialog).toBeVisible()
    expect(screen.queryByText(SITE_BOARD_COPY.verificationFailed)).not.toBeInTheDocument()
    expect(refresh).not.toHaveBeenCalled()
  })

  it('still shows an error field when the server did not send message', async () => {
    const reason = 'Claim this Site before verifying a fix.'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: reason }),
    }))
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)

    await screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }).click()
    await screen.getAllByRole('button', { name: SITE_BOARD_COPY.verifyFix }).at(-1)!.click()

    expect(await screen.findByText(reason)).toBeVisible()
    expect(screen.queryByText(SITE_BOARD_COPY.verificationFailed)).not.toBeInTheDocument()
  })

  it('keeps connection uncertainty visible inside the verification dialog', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    render(<SiteFlagActions repairGuidance="ready" initial={siteViewFixture()} siteId="p_site" flagId="flag-1" />)
    await screen.getByRole('button', { name: SITE_BOARD_COPY.verifyFix }).click()
    const dialog = screen.getByRole('dialog')
    await within(dialog).getByRole('button', { name: SITE_BOARD_COPY.verifyFix }).click()
    expect(await within(dialog).findByText(SITE_ACTION_COPY.interrupted)).toBeVisible()
    expect(dialog).toBeVisible()
    expect(refresh).not.toHaveBeenCalled()
    expect(screen.queryByText(SITE_BOARD_COPY.verificationStarted)).not.toBeInTheDocument()
  })
})
