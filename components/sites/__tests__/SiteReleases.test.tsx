import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SiteReleases } from '../SiteReleases'
import { RELEASE_COPY as C } from '@/lib/marketing/copy/release-checks'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const head = 'a'.repeat(40), base = 'b'.repeat(40)
const binding = { id: 'original', repository: 'example/shop', releases: [head, base].map((revision, index) => ({
  id: String(index), revision, status: 'admitted', run: 'COMPLETED', reportedAt: '2026-12-14T09:00:00Z',
})) }

it('can remove data while checks are disabled and requires confirmation', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ slug: null, binding }))
    .mockResolvedValueOnce(Response.json({ disconnected: true }))
  vi.stubGlobal('fetch', request)
  render(<SiteReleases siteId="site" />)
  fireEvent.click(await screen.findByText(C.disconnect))
  expect(screen.queryByText(C.compare)).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText(C.confirm))
  expect(await screen.findByText(C.removed)).toBeTruthy()
  expect(request).toHaveBeenLastCalledWith('/api/integrations/release?site=site', expect.objectContaining({ method: 'DELETE', body: JSON.stringify({ binding: 'original' }) }))
  expect(screen.queryByText(binding.repository)).toBeNull()
})

it('labels an unconfirmed revision and never shows a comparison for a stale release pair', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ slug: 'app', binding }))
    .mockResolvedValueOnce(Response.json({ status: 'compared', before: '1', after: '0', files: ['apps/web/contact.ts'], base, head, markersMatched: false }))
    .mockResolvedValueOnce(Response.json({ status: 'compared', before: '1', after: 'replacement', files: ['other.ts'], base, head, markersMatched: true }))
  vi.stubGlobal('fetch', request)
  render(<SiteReleases siteId="site" timeline />)
  fireEvent.change(await screen.findByLabelText(C.directory), { target: { value: 'apps/web' } })
  fireEvent.click(screen.getByText(C.compare))
  expect(await screen.findByText(C.unverifiedMatches)).toBeTruthy()
  expect(screen.getByText('apps/web/contact.ts').getAttribute('href')).toBe('https://github.com/example/shop/blob/' + head + '/apps/web/contact.ts')
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ before: '1', after: '0', directory: 'apps/web' })
  fireEvent.click(screen.getByText(C.compare))
  expect(await screen.findByText(C.reason.stale)).toBeTruthy()
  expect(screen.queryByText('other.ts')).toBeNull()
  expect(screen.queryByText('apps/web/contact.ts')).toBeNull()
})

it('keeps history on Timeline and recovers from a failed initial read', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json({ slug: 'app', binding })))
  render(<SiteReleases siteId="site" />)
  fireEvent.click(await screen.findByText(C.retry))
  expect((await screen.findByText(C.history)).getAttribute('href')).toBe('/sites/site?view=timeline')
  expect(screen.queryByText(C.compare)).toBeNull()
})

it('separates missing evidence, provider failure and completed comparisons', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ slug: 'app', binding }))
    .mockResolvedValueOnce(Response.json({ status: 'noDestination' }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ status: 'compared', before: '1', after: '0', files: [], head, base, markersMatched: true }))
  vi.stubGlobal('fetch', request)
  render(<SiteReleases siteId="site" timeline />)
  fireEvent.change(await screen.findByLabelText(C.directory), { target: { value: '../' } })
  fireEvent.click(screen.getByText(C.compare))
  expect(await screen.findByText(C.invalidFolder)).toBeTruthy()
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByLabelText(C.directory), { target: { value: '' } })
  for (const message of [C.reason.noDestination, C.compareFailure, C.noMatch]) {
    fireEvent.click(screen.getByText(C.compare))
    expect(await screen.findByText(message)).toBeTruthy()
  }
})

it('requires a refresh and new confirmation after a concurrent reconnect', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ slug: 'app', binding }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ slug: 'app', binding: { ...binding, id: 'new', repository: 'example/other' } }))
  vi.stubGlobal('fetch', request)
  render(<SiteReleases siteId="site" />)
  fireEvent.click(await screen.findByText(C.disconnect))
  fireEvent.click(screen.getByText(C.confirm))
  expect(await screen.findByText(C.changed)).toBeTruthy()
  expect(screen.queryByText(C.disconnect)).toBeNull()
  fireEvent.click(screen.getByText(C.refresh))
  expect(await screen.findByText('example/other')).toBeTruthy()
  expect(screen.queryByText(C.confirm)).toBeNull()
})
