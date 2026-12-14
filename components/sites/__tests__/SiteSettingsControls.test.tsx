import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteIntegrationsPanel } from '@/components/sites/SiteIntegrationsPanel'
import { SiteIntegrationsControls } from '@/components/sites/SiteIntegrationsControls'
import { SiteSettingsControls } from '@/components/sites/SiteSettingsControls'
import { SiteAdvancedSettings, SiteIdentitySettingsPanel, SiteJourneySettingsPanel } from '@/components/sites/SiteSettingsPanels'
import { SCAN_LIMIT_GATE } from '@/lib/marketing/copy-barrel'
import { siteViewFixture } from '@/lib/sites/__tests__/site-view-fixture'
import type { SiteHomeView } from '@/lib/sites/application/queries'

const DAILY_ON_FREE =
  'Daily watching is available on Pro and Studio. Free Sites watch weekly.'

const push = vi.fn()
const refresh = vi.fn(async () => undefined)
const routeRefresh = vi.fn()

it('keeps the check address editable without offering paid alert controls on Free', () => {
  const { watch, settings } = siteViewFixture()
  render(<SiteSettingsControls siteId="site-1" onRefresh={refresh} initial={settings}
    watch={{ ...watch, eligible: false }} websiteAddress="https://example.com/" />)
  expect(screen.getByRole('textbox', { name: 'Page to check' })).toBeEnabled()
  expect(screen.getByRole('link', { name: 'Join the monitoring waitlist' })).toHaveAttribute('href', '/waitlist/pro')
  expect(screen.queryByText('Email me when a fix is verified')).not.toBeInTheDocument()
})

it('reveals advanced settings when a recovery link changes the current page hash', () => {
  const previous = window.location.href
  const rendered = render(<SiteAdvancedSettings><div id="scan-access">Access settings</div></SiteAdvancedSettings>)
  const disclosure = rendered.container.querySelector('details')!
  expect(disclosure).not.toHaveAttribute('open')
  expect(screen.queryByText('Access settings')).not.toBeInTheDocument()
  window.history.replaceState(null, '', '#scan-access')
  fireEvent(window, new HashChangeEvent('hashchange'))
  expect(disclosure).toHaveAttribute('open')
  rendered.unmount()
  window.history.replaceState(null, '', previous)
})

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: routeRefresh, replace: vi.fn() }),
}))

function respond(body: unknown, status = 200) {
  return {
    ok: status < 400,
    status,
    json: async () => body,
  }
}

function renderControls(googleConfigured = false, integrations = false, refreshed?: Partial<SiteHomeView['settings']>,
  journeyFocus: SiteHomeView['settings']['journeyFocus'] = null) {
  const fixture = siteViewFixture()
  let initial: SiteHomeView['settings'] = { ...fixture.settings, journeyFocus, shopify: { ...fixture.settings.shopify, configured: true },
    searchConsole: { ...fixture.settings.searchConsole, configured: googleConfigured },
    analytics: { ...fixture.settings.analytics, configured: googleConfigured } }
  const onRefresh = async () => {
    await refresh()
    if (refreshed) { initial = { ...initial, ...refreshed }; view.rerender(element()) }
  }
  const element = () => integrations
    ? <SiteIntegrationsControls siteId="site-1" initial={initial} onRefresh={onRefresh} />
    : <SiteSettingsControls siteId="site-1" watch={fixture.watch} initial={initial} onRefresh={onRefresh} />
  const view = render(element())
  return view
}

async function choose(label: 'Weekly' | 'Daily') {
  if (!screen.queryByRole('dialog')) fireEvent.click(screen.getByRole('button', { name: 'Set up monitoring' }))
  const frequency = await screen.findByRole('combobox', { name: 'Check frequency' })
  await waitFor(() => expect(frequency).toBeEnabled())
  fireEvent.change(frequency, { target: { value: label.toLowerCase() } })
  fireEvent.click(screen.getByRole('button', { name: 'Turn on monitoring' }))
}

function mockOptions(save: (url: string, options?: RequestInit) => unknown) {
  return vi.fn(async (url: string, options?: RequestInit) => options?.method === 'POST' ? save(url, options) : respond({ intervals: ['weekly', 'daily'] }))
}

