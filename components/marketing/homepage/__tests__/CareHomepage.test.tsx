import { WEBSITE_GOALS } from '@/lib/marketing/copy/website-goals'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { CareHomepage } from '../CareHomepage'
import { CARE_HOME as C } from '@/lib/marketing/copy-barrel'
import { CHECK_ARTWORK } from '@/lib/marketing/check-artwork'
import { HOMEPAGE_SAMPLE as S, SAMPLE_FLAGS } from '@/lib/marketing/copy/care-homepage'
import { SIGNATURE_SEQUENCE as STORY } from '@/lib/marketing/copy/signature-sequence'
import { watchableOutcomeKinds } from '@/lib/sites/outcome-kinds'
import { SITE_CARD_AREAS } from '@/lib/sites/card-areas'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import { SITE_DASHBOARD_COPY } from '@/lib/marketing/copy/site-dashboard'
import { Toaster, toast } from 'sonner'

vi.mock('@/components/audit/AuditInput', () => ({ AuditInput: () => <div data-testid="url-entry" /> }))
// The dashboard loads lazily in the browser (covered in HomepageDeferredDashboard.test.tsx).
// Here it renders directly so these tests exercise the sample experience itself.
vi.mock('../HomepageDeferredDashboard', async () => {
  const { HomepageDashboardPreview } = await import('../HomepageDashboardPreview')
  return { HomepageDeferredDashboard: (props: Parameters<typeof HomepageDashboardPreview>[0] & { eager?: boolean }) => {
    const { eager, ...preview } = props
    void eager
    return <HomepageDashboardPreview {...preview} />
  } }
})
vi.mock('next/image', () => ({ default: ({ alt, src }: { alt: string; src: string }) => <span role="img" aria-label={alt} data-src={src} /> }))
afterEach(() => { toast.dismiss(); cleanup(); vi.restoreAllMocks() })

function openCategory(name: string) {
  fireEvent.click(screen.getByRole('button', { name: `Open ${name}` }))
  return screen.getByRole('dialog')
}

