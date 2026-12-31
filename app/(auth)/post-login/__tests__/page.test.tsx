import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import PostLoginPage from '../page'
import { MeProvider, type MeUser } from '@/hooks/useMe'
import { AUTH } from '@/lib/marketing/copy/auth'

const mocks = vi.hoisted(() => ({ query: new URLSearchParams(), replace: vi.fn(), push: vi.fn(), track: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace, push: mocks.push }), useSearchParams: () => mocks.query }))
vi.mock('@/hooks/useSiteAuthContext', () => ({ useSiteAuthContext: (next: string | null) => ({ isSiteContext: Boolean(next), hostname: 'example.com', siteHref: next }) }))
vi.mock('@/lib/analytics/events', () => ({ trackEvent: mocks.track }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

function account(): MeUser {
  return { id: 'account-b', email: 'b@example.invalid', name: 'B', plan: 'FREE', role: 'user', isAdmin: false,
    checks: { used: 0, pending: 0, limit: 5, isUnlimited: false, remaining: 5, periodStart: '2026-11-01T00:00:00Z', periodEnd: '2026-12-01T00:00:00Z' },
    entitlements: { canExportSummary: true, canAccessPaidFeatures: false, canMonitor: true, canWatchProduct: true }, vibecodingLevel: null, preferredTools: [] }
}
function Fixture() { return <MeProvider initialUser={null}><PostLoginPage /></MeProvider> }
const destination = '/sites/original?category=search#evidence'

beforeEach(() => { vi.clearAllMocks(); mocks.query = new URLSearchParams({ signup: '1', next: destination }) })
afterEach(() => vi.unstubAllGlobals())

it('/post-login prompts and does not POST a claim until Add', async () => {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/me/claim' && options?.method === 'POST') return Response.json({ user: account(), claimedCount: 1 })
    if (url === '/api/me/claim') return Response.json({ hostnames: ['example.com'], hasFreeSlot: true, accountId: 'account-b' })
    throw new Error(`Unexpected request ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  render(<StrictMode><Fixture /></StrictMode>)
  expect(await screen.findByText(AUTH.postLogin.claimPrompt('example.com'))).toBeVisible()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(mocks.replace).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: AUTH.postLogin.claimAdd }))
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(destination))
  expect(fetch.mock.calls.filter(([url, options]) => url === '/api/me/claim' && options?.method === 'POST')).toHaveLength(1)
  expect(fetch).toHaveBeenCalledWith('/api/me/claim', expect.objectContaining({ method: 'POST', body: '{"confirm":true,"accountId":"account-b","hostname":"example.com"}' }))
})

it('Not now continues without attaching or posting a claim', async () => {
  const fetch = vi.fn(async (url: string) => url === '/api/me/claim'
    ? Response.json({ hostnames: ['example.com'], hasFreeSlot: true, accountId: 'account-b' })
    : Response.json({ user: account() }))
  vi.stubGlobal('fetch', fetch)
  render(<Fixture />)
  fireEvent.click(await screen.findByRole('button', { name: AUTH.postLogin.claimNotNow }))
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(destination))
  expect(fetch.mock.calls.filter(([url, options]) => url === '/api/me/claim' && options?.method === 'POST')).toHaveLength(0)
})

it.each([
  ['no cookie', { hostnames: [], hasFreeSlot: false }],
  ['at the cap', { hostnames: ['example.com'], hasFreeSlot: false }],
])('%s continues without a prompt or claim', async (_label, peek) => {
  const fetch = vi.fn(async (url: string) => url === '/api/me/claim' ? Response.json(peek) : Response.json({ user: account() }))
  vi.stubGlobal('fetch', fetch)
  render(<Fixture />)
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(destination))
  expect(screen.queryByRole('button', { name: AUTH.postLogin.claimAdd })).not.toBeInTheDocument()
  expect(fetch.mock.calls.filter(([url, options]) => url === '/api/me/claim' && options?.method === 'POST')).toHaveLength(0)
})

it('lets a general sign-in choose one website without defaulting to an inherited report', async () => {
  mocks.query = new URLSearchParams()
  const fetch = vi.fn(async (_url: string, options?: RequestInit) => options?.method === 'POST'
    ? Response.json({ user: account(), claimedCount: 1 })
    : Response.json({ hostnames: ['other.example', 'example.com'], hasFreeSlot: true, accountId: 'account-b' }))
  vi.stubGlobal('fetch', fetch)
  render(<Fixture />)
  const add = await screen.findByRole('button', { name: AUTH.postLogin.claimAdd })
  expect(add).toBeDisabled()
  fireEvent.click(screen.getByRole('radio', { name: 'example.com' }))
  expect(fetch).toHaveBeenCalledTimes(1)
  fireEvent.click(add)
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce())
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({ confirm: true, accountId: 'account-b', hostname: 'example.com' })
})

it('selects the return website and requests fresh confirmation if the session changes', async () => {
  const fetch = vi.fn(async (_url: string, options?: RequestInit) => options?.method === 'POST'
    ? Response.json({ code: 'CLAIM_CHANGED', message: 'Expired' }, { status: 412 })
    : Response.json({ hostnames: ['different.example', 'example.com'], hasFreeSlot: true, accountId: 'account-b' }))
  vi.stubGlobal('fetch', fetch)
  render(<Fixture />)
  expect(await screen.findByRole('radio', { name: 'example.com' })).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: AUTH.postLogin.claimAdd }))
  expect(await screen.findByRole('alert')).toHaveTextContent(AUTH.me.claimChanged)
  expect(mocks.replace).not.toHaveBeenCalled()
})