describe('SiteSettingsControls Watch', () => {
  it('retains the completed check without surfacing past schedule errors when monitoring is off', () => {
    const { watch, settings } = siteViewFixture()
    const lastError = 'The scheduled check did not finish. FixFlags will try again.'
    render(<SiteSettingsControls siteId="site-1" onRefresh={refresh} initial={settings} watch={{ ...watch,
      lastError, lastRunAt: '2026-11-30T09:00:00.000Z',
    }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Monitoring. Not monitored')
    expect(screen.getByText('Last completed check').nextElementSibling).toHaveTextContent('9:00 AM UTC')
    expect(screen.queryByText(lastError)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set up monitoring' })).toBeVisible()
  })
  it('opens schedule setup without starting monitoring until the owner saves', async () => {
    const fetchMock = mockOptions(() => respond({ ok: true, interval: 'weekly' }))
    vi.stubGlobal('fetch', fetchMock)
    renderControls()
    fireEvent.click(screen.getByRole('button', { name: 'Set up monitoring' }))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Check frequency' })).toBeEnabled())
    expect(fetchMock.mock.calls.every(([, options]) => options?.method !== 'POST')).toBe(true)
    await choose('Weekly')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/sites/site-1/watch', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ interval: 'weekly' }),
    })))
  })

  it('keeps the full review retry distinct from the next priority check and the last completion', () => {
    const { watch, settings } = siteViewFixture()
    render(<SiteSettingsControls siteId="site-1" onRefresh={refresh} initial={settings} watch={{ ...watch,
      state: 'delayed', label: 'Full review delayed', interval: 'hourly', nextRunAt: '2026-11-30T10:00:00.000Z',
      lastRunAt: '2026-11-30T09:00:00.000Z', reviewRecovery: { retryAt: '2026-11-30T12:00:00.000Z', priorityCheckAt: '2026-11-30T10:00:00.000Z' },
    }} />)
    expect(screen.getByText('Full review delayed').querySelector('i')).toHaveAttribute('data-attention', 'true')
    expect(screen.getByText('Next priority check').nextElementSibling).toHaveTextContent('10:00 AM UTC')
    expect(screen.getByText('Full review retry').nextElementSibling).toHaveTextContent('12:00 PM UTC')
    expect(screen.getByText('Last completed check').nextElementSibling).toHaveTextContent('9:00 AM UTC')
  })

  it('shows the saved frequency while the first scheduled check is pending', () => {
    const { watch, settings } = siteViewFixture()
    const nextRunAt = '2026-12-07T09:00:00.000Z'
    const element = (lastRunAt: string | null) => <SiteSettingsControls siteId="site-1" onRefresh={refresh} initial={settings}
      watch={{ ...watch, state: 'watching', label: lastRunAt ? 'Weekly' : 'First scheduled check pending', interval: 'weekly', nextRunAt, lastRunAt }} />
    const settingsView = render(element(null))
    expect(screen.getByRole('status')).toHaveTextContent('Monitoring. First scheduled check pending')
    expect(screen.getByText('First scheduled check pending').querySelector('i')).toHaveAttribute('data-active', 'false')
    expect(screen.getByText('Check frequency').nextElementSibling).toHaveTextContent('Weekly')
    expect(screen.queryByText('Next check')).not.toBeInTheDocument()
    expect(screen.queryByText('Last completed check')).not.toBeInTheDocument()

    settingsView.rerender(element('2026-11-30T09:00:00.000Z'))
    expect(screen.getByRole('status')).toHaveTextContent('Monitoring. Weekly')
    expect(screen.getByText('Weekly').querySelector('i')).toHaveAttribute('data-active', 'true')
    expect(screen.getByText('Next check')).toBeVisible()
    expect(screen.getByText('Last completed check')).toBeVisible()
  })
  afterEach(() => vi.unstubAllGlobals())
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows the current Watch page and saves a verified change through owner Settings', async () => {
    const checkAddress = 'https://example.com/booking'
    const fetchMock = vi.fn(async () => respond({ ok: true, checkAddress }))
    vi.stubGlobal('fetch', fetchMock)
    const { watch, settings } = siteViewFixture()
    const element = (address: string) => <SiteSettingsControls siteId="site-1" onRefresh={onRefresh} initial={settings}
      watch={watch} websiteAddress={address} />
    const onRefresh = vi.fn(async () => panel.rerender(element(checkAddress)))
    const panel = render(element('https://example.com/pricing'))
    const input = screen.getByRole('textbox', { name: 'Page to check' })
    const save = screen.getByRole('button', { name: 'Save page to check' })
    expect(input).toHaveValue('https://example.com/pricing')
    expect(save).toBeDisabled()
    fireEvent.change(input, { target: { value: 'https://example.com/booking?access=temporary' } })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(save).toBeDisabled()
    fireEvent.change(input, { target: { value: 'example.com/booking' } })
    fireEvent.click(save)
    expect(await screen.findByText('Check address saved.')).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith('/api/sites/site-1/settings', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ checkAddress }),
    }))
    await waitFor(() => expect(input).toHaveValue(checkAddress))
    expect(save).toBeDisabled()
  })

  it.each(['suggestion', 'custom name'])('saves the %s through owner Settings and updates the name after refresh', async choice => {
    const observedName = 'Northside Bookkeeping'
    const savedName = choice === 'suggestion' ? observedName : 'Northside client site'
    const observation = { name: observedName, observedAt: '2026-11-30T10:00:00.000Z' }
    const fetchMock = vi.fn(async () => respond({ ok: true, siteName: savedName }))
    vi.stubGlobal('fetch', fetchMock)
    const onRefresh = vi.fn(async () => panel.rerender(<SiteIdentitySettingsPanel siteId="site-1" name={savedName} onRefresh={onRefresh} />))
    const panel = render(<SiteIdentitySettingsPanel siteId="site-1" name="example.com" observation={observation} onRefresh={onRefresh} />)
    const input = screen.getByRole('textbox', { name: 'Name in FixFlags' })
    const save = screen.getByRole('button', { name: 'Save name' })
    expect(input).toHaveValue('example.com')
    expect(save).toBeDisabled()
    expect(screen.getByText(observedName)).toBeVisible()
    if (choice === 'suggestion') fireEvent.click(screen.getByRole('button', { name: 'Use suggested name' }))
    else {
      fireEvent.change(input, { target: { value: savedName } })
      fireEvent.click(save)
    }
    await waitFor(() => expect(input).toHaveValue(savedName))
    expect(fetchMock).toHaveBeenCalledWith('/api/sites/site-1/settings', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ siteName: savedName }),
    }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Website name saved.')).toBeVisible()
  })

  it('shows concise integration purposes and the available connection action', () => {
    renderControls(true, true)
    expect(screen.getByText('Storefront and checkout')).not.toBeVisible()
    fireEvent.click(screen.getByText('More integrations'))
    expect(screen.getByText('Storefront and checkout')).toBeVisible()
    expect(screen.getByText('Page traffic')).toBeVisible()
    expect(screen.getByText('Search traffic')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Manage GitHub connection' })).toHaveTextContent('Connect')
    expect(screen.queryByText(/Planned:/)).not.toBeInTheDocument()
    expect(screen.getAllByText('Coming soon')).toHaveLength(9)
  })

  it.each([
    ['connected', true, 'Manage'], ['revoked', true, 'Reconnect'], ['not_connected', true, 'Connect'], ['revoked', false, 'Manage'],
  ] as const)('shows the actual %s GitHub state when configured is %s', (status, configured, label) => {
    render(<SiteIntegrationsPanel {...siteViewFixture().settings} github={{ configured, status, login: 'site-owner' }} onDisconnectShopify={vi.fn()} onDisconnectGoogle={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'Manage GitHub connection' })).toHaveTextContent(label)
    if (status === 'connected') expect(screen.getByText('site-owner')).toBeVisible()
  })

  it('does not offer a connection when GitHub setup is unavailable', () => {
    render(<SiteIntegrationsPanel {...siteViewFixture().settings} github={{ configured: false, status: 'not_connected', login: null }} onDisconnectShopify={vi.fn()} onDisconnectGoogle={vi.fn()} />)
    expect(screen.queryByRole('link', { name: 'Manage GitHub connection' })).not.toBeInTheDocument()
    expect(screen.getByText('Unavailable')).toBeVisible()
  })

  it('persists notification preferences through the signed-in settings API', async () => {
    const fetchMock = vi.fn(async () => respond({ ok: true, notificationLevel: 'OFF', notifyOnRecovery: true }))
    vi.stubGlobal('fetch', fetchMock)
    renderControls(false, false, { notificationLevel: 'OFF', notifyOnRecovery: true })
    fireEvent.change(screen.getByRole('combobox', { name: 'Email me' }), { target: { value: 'OFF' } })
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Email me' })).toHaveValue('OFF'))
    expect(fetchMock).toHaveBeenCalledWith('/api/sites/site-1/settings', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ notificationLevel: 'OFF' }),
    }))
    expect(screen.getByRole('checkbox', { name: /when a fix is verified/ })).toBeDisabled()
    expect(refresh).toHaveBeenCalled()
  })

  it('retains the saved notification preference when a change is rejected', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond({ error: 'Settings could not be saved.' }, 503)))
    renderControls()
    fireEvent.change(screen.getByRole('combobox', { name: 'Email me' }), { target: { value: 'OFF' } })
    expect(await screen.findByText('Settings could not be saved.')).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Email me' })).toHaveValue('FLAGS')
    expect(screen.getByRole('checkbox', { name: /when a fix is verified/ })).toBeEnabled()
    expect(refresh).not.toHaveBeenCalled()
  })

  it.each([
    [null, 'CONTACT', 'Let FixFlags choose', 'Getting in touch'],
    ['PRICING', null, 'Comparing prices', 'Let FixFlags choose'],
  ] as const)('saves a customer journey change from %s to %s', async (before, after, initialLabel, savedLabel) => {
    const fetchMock = vi.fn(async () => respond({ ok: true, journeyFocus: after }))
    vi.stubGlobal('fetch', fetchMock)
    renderControls(false, false, { journeyFocus: after }, before)
    const select = screen.getByRole('combobox', { name: 'What matters most?' })
    expect(select).toHaveDisplayValue(initialLabel)
    fireEvent.change(select, { target: { value: after ?? '' } })
    expect(await screen.findByText('Customer journey saved for new reviews.')).toBeVisible()
    expect(select).toHaveDisplayValue(savedLabel)
    expect(fetchMock).toHaveBeenCalledWith('/api/sites/site-1/settings', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ journeyFocus: after }),
    }))
  })

  it('keeps the last saved journey when a response confirms a different choice', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond({ ok: true, journeyFocus: 'SIGNUP' })))
    renderControls()
    const select = screen.getByRole('combobox', { name: 'What matters most?' })
    fireEvent.change(select, { target: { value: 'CONTACT' } })
    expect(await screen.findByText('FixFlags could not confirm the saved journey. Try again.')).toBeVisible()
    expect(select).toHaveDisplayValue('Let FixFlags choose')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('describes the public check behind automatic ordering and hides the suggestion for an explicit choice', () => {
    const observation = { focus: 'CONTACT', observedAt: '2026-11-29T12:00:00.000Z' } as const
    const props = { busy: false, observation, onChange: vi.fn() }
    const view = render(<SiteJourneySettingsPanel {...props} focus={null} />)
    expect(screen.getByRole('combobox', { name: 'What matters most?' }))
      .toHaveAccessibleDescription('The public check on Nov 29, 2026, 12:00 PM UTC followed a contact link.')
    view.rerender(<SiteJourneySettingsPanel {...props} focus="PRICING" />)
    expect(screen.getByRole('combobox', { name: 'What matters most?' })).toHaveDisplayValue('Comparing prices')
    expect(screen.queryByText(/followed a contact link/)).not.toBeInTheDocument()
  })

  it('does not claim a different cadence than the one clicked', async () => {
    const fetchMock = mockOptions(() => respond({ ok: true, interval: 'daily' }))
    vi.stubGlobal('fetch', fetchMock)

    renderControls()
    await choose('Daily')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sites/site-1/watch',
      expect.objectContaining({ body: JSON.stringify({ interval: 'daily' }) })
    )
    expect(screen.queryByText(DAILY_ON_FREE)).not.toBeInTheDocument()
  })

  it('shows why a cadence above the plan was not applied, with a route to it', async () => {
    vi.stubGlobal(
      'fetch',
      mockOptions(() =>
        respond({
          ok: true,
          interval: 'weekly',
          requested: 'daily',
          code: 'INTERVAL_NOT_ALLOWED',
          message: DAILY_ON_FREE,
        })
      )
    )

    renderControls()
    // The applied cadence is stated, and the reason is stated next to it.
    await choose('Daily')
    await screen.findByText(DAILY_ON_FREE)

    expect(screen.getByText(DAILY_ON_FREE)).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: SCAN_LIMIT_GATE.upgrade.secondaryCta })
    ).toHaveAttribute('href', '/pricing')
  })

  it('clears the notice once an allowed cadence is saved', async () => {
    const save = vi.fn().mockResolvedValueOnce(
        respond({
          ok: true,
          interval: 'weekly',
          requested: 'daily',
          code: 'INTERVAL_NOT_ALLOWED',
          message: DAILY_ON_FREE,
        })
      )
      .mockResolvedValueOnce(respond({ ok: true, interval: 'weekly' }))
    vi.stubGlobal('fetch', mockOptions(save))

    renderControls()
    await choose('Daily')
    await screen.findByText(DAILY_ON_FREE)
    expect(screen.getByText(DAILY_ON_FREE)).toBeInTheDocument()

    await choose('Weekly')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText(DAILY_ON_FREE)).not.toBeInTheDocument()
    expect(refresh).toHaveBeenCalled()
  })

  it('shows the server reason for a rejected save', async () => {
    vi.stubGlobal(
      'fetch',
      mockOptions(() =>
        respond(
          { code: 'WATCH_UNAVAILABLE', message: 'WATCH_UNAVAILABLE: Redis is not configured' },
          503
        )
      )
    )

    renderControls()
    await choose('Daily')
    expect(await screen.findByText('WATCH_UNAVAILABLE: Redis is not configured')).toBeVisible()
  })

  it('keeps the sign-in prompt when the session is gone', async () => {
    vi.stubGlobal(
      'fetch',
      mockOptions(() =>
        respond({ error: 'Sign in to keep watching this Site.', signup: true }, 401)
      )
    )

    renderControls()
    await choose('Daily')
    expect(await screen.findByText('Sign in to keep watching this Site.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in?next=%2Fsites%2Fsite-1')
  })
})
