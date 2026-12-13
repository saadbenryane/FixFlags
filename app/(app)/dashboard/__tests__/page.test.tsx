import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MeProvider } from '@/hooks/useMe'
import DashboardPage from '@/app/(app)/dashboard/page'
import { WEBSITES_COPY } from '@/lib/marketing/copy/terminology'
import { PLAN_LIMIT_NOTICE } from '@/lib/marketing/copy/auth'
import { siteViewFixture } from '@/lib/sites/__tests__/site-view-fixture'

const mocks = vi.hoisted(() => ({
  getAppViewer: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`REDIRECT:${href}`)
  }),
  loadSiteSummaries: vi.fn(),
  startScanWithHandoff: vi.fn(),
  loadSiteCapacity: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/lib/auth/app-viewer', () => ({ getAppViewer: mocks.getAppViewer }))
vi.mock('@/lib/sites/application/list-sites', () => ({
  loadSiteSummaries: mocks.loadSiteSummaries,
}))
vi.mock('@/lib/billing/product-capacity', () => ({ loadSiteCapacity: mocks.loadSiteCapacity }))
vi.mock('@/lib/analytics/events', () => ({ trackEvent: vi.fn() }))
vi.mock('@/lib/audit/start-scan-handoff', () => ({
  startScanWithHandoff: mocks.startScanWithHandoff,
  trackStartedAudit: vi.fn(),
}))

vi.mock('@/components/dashboard/DashboardCheckoutToast', () => ({
  DashboardCheckoutToast: () => null,
}))
vi.mock('@/components/sites/SitesOverviewGrid', () => ({
  SitesOverviewGrid: () => null,
}))

// The page relies on app/(app)/layout.tsx for the MeProvider in the real app.
async function renderPage(searchParams: { url?: string | string[] }) {
  const element = await DashboardPage({ searchParams: Promise.resolve(searchParams) })
  return render(
    <MeProvider initialUser={{ id: 'owner-1', email: 'a@b.com', plan: 'FREE' } as never}>
      {element}
    </MeProvider>,
  )
}

describe('/dashboard handoff', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.startScanWithHandoff.mockResolvedValue({ ok: true, siteId: 'site-1' })
    mocks.getAppViewer.mockResolvedValue({ user: { id: 'owner-1' } })
    mocks.loadSiteSummaries.mockResolvedValue([])
    mocks.loadSiteCapacity.mockResolvedValue({ limit: 1, used: 0, atLimit: false })
  })

  it('redirects an unauthenticated viewer to sign-in', async () => {
    mocks.getAppViewer.mockResolvedValue(null)
    await expect(
      DashboardPage({ searchParams: Promise.resolve({}) })
    ).rejects.toThrow('REDIRECT:/sign-in')
  })

  it.each([
    ['https://example.com', 'https://example.com/'],
    ['https://example.com/plans/?return=/account/#/pricing/', 'https://example.com/plans/?return=/account/#/pricing/'],
  ])('resumes the handed-off URL by starting the scan exactly once: %s', async (url, expected) => {
    await renderPage({ url })

    await waitFor(() => expect(mocks.startScanWithHandoff).toHaveBeenCalledTimes(1))
    expect(mocks.startScanWithHandoff).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expected,
        body: expect.objectContaining({ url: expected, source: 'dashboard' }),
      })
    )
  })

  it('keeps the URL visible so the customer can see what is being scanned', async () => {
    await renderPage({ url: 'https://example.com' })

    // The resumed scan starts after the session and Site reads settle; give it room on a loaded machine.
    await waitFor(() =>
      expect(screen.getByDisplayValue('https://example.com/')).toBeInTheDocument(), { timeout: 5_000 }
    )
    // The field is locked only while the resumed scan is in flight.
    expect(screen.getByRole('button', { name: /^Checking/i })).toBeDisabled()
  })

  it('ignores an uncheckable handoff URL rather than offering a dead scan', async () => {
    await renderPage({ url: 'http://localhost:3000' })

    await waitFor(() => expect(screen.getByText('Websites')).toBeInTheDocument())
    expect(mocks.startScanWithHandoff).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'Website URL' })).toBeInTheDocument()
  })

  it('starts no scan when no handoff URL is present', async () => {
    await renderPage({})

    await waitFor(() => expect(screen.getByText('Websites')).toBeInTheDocument())
    expect(mocks.startScanWithHandoff).not.toHaveBeenCalled()
  })

  it('explains the first check in one place without a second empty state', async () => {
    await renderPage({})
    expect(screen.getByRole('heading', { name: WEBSITES_COPY.firstTitle })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Website URL' })).toBeVisible()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByText(WEBSITES_COPY.emptyTitle)).not.toBeInTheDocument()
    expect(screen.queryByText(WEBSITES_COPY.count(0))).not.toBeInTheDocument()
  })

  it('opens the only website after a default login without consuming other return intents', async () => {
    mocks.loadSiteSummaries.mockResolvedValue([{ id: 'p_example' }])
    await expect(DashboardPage({ searchParams: Promise.resolve({ entry: 'login' }) })).rejects.toThrow('REDIRECT:/sites/p_example')
    for (const params of [{}, { entry: 'login', url: 'https://example.org' }, { entry: 'login', checkout: 'success' }]) {
      await expect(DashboardPage({ searchParams: Promise.resolve(params) })).resolves.toBeTruthy()
    }
    mocks.loadSiteSummaries.mockResolvedValue([{ id: 'one' }, { id: 'two' }])
    await expect(DashboardPage({ searchParams: Promise.resolve({ entry: 'login' }) })).resolves.toBeTruthy()
  })
  it('keeps returning customers focused on adding a website', async () => {
    mocks.loadSiteSummaries.mockResolvedValue([{ id: 'fixture-site', name: 'Example', hostname: 'example.com',
      presentation: siteViewFixture().presentation, lastUsefulChangeAt: '2026-11-03T00:00:00Z' }])
    await renderPage({})
    expect(screen.getByRole('heading', { name: WEBSITES_COPY.analyzeTitle })).toBeVisible()
    expect(screen.queryByRole('heading', { name: WEBSITES_COPY.firstTitle })).not.toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
  it('replaces an add form the plan would refuse with the one plan-limit notice', async () => {
    mocks.loadSiteSummaries.mockResolvedValue([{ id: 'fixture-site', name: 'Example', hostname: 'example.com',
      presentation: siteViewFixture().presentation, lastUsefulChangeAt: '2026-11-03T00:00:00Z' }])
    mocks.loadSiteCapacity.mockResolvedValue({ limit: 1, used: 1, atLimit: true })
    await renderPage({})
    expect(screen.getByText(WEBSITES_COPY.limitNote)).toBeVisible()
    expect(screen.getByRole('link', { name: WEBSITES_COPY.limitAction })).toHaveAttribute('href', '/waitlist')
    expect(screen.queryByText(PLAN_LIMIT_NOTICE.copy['site-limit'].title)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Website URL' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: WEBSITES_COPY.analyzeTitle })).not.toBeInTheDocument()
  })
})