describe('comprehensive homepage experience', () => {
  it('explains how to confirm a fix without requiring technical setup', () => {
    render(<CareHomepage />)
    const section = screen.getByRole('region', { name: STORY.heading })
    expect(within(section).getByText(STORY.steps[3].caption)).toBeVisible()
    expect(within(section).getAllByRole('link')).toHaveLength(1)
    expect(within(section).getByRole('link', { name: STORY.verifyAction.label })).toHaveAttribute('href', '/how-it-works')
    expect(section).not.toHaveTextContent(/MCP|API key|tokens/)
    expect(within(section).getAllByRole('button')).toHaveLength(STORY.steps.length)
  })

  it('keeps one brand and one website identity in the sample shell', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    expect(board.querySelectorAll('[data-src="/brand/logo-mark.svg"]')).toHaveLength(1)
    expect(within(board).getAllByText(C.boardLabel, { exact: true })).toHaveLength(1)
    expect(within(board).getByRole('complementary', { name: 'App' })).toContainElement(within(board).getByRole('link', { name: 'FixFlags' }))
  })

  it('switches between matching desktop and mobile sample captures', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    const preview = within(board).getByRole('region', { name: 'Website preview' })
    fireEvent.click(within(preview).getByRole('button', { name: 'Mobile' }))
    expect(preview.querySelector('[data-src]')).toHaveAttribute('data-src', '/marketing/evidence/site-home-mobile.png')
    fireEvent.click(within(preview).getByRole('button', { name: `Open captured page for ${C.boardLabel}` }))
    expect(screen.getByRole('dialog')).toHaveTextContent('390 × 844')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(within(preview).getByRole('button', { name: 'Desktop' }))
    expect(preview.querySelector('[data-src]')).toHaveAttribute('data-src', '/marketing/evidence/site-home.png')
    const tools = within(board).getByRole('region', { name: 'Detected technologies' })
    for (const name of ['Shopify', 'Next.js', 'Google Analytics', 'Stripe']) expect(within(tools).getByText(name)).toBeVisible()
    expect(within(tools).queryByText(/more$/)).not.toBeInTheDocument()
  })

  it('pairs findings with the capture and puts actionable Flags before monitoring and other checks', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    expect(within(board).getAllByRole('article').map(article => article.getAttribute('aria-label'))).toEqual(['Pages', 'Conversion', 'Uptime', 'Security', 'Search', 'Performance', 'Tracking', 'Accessibility'])
    const findings = within(board).getByRole('region', { name: 'Flags summary' })
    const capture = within(board).getByRole('region', { name: 'Website preview' })
    expect(findings.compareDocumentPosition(capture)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const uptime = within(board).getByRole('article', { name: 'Uptime' })
    expect(uptime.compareDocumentPosition(within(board).getByRole('button', { name: 'Open Security' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(SITE_CARD_AREAS[0]).toBe('uptime')
  })

  it('opens a priority Flag directly and restores its shortcut on close', async () => {
    render(<CareHomepage dashboardOnly />)
    const card = screen.getByRole('article', { name: 'Pages' })
    const trigger = within(card).getByRole('button', { name: `Open ${SAMPLE_FLAGS.availability.title}` })
    fireEvent.click(within(card).getAllByRole('img', { name: SITE_DASHBOARD_COPY.priorityMeter(SITE_DASHBOARD_COPY.priorityLevels[4], 4) })[0])
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: SAMPLE_FLAGS.availability.title })).toBeVisible()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(trigger).toHaveFocus())
    fireEvent.click(within(card).getByRole('button', { name: 'Open Pages' }))
    const dialog = screen.getByRole('dialog')
    expect(await within(dialog).findByRole('heading', { name: '2 pages need attention' })).toBeVisible()
    expect(within(dialog).queryByText('Results in this area')).not.toBeInTheDocument()
    expect(within(dialog).getByText('/about')).not.toBeVisible()
    fireEvent.click(within(dialog).getByText('10 other pages', { selector: 'summary' }))
    expect(within(dialog).getByText('/about')).toBeVisible()
    expect(within(dialog).getByRole('textbox', { name: 'Fix instructions' })).not.toBeVisible()
    fireEvent.click(within(dialog).getByLabelText('View instructions', { selector: 'summary' }))
    expect(within(dialog).getByRole('textbox', { name: 'Fix instructions' })).toBeVisible()
  })

  it('opens sample Flags from their category without leaving the dashboard', async () => {
    render(<CareHomepage dashboardOnly />)
    for (const category of S.categories.filter(card => card.flagCount > 0)) {
      const dialog = openCategory(category.name)
      const result = category.results.find(result => result.status === 'Flag')!
      const flag = SAMPLE_FLAGS[result.flag ?? category.flag!]
      fireEvent.click(within(dialog).getByRole('button', { name: category.id === 'site' ? `Open ${flag.title}` : `View Flag for ${result.label}` }))
      expect(within(dialog).getByRole('heading', { name: flag.title })).toBeVisible()
      expect(within(dialog).getByText(flag.observed)).toBeVisible()
      fireEvent.keyDown(dialog, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(screen.getByRole('region', { name: C.boardAria })).toBeVisible()
    }
  })

  it('returns to the same page result and scroll position after reading a Flag', async () => {
    render(<CareHomepage dashboardOnly />)
    const dialog = openCategory('Pages')
    const scrollBody = dialog.querySelector<HTMLElement>('[data-dialog-scroll]')!
    scrollBody.scrollTop = 320
    fireEvent.click(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.contact.title}` }))
    await waitFor(() => expect(within(dialog).getByRole('heading', { name: SAMPLE_FLAGS.contact.title })).toHaveFocus())
    expect(scrollBody.scrollTop).toBe(0)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to Pages' }))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.contact.title}` })).toHaveFocus())
    expect(scrollBody.scrollTop).toBe(320)
  })

  it.each([
    ['Overview', 'availability'],
    ['Pages', 'availability'],
    ['Timeline', 'contact'],
  ] as const)('returns directly to %s after opening a Flag in that workspace', async (view, flagId) => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    const navigation = within(board).getByRole('button', { name: view, exact: true })
    fireEvent.click(navigation)
    const title = SAMPLE_FLAGS[flagId].title
    const trigger = within(board).getByRole('button', { name: view === 'Timeline' ? title : `Open ${title}`, exact: true })
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: title })).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: `Back to ${view}`, exact: true }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(navigation).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('keeps keyboard focus in the board when a detected tool opens Settings, where integrations live', async () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true })
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: 'View detected tools' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Shopify: Detected' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const settings = within(board).getByRole('button', { name: S.navigation.settings, exact: true })
    await waitFor(() => expect(settings).toHaveFocus())
    expect(settings).toHaveAttribute('aria-pressed', 'true')
    expect(within(board).getByRole('heading', { name: S.navigation.integrations })).toBeVisible()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })

  it('opens the Flag list from the website count and category details from category counts', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: 'Open Pages' }))
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Pages' })).toBeVisible()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(within(board).getByRole('button', { name: '3 Flags', exact: true }))
    expect(within(board).getByRole('button', { name: 'Open Pages' })).toBeVisible()
    expect(within(board).getByRole('button', { name: 'Open Conversion' })).toBeVisible()
  })

  it('shows the Pro schedule in the preview and lets visitors turn monitoring off and back on', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    const monitoring = within(board).getByRole('button', { name: 'Monitoring: Weekly' })
    expect(monitoring).toHaveAttribute('aria-expanded', 'false')
    expect(within(board).queryByText('Next check in 6 days, 23 hours, and 45 minutes')).not.toBeInTheDocument()
    fireEvent.click(monitoring)
    expect(monitoring).toHaveAttribute('aria-expanded', 'true')
    expect(within(board).getByText('Next check in 6 days, 23 hours, and 45 minutes')).toBeVisible()
    fireEvent.click(within(board).getByRole('button', { name: 'Edit schedule', exact: true }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Pro example. Changes only affect this preview.')).toBeVisible()
    expect(within(dialog).getAllByRole('option').map(item => item.textContent)).toEqual(['Weekly', 'Off'])
    expect(within(dialog).getByText('Every 10 minutes')).toBeVisible()
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Check frequency' }), { target: { value: 'off' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Update sample schedule' }))
    fireEvent.click(within(board).getByRole('button', { name: S.navigation.site, exact: true }))
    fireEvent.click(within(board).getByRole('button', { name: 'Monitoring: Off' }))
    fireEvent.click(within(board).getByRole('button', { name: 'Edit schedule', exact: true }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Check frequency' }), { target: { value: 'weekly' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update sample schedule' }))
    expect(within(board).getByRole('button', { name: 'Monitoring: Weekly' })).toBeVisible()
  })

  it('opens cart evidence and detected-page details from the overview', () => {
    render(<CareHomepage dashboardOnly />)
    let dialog = openCategory('Conversion')
    fireEvent.click(within(dialog).getByRole('button', { name: 'View Flag for Add to cart' }))
    dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: SAMPLE_FLAGS.checkout.title })).toBeVisible()
    expect(within(dialog).getByText(SAMPLE_FLAGS.checkout.observed)).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: '12 Pages checked. 3 need attention' }))
    const pages = screen.getByRole('region', { name: 'Pages' })
    expect(within(pages).getByRole('heading', { name: '3 pages need attention' })).toBeVisible()
    expect(within(pages).getByText('9 other pages')).toBeVisible()
    expect(within(pages).getByRole('button', { name: `Open ${SAMPLE_FLAGS.checkout.title}` })).toBeVisible()
    expect(screen.queryByRole('link', { name: /Add signup monitoring/ })).not.toBeInTheDocument()
  })
  it('leads with the promise, two URL entries, and the sample story instead of the dashboard', () => {
    render(<CareHomepage />)
    expect(screen.getByRole('heading', { level: 1, name: 'Know what broke. Know how to fix it.' })).toBeVisible()
    const example = screen.getByRole('complementary', { name: C.hero.example.label })
    const artwork = example.querySelector('svg[viewBox="0 0 1080 416"]')
    expect(artwork).toHaveAttribute('preserveAspectRatio', 'xMidYMid slice')
    for (const tree of artwork!.querySelectorAll('use')) {
      const reference = tree.getAttribute('href')!.slice(1)
      expect(artwork!.querySelector(`[id="${reference}"]`)).not.toBeNull()
    }
    const demo = within(example)
    const { events, failed, release, fix, verified, passed } = C.hero.example
    expect(example.closest('section')).not.toHaveTextContent(/paid monitoring|weekly/i)
    expect(demo.getByText(failed.title)).toBeVisible()
    for (const { label, time } of events) expect(demo.getByText(label).closest('button')).toHaveTextContent(time)
    fireEvent.click(demo.getByText('Deployed'))
    expect(example).toHaveTextContent(release.body)
    fireEvent.click(demo.getByText(release.next))
    fireEvent.click(demo.getByText(failed.next))
    expect(example).toHaveTextContent(fix.body)
    expect(demo.getByText('Flagged').closest('button')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(demo.getByText(fix.next))
    expect(example).toHaveTextContent(verified.body)
    fireEvent.click(demo.getByText(verified.next))
    expect(example).toHaveTextContent(passed.body)
    expect(screen.getByRole('link', { name: C.hero.sampleAction })).toHaveAttribute('href', '/how-it-works#sample')
    expect(screen.getAllByTestId('url-entry')).toHaveLength(2)
    expect(screen.getByText(C.hero.body)).toBeVisible()
    expect(screen.getByText(C.hero.setup)).toBeVisible()
    expect(screen.getByRole('figure', { name: STORY.label })).toBeVisible()
    expect(screen.queryByRole('region', { name: C.boardAria })).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('keeps the sample board complete', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    for (const card of S.categories.filter(card => card.id !== 'uptime')) expect(within(board).getByRole('button', { name: `Open ${card.name}` })).toBeVisible()
    expect(within(board).getByRole('button', { name: 'Uptime details' })).toBeVisible()
    expect(within(board).getByRole('button', { name: `Open captured page for ${C.boardLabel}` })).toBeVisible()
    expect(within(board).getAllByText('0 Flags')).toHaveLength(5)
    const summary = within(board).getByRole('group', { name: S.summaryLabel })
    expect(within(summary).getByText('3')).toBeVisible()
    expect(within(summary).getByText('Flags')).toBeVisible()
    expect(within(summary).getByText('Pages checked')).toBeVisible()
    expect(within(summary).getByText('3 need attention')).toBeVisible()
    expect(within(summary).queryByText('Monitoring')).not.toBeInTheDocument()
    expect(within(board).getByRole('button', { name: 'Monitoring: Weekly' })).toHaveAttribute('aria-expanded', 'false')
    expect(within(board).queryByRole('heading', { name: 'Findings' })).not.toBeInTheDocument()
    expect(within(board).queryByText('3 Flags need attention.')).not.toBeInTheDocument()
    expect(within(board).queryByText('Latest capture')).not.toBeInTheDocument()
    expect(within(board).getByText('everydaygoods.example')).toBeVisible()
    expect(within(board).getByRole('region', { name: 'Detected technologies' })).toBeVisible()
    expect(within(within(board).getByRole('article', { name: 'Conversion' })).queryByText('15 minutes ago')).not.toBeInTheDocument()
    expect(within(board).getByText(/Checked .+ ago/)).toHaveAttribute('datetime', '2026-09-14T09:00:00.000Z')
    expect(within(board).getAllByRole('button', { name: '3 Flags', exact: true })).toHaveLength(1)
    expect(within(board).getByRole('link', { name: 'Recheck website' })).toHaveAttribute('href', '#analyze')
    expect(within(board).queryByRole('button', { name: 'Flags', exact: true })).not.toBeInTheDocument()
    expect(within(board).queryByRole('link', { name: /Analyze .* again/ })).not.toBeInTheDocument()
    expect(within(board).getAllByText(/need attention/i)).toHaveLength(1)
    expect(within(board).queryByRole('button', { name: /Coverage and check times/i })).not.toBeInTheDocument()
    expect(screen.queryByText('Add to this Site')).not.toBeInTheDocument()
  })

  it('returns Flag counters to the categorized Overview without a duplicate list', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: '3 Flags', exact: true }))
    expect(within(board).getByRole('button', { name: 'Open Pages' })).toBeVisible()
    expect(within(board).getByRole('button', { name: 'Open Conversion' })).toBeVisible()
  })

  it('shows complete mobile and desktop performance results', () => {
    render(<CareHomepage dashboardOnly />)
    const dialog = openCategory('Performance')
    expect(within(dialog).getByText('Mobile')).toBeVisible()
    expect(within(dialog).getByText('Desktop')).toBeVisible()
    expect(within(dialog).getAllByText('Checked')).toHaveLength(2)
    expect(within(dialog).getByText('Main content loads in 1.8s')).toBeVisible()
  })

  it('shows a complete illustrative website report', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    for (const card of S.categories.filter(card => card.id !== 'uptime')) expect(within(board).getByRole('button', { name: `Open ${card.name}` })).toBeVisible()
    expect(within(board).getByRole('button', { name: 'Uptime details' })).toBeVisible()
    expect(within(board).getByRole('button', { name: `Open captured page for ${C.boardLabel}` })).toBeVisible()
    expect(within(board).getAllByText('0 Flags')).toHaveLength(5)
    expect(within(board).queryByText('Partial')).not.toBeInTheDocument()
    expect(within(board).queryByText('Main content loads in 1.8s')).not.toBeInTheDocument()
    expect(within(board).queryByText('Pages use HTTPS')).not.toBeInTheDocument()
    expect(screen.queryByText('Illustrative results and schedule. Explore any area for more detail.')).not.toBeInTheDocument()
  })

  it('keeps healthy results bounded to their evidence scope', () => {
    render(<CareHomepage dashboardOnly />)
    const dialog = openCategory('Search')
    expect(within(dialog).getByText('Page titles')).toBeVisible()
    expect(within(dialog).getByText('Search rankings')).toBeVisible()
    expect(within(dialog).getByText(S.notChecked)).toBeVisible()
    fireEvent.click(within(dialog).getByText('Check details', { selector: 'summary' }))
    expect(within(dialog).getByRole('link', { name: /Google Search Console/ })).toHaveAttribute('href', '/docs/integrations/google-search-console')
  })

  it('shows the matching pricing capture in Pages and its Flag, with no Analyze promotion in either', () => {
    render(<CareHomepage dashboardOnly />)
    let dialog = openCategory('Pages')
    expect(within(dialog).getByRole('img', { name: S.availabilityAlt })).toHaveAttribute('src', SAMPLE_FLAGS.availability.image)
    expect(within(dialog).getByRole('img', { name: 'Preview of /contact: No screenshot recorded' })).toBeVisible()
    expect(within(dialog).queryByRole('link', { name: 'Check your website' })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.availability.title}` }))
    dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('img', { name: S.availabilityAlt })).toHaveAttribute('data-src', '/marketing/evidence/pricing-unavailable.png')
    expect(within(dialog).queryByRole('link', { name: 'Check your website' })).not.toBeInTheDocument()
    expect(within(dialog).getByText(S.sampleScope(S.availabilityScope))).toBeVisible()
    expect(within(dialog).getByText(S.availabilityFix)).toBeVisible()
    expect(dialog.querySelector('a[href*=".example/"]')).toBeNull()
    expect(Array.from(dialog.querySelectorAll('time'), item => item.dateTime)).toEqual(C.monitoring.timeline.slice(0, 2).reverse().map(item => item.dateTime))
  })

  it('keeps Signup unconfigured and shows scoped checkout recovery only for Checkout', () => {
    render(<CareHomepage dashboardOnly />)
    let dialog = openCategory('Conversion')
    expect(within(dialog).getByText('Signup')).toBeVisible()
    expect(within(dialog).getByText(S.couldNotVerify)).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'View Flag for Add to cart' }))
    dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(SAMPLE_FLAGS.checkout.observed)).toBeVisible()
    expect(within(dialog).getByText(SAMPLE_FLAGS.checkout.expected)).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to Conversion' }))
    expect(within(dialog).getByText('Signup')).toBeVisible()
  })

  it('opens and copies the second Pages issue independently without a sample recheck promotion', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<CareHomepage dashboardOnly />)
    let dialog = openCategory('Pages')
    expect(within(dialog).queryByRole('link', { name: 'Recheck Pages' })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.contact.title}` }))
    dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Contact page loads too slowly' })).toBeVisible()
    expect(within(dialog).getByText(SAMPLE_FLAGS.contact.observed)).toBeVisible()
    expect(within(dialog).getByText(S.sampleScope(SAMPLE_FLAGS.contact.scope))).toBeVisible()
    expect(within(dialog).queryByText('Last passed')).toBeNull()
    expect(within(dialog).getByText('Failure observed')).toBeVisible()
    expect(dialog.querySelector('a[href*=".example/"]')).toBeNull()
    expect(within(dialog).queryByRole('img', { name: /Preview of/ })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: S.sampleCopy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SAMPLE_FLAGS.contact.prompt))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to Pages' }))
    expect(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.availability.title}` })).toBeVisible()
    expect(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.contact.title}` })).toBeVisible()
  })

  it('keeps concise scope in category depth', () => {
    render(<CareHomepage dashboardOnly />)
    const dialog = openCategory('Pages')
    expect(within(dialog).getByText(S.categories[0].scope)).not.toBeVisible()
    fireEvent.click(within(dialog).getByText('Check details', { selector: 'summary' }))
    expect(within(dialog).getByText(S.categories[0].scope)).toBeVisible()
    expect(dialog).not.toHaveTextContent(`https://${C.boardLabel}/pricing`)
    expect(watchableOutcomeKinds()).toEqual(['CHECKOUT', 'SIGNUP', 'AVAILABILITY'])
  })

  it('shows dated sample scheduling and never suggests a UI control runs verification', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: S.navigation.timeline, exact: true }))
    const monitoring = board
    expect(within(monitoring).getByText('Flags over time')).toBeVisible()
    expect(within(monitoring).getByRole('list', { name: 'Check history' })).toBeVisible()
    expect(within(monitoring).getAllByText('Check completed')).toHaveLength(5)
    expect(within(monitoring).getByRole('button', { name: S.availabilityTitle })).toBeVisible()
    expect(within(monitoring).queryByRole('button', { name: 'Edit schedule' })).not.toBeInTheDocument()
    expect(within(monitoring).queryByText('Verified recovery')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Verify fix/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Just now')).not.toBeInTheDocument()
  })

  it('provides settings in the sample navigation', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    const nav = within(board).getByRole('navigation', { name: S.navigationLabel })
    expect(within(nav).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['Overview', 'Pages', 'Timeline', 'Settings'])
    fireEvent.click(within(nav).getByRole('button', { name: 'Settings', exact: true }))
    expect(within(board).getByRole('heading', { name: 'Settings' })).toBeVisible()
    fireEvent.change(within(board).getByRole('combobox', { name: 'Email me' }), { target: { value: 'OFF' } })
    expect(within(board).getByRole('checkbox', { name: /when a fix is verified/ })).toBeDisabled()
    fireEvent.click(within(board).getByRole('button', { name: 'Edit schedule', exact: true }))
    expect(within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Check frequency' })).toHaveValue('weekly')
  })

  it('lists sample integrations inside Settings, as the real Site does', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: S.navigation.settings, exact: true }))
    expect(within(board).getByRole('heading', { name: S.navigation.integrations })).toBeVisible()
    expect(within(board).getByText('Shopify')).toBeVisible()
    fireEvent.click(within(board).getByText('More integrations'))
    expect(within(board).getByRole('heading', { name: 'Google Analytics' })).toBeVisible()
    expect(within(board).getByRole('heading', { name: 'Google Search Console' })).toBeVisible()
    expect(within(board).queryByRole('button', { name: 'Connect Google Analytics' })).not.toBeInTheDocument()
    expect(within(board).getByRole('button', { name: 'Disconnect Shopify', exact: true })).toBeVisible()
    expect(within(board).getByRole('link', { name: 'Manage GitHub connection' })).toHaveTextContent('Connect')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('uses the real integration controls with local sample connections', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Sample must stay local'))
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: S.navigation.settings, exact: true }))
    expect(within(board).getByText('This connection is part of the preview. Changes stay in this sample.')).toBeVisible()
    expect(within(board).getAllByText('Coming soon')).toHaveLength(9)
    expect(within(board).getByRole('link', { name: 'Manage GitHub connection' })).toHaveAttribute('href', '/settings/integrations')
    fireEvent.click(within(board).getByRole('button', { name: 'Disconnect Shopify', exact: true }))
    expect(within(board).queryByRole('button', { name: 'Disconnect Shopify', exact: true })).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps sample settings across navigation without calling the signed-in APIs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Sample must stay local'))
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: 'Settings', exact: true }))
    fireEvent.change(within(board).getByRole('combobox', { name: 'Email me' }), { target: { value: 'OFF' } })
    fireEvent.click(within(board).getByRole('button', { name: 'Pause monitoring' }))
    fireEvent.click(within(board).getByText('Advanced settings', { selector: 'strong' }))
    fireEvent.click(await within(board).findByRole('button', { name: 'Test signup again' }))
    expect(within(board).getByText('Sample account check completed.', { exact: true })).toHaveAttribute('role', 'status')
    fireEvent.click(within(board).getByRole('button', { name: 'Delete FixFlags test accounts' }))
    expect(within(board).getByText('Sample test accounts deleted.', { exact: true })).toHaveAttribute('role', 'status')
    fireEvent.click(within(board).getByRole('switch', { name: 'Test signup and signed-in pages' }))
    fireEvent.click(within(board).getByRole('button', { name: 'Overview', exact: true }))
    expect(within(board).getByRole('article', { name: 'Uptime' })).toHaveTextContent('Paused')
    fireEvent.click(within(board).getByRole('button', { name: 'Settings', exact: true }))
    expect(within(board).getByRole('combobox', { name: 'Email me' })).toHaveValue('OFF')
    expect(within(board).getByRole('checkbox', { name: /when a fix is verified/ })).toBeDisabled()
    fireEvent.click(within(board).getByText('Advanced settings', { selector: 'strong' }))
    expect(await within(board).findByRole('switch', { name: 'Test signup and signed-in pages' })).not.toBeChecked()
    expect(within(board).getByRole('button', { name: 'Resume monitoring' })).toBeVisible()
    expect(within(board).getByRole('button', { name: 'Remove Site', exact: true })).toBeDisabled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('previews selected page fixes through the shared selection UI without production requests', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Sample must stay local'))
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: 'Pages', exact: true }))
    fireEvent.click(within(board).getByRole('button', { name: 'Select Flags' }))
    fireEvent.click(within(board).getAllByRole('checkbox')[0])
    expect(within(board).getByText('1 selected')).toBeVisible()
    const previews = within(board).getAllByRole('button', { name: 'Preview' })
    fireEvent.click(previews.at(-1)!)
    expect((await screen.findByRole('textbox') as HTMLTextAreaElement).value).toContain('Illustrative FixFlags sample.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows comparable weekly reviews and ten-minute uptime probes for the same demo site', async () => {
    const { SAMPLE_UPTIME } = await import('@/lib/marketing/copy/dashboard-preview')
    const dates = C.monitoring.timeline.map(review => Date.parse(review.dateTime))
    for (let i = 1; i < dates.length; i++) expect(dates[i - 1] - dates[i]).toBe(7 * 86_400_000)
    expect(SAMPLE_UPTIME.targetUrl).toBe(`https://${C.boardLabel}/`)
    expect(Date.parse(SAMPLE_UPTIME.nextCheckAt!) - dates[0]).toBe(10 * 60_000)
    const [latest, previous] = SAMPLE_UPTIME.probes
    expect(Date.parse(latest.scheduledAt) - Date.parse(previous.scheduledAt)).toBe(10 * 60_000)
  })

  it('opens the shared uptime history and changes periods using sample observations', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Sample must stay local'))
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: 'Uptime details' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).getByText('Check details')).toBeVisible())
    fireEvent.click(within(dialog).getByText('Check details'))
    await waitFor(() => expect(within(dialog).getByText('Recorded periods')).toBeVisible())
    expect(within(dialog).getByText('Back online', { selector: 'strong' })).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: '7 days' }))
    await waitFor(() => expect(within(dialog).getByText('Recorded periods').closest('details')!.querySelectorAll('ul li')).toHaveLength(56))
    expect(within(dialog).getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('opens a Flag from its check in the monitoring timeline', () => {
    render(<CareHomepage dashboardOnly />)
    const board = screen.getByRole('region', { name: C.boardAria })
    fireEvent.click(within(board).getByRole('button', { name: S.navigation.timeline, exact: true }))
    fireEvent.click(within(board).getByRole('button', { name: SAMPLE_FLAGS.contact.title }))
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: SAMPLE_FLAGS.contact.title })).toBeVisible()
  })

  it('copies scoped guidance without resolving the Flag and restores the category opener', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<><CareHomepage dashboardOnly /><Toaster /></>)
    const opener = screen.getByRole('button', { name: 'Open Pages' }); opener.focus()
    let dialog = openCategory('Pages')
    fireEvent.click(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.availability.title}` }))
    dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: S.sampleCopy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(S.availabilityPrompt))
    await waitFor(() => expect(screen.getByText(SITE_BOARD_COPY.copyPromptCopied)).toBeInTheDocument())
    expect(screen.getByRole('link', { name: 'How to use these instructions' })).toHaveAttribute('href', '/docs/fix-with-ai')
    fireEvent.click(within(dialog).getByText('Check details', { selector: 'summary' }))
    expect(within(dialog).getByRole('link', { name: S.guidanceAction })).toHaveAttribute('href', '/docs/fix-with-ai')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('copies directly from a Flag shortcut and offers the public prompt guide', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<><CareHomepage dashboardOnly /><Toaster /></>)
    const dialog = openCategory('Pages')
    fireEvent.click(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.availability.title}` }))
    fireEvent.click(within(dialog).getByRole('button', { name: S.sampleCopy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(S.availabilityPrompt))
    await waitFor(() => expect(screen.getByText(SITE_BOARD_COPY.copyPromptCopied)).toBeInTheDocument())
    expect(screen.getByRole('link', { name: 'How to use these instructions' })).toHaveAttribute('href', '/docs/fix-with-ai')
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('shows one set of fix instructions and explains how to share and verify the fix', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<><CareHomepage /><Toaster /></>)
    const section = screen.getByRole('region', { name: C.fixHandoff.titleLines.join(' ') })
    expect(within(section).queryByRole('tab')).not.toBeInTheDocument()
    expect(within(section).getByText(C.workflow.instructions)).toBeVisible()
    expect(within(section).getByRole('heading', { name: 'Share the fix' })).toBeVisible()
    expect(within(section).getByRole('heading', { name: 'Check the change' })).toBeVisible()
    expect(within(section).queryByText(/building tokens|connect your agent/i)).not.toBeInTheDocument()
    fireEvent.click(within(section).getByRole('button', { name: C.fixHandoff.copy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(C.workflow.instructions))
    expect(await within(section).findByRole('status')).toHaveTextContent(S.guidanceCopied)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('provides readable guidance if clipboard access fails', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true })
    render(<CareHomepage dashboardOnly />)
    const dialog = openCategory('Pages')
    fireEvent.click(within(dialog).getByRole('button', { name: `Open ${SAMPLE_FLAGS.availability.title}` }))
    fireEvent.click(within(dialog).getByRole('button', { name: S.sampleCopy }))
    await waitFor(() => expect(within(dialog).getByRole('textbox', { name: S.guidanceLabel })).toHaveValue(S.availabilityPrompt))
  })

  it('explains all eight product areas after the outcomes and sample', () => {
    render(<CareHomepage />)
    const coverage = screen.getByRole('region', { name: C.checks.titleLines.join(' ') })
    expect(C.checks.areas.map(area => area.id).sort()).toEqual([...SITE_CARD_AREAS].sort())
    expect(C.checks.areas).toHaveLength(8)
    expect(C.checks.titleLines[0]).toBe(`${C.checks.areas.length} areas.`)
    expect(C.checks.titleLines.join(' ')).not.toMatch(/every page|every button/i)
    for (const area of C.checks.areas) {
      expect(within(coverage).getByRole('button', { name: C.checks.explore(area.name) })).toBeVisible()
      expect(within(coverage).getByText(area.benefit)).toBeVisible()
    }
    expect(within(coverage).getByText('404')).toBeVisible()
    expect(within(coverage).getByText(C.checks.previews.conversion.result)).toBeVisible()
    expect(within(coverage).getByText(C.checks.previews.conversion.product)).toBeVisible()
    expect(within(coverage).queryByText('Cart remains empty')).not.toBeInTheDocument()
    for (const src of Object.values(CHECK_ARTWORK)) {
      const artwork = coverage.querySelector(`[data-src="${src}"]`)
      expect(artwork).toHaveAttribute('aria-label', '')
      expect(artwork?.parentElement).toHaveAttribute('aria-hidden', 'true')
    }
    expect(within(coverage).getByText(C.checks.previews.search.title)).toBeVisible()
    const tracking = within(coverage).getByRole('button', { name: C.checks.explore('Tracking') }).closest('article')!
    for (const page of C.checks.previews.tracking.pages) expect(within(tracking).getByText(page.page)).toBeVisible()
    expect(within(tracking).queryByText('/products')).not.toBeInTheDocument()
    expect(within(coverage).getByText('Spot the steps that stop visitors moving forward.')).toBeVisible()
    expect(within(coverage).queryByText(/Stripe|Payment form missing|Script blocked/)).not.toBeInTheDocument()
    expect(screen.queryByText('Illustrative check examples')).not.toBeInTheDocument()
    const story = screen.getByRole('region', { name: STORY.heading })
    const goals = screen.getByRole('region', { name: C.business.heading.join(' ') })
    expect(screen.getByRole('heading', { name: C.outcomes[0].title }).closest('ul')?.nextElementSibling).toBe(goals)
    for (const { href, label, question } of WEBSITE_GOALS) {
      expect(within(goals).getByRole('link', { name: label + ' ' + question })).toHaveAttribute('href', href)
    }
    expect(goals.nextElementSibling).toBe(story)
    expect(story.nextElementSibling).toBe(coverage)
  })

  it('opens a few examples for every area instead of sample results or the full check list', () => {
    render(<CareHomepage />)
    for (const area of C.checks.areas) {
      fireEvent.click(screen.getByRole('button', { name: C.checks.explore(area.name) }))
      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByRole('heading', { name: C.checks.detailTitle(area.name) })).toBeVisible()
      expect(within(dialog).getByRole('heading', { name: C.checks.examplesLabel })).toBeVisible()
      expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual(area.examples.map(example => example.label))
      expect(within(dialog).queryByRole('button', { name: S.sampleCopy })).not.toBeInTheDocument()
      expect(within(dialog).queryByText('0 Flags')).not.toBeInTheDocument()
      expect(within(dialog).queryByText('15 minutes ago')).not.toBeInTheDocument()
      expect(within(dialog).getByRole('link', { name: C.checks.detailAction })).toHaveAttribute('href', '#analyze')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    }
  })

  it('shows conversion examples and returns focus to the marketing card', async () => {
    render(<CareHomepage />)
    const opener = screen.getByRole('button', { name: C.checks.explore('Conversion') })
    opener.focus()
    fireEvent.click(opener)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Overlays blocking buttons, forms, or navigation')).toBeVisible()
    expect(within(dialog).queryByText('Mobile menus and pricing navigation')).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('keeps the fix handoff available inline when clipboard access fails', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true })
    render(<CareHomepage />)
    const section = screen.getByRole('region', { name: C.fixHandoff.titleLines.join(' ') })
    fireEvent.click(within(section).getByRole('button', { name: C.fixHandoff.copy }))
    await waitFor(() => expect(within(section).getByRole('textbox', { name: S.guidanceLabel })).toHaveValue(C.workflow.instructions))
    expect(within(section).getByRole('status')).toHaveTextContent(S.copyFailed)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('leads with customer outcomes and follows the captured example with care and pricing', () => {
    render(<CareHomepage />)
    const story = screen.getByRole('region', { name: STORY.heading })
    expect(within(story).getByRole('img', { name: STORY.phone.beforeAlt })).toHaveAttribute('data-src', '/marketing/evidence/purchase-broken.png')
    fireEvent.click(within(story).getByText(STORY.steps[3].tab))
    expect(within(story).getByRole('img', { name: STORY.phone.afterAlt })).toHaveAttribute('data-src', '/marketing/evidence/purchase-verified.png')
    expect(within(story).getByText(STORY.label)).toBeVisible()
    for (const outcome of C.outcomes) expect(screen.getByRole('heading', { name: outcome.title })).toBeVisible()
    expect(screen.getByRole('link', { name: C.close.pricing })).toHaveAttribute('href', '/pricing')
    const order = [STORY.heading, ...[C.checks, C.fixHandoff, C.notifications].map(section => section.titleLines.join(' ')), C.questions.title]
      .map(name => screen.getByRole('region', { name }))
    for (let index = 1; index < order.length; index++) expect(order[index - 1].compareDocumentPosition(order[index])).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument()
  })

  it('labels the email example and opens matching evidence with focus restored', async () => {
    render(<CareHomepage />)
    const section = screen.getByRole('region', { name: C.notifications.titleLines.join(' ') })
    expect(within(section).getByText(C.notifications.sampleLabel)).toBeVisible()
    const details = within(section).getByText(C.notifications.detailTitle).closest('details')!
    expect(details).not.toHaveAttribute('open')
    fireEvent.click(within(section).getByText(C.notifications.detailTitle))
    expect(details).toHaveAttribute('open')
    expect(within(details).getByText(C.notifications.detailBody)).toBeVisible()
    expect(C.notifications.watch.events.map(event => event.when)).toEqual(['7 Sep', '14 Sep'])
    expect(within(section).getByText(C.notifications.offer)).toBeVisible()
    const opener = within(section).getByRole('button', { name: C.notifications.action })
    fireEvent.click(opener)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: SAMPLE_FLAGS.availability.title })).toBeVisible()
    expect(within(dialog).getByText(SAMPLE_FLAGS.availability.observed)).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to example email' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
  })

})


it('offers all fixes and manual copying in the shared preview', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true })
  render(<CareHomepage dashboardOnly />)
  fireEvent.click(screen.getByRole('button', { name: SITE_DASHBOARD_COPY.fixAll }))
  const dialog = await screen.findByRole('dialog')
  expect((within(dialog).getByRole('textbox') as HTMLTextAreaElement).value).toContain('These are not results from a real website.')
  for (const flag of Object.values(SAMPLE_FLAGS)) expect((within(dialog).getByRole('textbox') as HTMLTextAreaElement).value).toContain(flag.prompt)
})

it('copies every sample fix at once from the header, like the product', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<CareHomepage dashboardOnly />)
  const board = screen.getByRole('region', { name: C.boardAria })
  expect(within(board).getByText('Checked 15 minutes ago')).toBeVisible()
  fireEvent.click(within(board).getByRole('button', { name: SITE_DASHBOARD_COPY.fixAll }))
  await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
  for (const flag of Object.values(SAMPLE_FLAGS)) expect(writeText.mock.calls[0][0]).toContain(flag.prompt)
})
