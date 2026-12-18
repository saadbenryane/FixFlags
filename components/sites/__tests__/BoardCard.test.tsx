import { SITE_DASHBOARD_COPY } from '@/lib/marketing/copy/site-dashboard'
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { BoardCard, ProductBoardCard } from '../BoardCard'
import { renderToString } from 'react-dom/server'
import { hydrateRoot, type Root } from 'react-dom/client'
import type { BoardCardView } from '@/lib/sites/board-card'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'

const meter = (level: 1 | 2 | 3 | 4 | 5) => SITE_DASHBOARD_COPY.priorityMeter(SITE_DASHBOARD_COPY.priorityLevels[level], level)

describe('BoardCard chrome', () => {
  it('keeps a large overview row short with an explicit route to the remaining Flags', () => {
    const open = vi.fn()
    render(<BoardCard compact layout="row" name="Search" icon="search" state="problem" status="5 Flags" answer="Pages need attention" onOpen={open}
      flags={Array.from({ length: 5 }, (_, index) => ({ id: String(index), title: `Finding ${index + 1}`, href: `#flag-${index}` }))} />)
    expect(screen.getByRole('link', { name: 'Open Finding 1' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Finding 2' })).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Open Finding 3' })).not.toBeInTheDocument()
    const more = screen.getByRole('button', { name: 'View 3 more Flags' })
    fireEvent.click(more)
    expect(open).toHaveBeenCalledWith(more)
  })
  it('shows a partial area without claiming zero Flags and keeps collector details in depth', () => {
    const card: BoardCardView = {
      id: 'accessibility', name: 'Accessibility', question: 'Keyboard access', state: 'unknown',
      status: 'Keyboard checks incomplete', answer: 'Keyboard checks incomplete', detail: '40 page controls exercised. Detailed collector limitations.',
      facts: [], coverage: null, evidenced: false, openFlagCount: 0, checkedAt: '2026-10-23T12:00:00Z',
      incompleteReason: SITE_BOARD_COPY.cardCheckIncomplete, flagIds: [], flagChips: [], sources: [], activity: null, wide: false,
      captureUrl: null, captureAlt: null, cropUrl: null, cropAlt: null, problem: null,
    }
    const { rerender } = render(<ProductBoardCard card={card} compact layout="row" onOpen={() => undefined} />)
    // A partial area never claims "0 Flags".
    expect(screen.getByText(SITE_BOARD_COPY.partialNoFlags)).toBeVisible()
    expect(screen.queryByText('0 Flags')).not.toBeInTheDocument()
    expect(screen.getByText('Partially checked')).toBeVisible()
    expect(screen.queryByText(/40 page controls/)).not.toBeInTheDocument()
    expect(screen.queryByText('No completed analysis')).not.toBeInTheDocument()
    expect(card.detail).toContain('40 page controls')
    rerender(<ProductBoardCard card={{ ...card, checkedAt: null, incompleteReason: null, answer: 'Not checked yet', status: 'Not checked yet' }} compact layout="row" />)
    expect(screen.queryByText('0 Flags')).not.toBeInTheDocument()
  })
  it('describes only the running work on a compact category that is still being checked', () => {
    render(<BoardCard compact name="Security" icon="security" state="unknown" activity="checking" status="Checking" answer="No confirmed Flags" detail="Couldn’t verify" onOpen={() => undefined} />)
    const button = screen.getByRole('button', { name: 'Open Security' })
    expect(button).toHaveAccessibleDescription('Checking')
  })

  it.each(['Not checked yet', 'Partially checked'])('shows the visible coverage state for a compact zero-count category: %s', status => {
    render(<BoardCard compact name="Accessibility" icon="accessibility" state="unknown" status={status} answer="No confirmed Flags" />)
    expect(screen.getByText(status, { selector: ':not(.sr-only)' })).toBeVisible()
    expect(screen.queryByText('0 Flags')).not.toBeInTheDocument()
  })

  it('uses the visible status once and explains partial coverage without repeating it', () => {
    const partial = SITE_ACTION_COPY.execution.partialStatus
    render(<BoardCard compact name="Search" icon="search" state="unknown" status={partial}
      answer={SITE_BOARD_COPY.partialNoFlags} incompleteReason={SITE_BOARD_COPY.cardCheckIncomplete} onOpen={vi.fn()} />)
    const card = screen.getByRole('button', { name: 'Open Search' })
    expect(card.textContent?.split(partial)).toHaveLength(2)
    expect(card).toHaveAccessibleDescription(/Partially checked.*completed checks found no Flags/)
    expect(card).not.toHaveTextContent(SITE_BOARD_COPY.cardCheckIncomplete)
  })

  it('reduces a completed zero-Flag category to its name and count', () => {
    const open = vi.fn()
    render(<BoardCard compact name="Security" icon="security" state="healthy" status="Checked" answer="Pages use HTTPS" detail="Certificate checked" onOpen={open} />)
    expect(screen.getByText('0 Flags')).toBeVisible()
    expect(screen.queryByText('Pages use HTTPS')).not.toBeInTheDocument()
    expect(screen.queryByText('Certificate checked')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open Security' }))
    expect(open).toHaveBeenCalledOnce()
  })
  it.each(['Not checked yet', 'Partially checked', 'Out of date'])('shows %s visibly in compact cards instead of a passing zero', status => {
    render(<BoardCard compact name="Accessibility" icon="accessibility" state="unknown" status={status}
      answer="Recorded coverage is incomplete" onOpen={() => undefined} />)
    expect(screen.getByText(status)).toBeVisible()
    expect(screen.queryByText('0 Flags')).not.toBeInTheDocument()
  })

  it('shows the recorded priority as a meter beside each preview Flag', () => {
    render(<BoardCard compact showFlagPreview name="Pages" icon="site" state="problem" status="2 Flags" answer="Problems" flags={[
      { id: 'high', title: 'Pricing unavailable', href: '#high', priorityBand: 'fix_first' },
      { id: 'lower', title: 'Contact loads slowly', href: '#lower', priorityBand: 'other' },
    ]} />)
    // Priority reads as five bars, named for assistive technology; a Flag without a score falls back to its band.
    expect(screen.getByRole('img', { name: meter(4) }).parentElement).toHaveTextContent('Pricing unavailable')
    expect(screen.getByRole('img', { name: meter(2) }).parentElement).toHaveTextContent('Contact loads slowly')
    expect(screen.queryByText('High priority')).not.toBeInTheDocument()
  })

  it.each(['card', 'row'] as const)('opens individual Flags and keeps the category target separate in %s layout', layout => {
    const category = vi.fn(), open = vi.fn()
    render(<BoardCard compact showFlagPreview layout={layout} name="Pages" icon="site" state="problem" status="2 Flags" answer="Problems" onOpen={category} onOpenFlag={open} flags={[
      { id: 'high', title: 'Pricing unavailable', href: '#high', priorityBand: 'fix_first' },
      { id: 'lower', title: 'Contact loads slowly', href: '#lower', priorityBand: 'other' },
    ]} />)
    fireEvent.click(screen.getByRole('img', { name: meter(4) }))
    expect(open).toHaveBeenCalledWith('high', screen.getByRole('button', { name: 'Open Pricing unavailable' }))
    expect(category).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open Contact loads slowly' }))
    expect(open).toHaveBeenLastCalledWith('lower', expect.any(HTMLButtonElement))
    fireEvent.click(screen.getByRole('button', { name: 'Open Pages' }))
    expect(category).toHaveBeenCalledOnce()
    expect(category).toHaveBeenCalledWith(screen.getByRole('button', { name: 'Open Pages' }))
    expect(screen.getByRole('button', { name: 'Open Pricing unavailable' }).closest('button')?.parentElement?.closest('button')).toBeNull()
  })

  it.each(['card', 'row'] as const)('retains real Flag links and in-place opening in %s layout', layout => {
    const category = vi.fn(), open = vi.fn()
    render(<BoardCard compact showFlagPreview layout={layout} name="Pages" icon="site" state="problem" status="1 Flag" answer="Problems" onOpen={category} onOpenFlag={open} flags={[
      { id: 'incident-1', title: 'Pricing unavailable', href: '/sites/site-1/flags/incident-1', priorityBand: 'fix_first' },
    ]} />)
    const target = screen.getByRole('link', { name: 'Open Pricing unavailable' })
    expect(target).toHaveAttribute('href', '/sites/site-1/flags/incident-1')
    expect(target.parentElement?.closest('button, a')).toBeNull()
    fireEvent.click(target)
    expect(open).toHaveBeenCalledExactlyOnceWith('incident-1', target)
    expect(category).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open Pages' }))
    expect(category).toHaveBeenCalledOnce()
  })

  it('hydrates recorded freshness even when the browser arrives after a minute boundary', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-19T12:00:59Z'))
    const element = <BoardCard name="Search" status="Not checked yet" state="unknown" answer="Recorded checks"
      icon="search" layout="row" checkedAt="2026-10-19T12:00:00Z" onOpen={() => undefined} />
    const container = document.createElement('div')
    document.body.appendChild(container)
    container.innerHTML = renderToString(element)
    const serverText = container.textContent
    now.mockReturnValue(Date.parse('2026-10-19T12:02:01Z'))
    const errors: unknown[] = []
    let root: Root | undefined
    try {
      await act(async () => { root = hydrateRoot(container, element, { onRecoverableError: error => errors.push(error) }) })
      expect(errors).toEqual([])
      expect(container.textContent).toBe(serverText)
    } finally {
      await act(async () => root?.unmount())
      container.remove()
      now.mockRestore()
    }
  })

  it('states a recorded limit once without a second coverage label', () => {
    render(<BoardCard name="Conversion" icon="conversion" status={SITE_BOARD_COPY.siteCoverageIncomplete} state="unknown"
      answer={SITE_BOARD_COPY.cardCheckIncomplete} incompleteReason={SITE_BOARD_COPY.cardCheckIncomplete} layout="row" />)
    expect(screen.getAllByText(SITE_BOARD_COPY.cardCheckIncomplete)).toHaveLength(1)
    expect(screen.queryByText(SITE_BOARD_COPY.siteCoverageIncomplete)).not.toBeInTheDocument()
  })

  it('states an identical coverage limitation once while preserving recovery', () => {
    render(<BoardCard name="Security" icon="security" status="Not checked yet" state="unknown" answer="Some checks unfinished"
      detail="Some checks unfinished" incompleteReason="Some checks unfinished" layout="row"
      recoveryAction={<button>Check Security again</button>} />)
    expect(screen.getAllByText('Some checks unfinished')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Check Security again' })).toBeVisible()
  })
  it('keeps a bare recovery action in the header beside the count, separate from recorded Flags', () => {
    const retry = vi.fn()
    render(<BoardCard name="Search" status="1 Flag" state="problem" answer="Page title is missing" icon="search"
      layout="row" flags={[{ id: 'f1', title: 'Page title is missing', href: '#flag' }]}
      incompleteReason={SITE_BOARD_COPY.cardCheckIncomplete} recoveryAction={<button onClick={retry}>Check Search again</button>} />)
    expect(screen.getByRole('link', { name: 'Open Page title is missing' })).toBeVisible()
    expect(screen.queryByText(SITE_BOARD_COPY.cardCheckIncomplete)).not.toBeInTheDocument()
    expect(screen.queryByText(/Unfinished checks:/)).not.toBeInTheDocument()
    const action = screen.getByRole('button', { name: 'Check Search again' })
    const flags = screen.getByRole('list')
    expect(flags.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(flags.contains(action)).toBe(false)
    expect(action.parentElement?.closest('button, a')).toBeNull()
    fireEvent.click(action)
    expect(retry).toHaveBeenCalledOnce()
  })

  it('names guidance that is still being written without offering it for copy', () => {
    render(<BoardCard name="Search" status="2 Flags" state="problem" answer="Page title is missing" icon="search" layout="row" flags={[
      { id: 'pending', title: 'Page title is missing', href: '#pending', repairGuidance: 'pending' },
      { id: 'ready', title: 'Ready finding', href: '#ready', repairGuidance: 'ready', copyAction: <button type="button">Copy fix prompt</button> },
    ]} />)
    expect(screen.getByText(SITE_ACTION_COPY.repairGuidance.label.pending)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Ready finding' })).toBeVisible()
    expect(screen.getAllByRole('button', { name: 'Copy fix prompt' })).toHaveLength(1)
  })

  it('keeps healthy status accessible without repeating freshness on the board', () => {
    render(
      <BoardCard
        name="Security"
        status="Checks passed"
        state="healthy"
        answer="Protected"
        icon="site"
        onOpen={() => undefined}
      />
    )
    expect(screen.queryByText(SITE_BOARD_COPY.lastChecked)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Security' })).toBeInTheDocument()
    expect(screen.queryByText('Checks passed')).not.toBeInTheDocument()
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument()
  })

  it('opens detail from one predictable card target', () => {
    const onOpen = vi.fn()
    render(
      <BoardCard
        name="Conversion"
        status="Needs a fix"
        state="problem"
        answer="No confirmation after contact"
        icon="site"
        flags={[{ id: 'flag-1', title: 'No confirmation after contact', href: '#flag-example' }]}
        onOpen={onOpen}
      />
    )
    expect(screen.queryByText('Needs a fix')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('renders the opt-in homepage Flag preview without duplicating the count', () => {
    render(
      <BoardCard
        name="Conversion"
        status="5 Flags"
        state="problem"
        answer="Checkout stopped working"
        icon="conversion"
        flags={Array.from({ length: 5 }, (_, index) => ({ id: `flag-${index}`, title: `Flag ${index + 1}`, href: `#flag-${index}` }))}
        onOpen={() => undefined}
        showFlagPreview
      />
    )

    expect(screen.getByText('5 Flags')).toBeInTheDocument()
    expect(screen.getAllByText('5 Flags')).toHaveLength(1)
    expect(screen.getByText('Flag 1')).toBeInTheDocument()
    expect(screen.getByText('Flag 2')).toBeInTheDocument()
    expect(screen.queryByText('Flag 3')).not.toBeInTheDocument()
    expect(screen.getByText('+3 more')).toBeInTheDocument()
  })

  it('lists every row Flag as its own action', () => {
    const openFirst = vi.fn()
    const openCard = vi.fn()
    render(
      <BoardCard
        name="Pages"
        status="2 Flags"
        state="problem"
        answer="Pages need attention"
        icon="site"
        flags={[
          { id: 'pricing', title: 'Pricing page is unavailable', href: '#pricing', onOpen: openFirst },
          { id: 'contact', title: 'Contact page returns an error', href: '#contact' },
        ]}
        flagCount={2}
        onOpen={openCard}
        layout="row"
      />
    )

    expect(screen.getByText('2 Flags')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Open Pricing page is unavailable' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Contact page returns an error' })).toHaveAttribute('href', '#contact')
    fireEvent.click(screen.getByRole('button', { name: 'Open Pricing page is unavailable' }))
    expect(openFirst).toHaveBeenCalledOnce()
    expect(openCard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Pages: 2 Flags' }))
    expect(openCard).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Open Pricing page is unavailable' }))
    expect(openFirst).toHaveBeenCalledTimes(2)
  })

  it('shows up to three Flag titles and uses Clear instead of 0 Flags', () => {
    const { rerender } = render(
      <BoardCard
        name="Pages"
        status="3 Flags"
        state="problem"
        answer="Pages have Flags"
        icon="site"
        flags={Array.from({ length: 3 }, (_, index) => ({ id: `flag-${index}`, title: `Page Flag ${index + 1}`, href: `#flag-${index}` }))}
        onOpen={() => undefined}
        showFlagPreview
      />
    )
    expect(screen.getByText('Page Flag 3')).toBeInTheDocument()

    rerender(
      <BoardCard
        name="Security"
        status="Clear"
        state="healthy"
        answer="HTTPS protections checked"
        icon="security"
        onOpen={() => undefined}
        showFlagPreview
      />
    )
    expect(screen.getByText('Clear')).toBeInTheDocument()
    expect(screen.queryByText('0 Flags')).not.toBeInTheDocument()
  })

  it.each(['Partial', 'Out of date', 'Not configured'])('preserves %s instead of implying a passing count', status => {
    render(<BoardCard name="Performance" status={status} state="unknown" answer="No current measurement" icon="performance" onOpen={() => undefined} />)
    expect(screen.getByText(status)).toBeVisible()
    expect(screen.queryByText('0 Flags')).not.toBeInTheDocument()
    expect(screen.queryByText('Clear')).not.toBeInTheDocument()
  })

  it('keeps the overview concise without modifying the underlying finding', () => {
    const title = 'Primary CTA is hidden below the fold on mobile'
    const card: BoardCardView = {
      id: 'conversion', name: 'Conversion', question: 'Can visitors continue?', state: 'problem', status: 'Needs a fix',
      answer: title, detail: 'Long explanation of the finding.', facts: [], coverage: 'Mobile only', evidenced: true,
      openFlagCount: 1, checkedAt: null, flagIds: ['f1'], flagChips: [{ id: 'f1', title, href: '#f1' }], sources: [],
      activity: null, wide: false, captureUrl: null, captureAlt: null, cropUrl: null, cropAlt: null,
      problem: { title, body: 'Long explanation of the finding.', outcomeName: null, href: '#f1', actionLabel: 'Open' },
    }
    const onOpen = vi.fn()
    render(<ProductBoardCard card={card} compact onOpen={onOpen} />)
    expect(screen.getByText('Main button off-screen on mobile')).toBeVisible()
    expect(screen.queryByText('Long explanation of the finding.')).not.toBeInTheDocument()
    expect(card.answer).toBe(title)
    expect(card.problem?.body).toBe('Long explanation of the finding.')
    fireEvent.click(screen.getByRole('button', { name: 'Open Conversion' }))
    expect(onOpen).toHaveBeenCalledOnce()
  })
})
