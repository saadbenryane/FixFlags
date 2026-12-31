import { beforeEach, describe, expect, it, vi } from 'vitest'

const getSession = vi.hoisted(() => vi.fn())
const findUnique = vi.hoisted(() => vi.fn())
const recordRateLimit = vi.hoisted(() => vi.fn())
const serializeMeUser = vi.hoisted(() => vi.fn())
const claimAnonymousAudits = vi.hoisted(() => vi.fn())
const peekAnonymousAudits = vi.hoisted(() => vi.fn())
const enforceRateLimit = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession } } }))
vi.mock('@/lib/db', () => ({ prisma: { user: { findUnique } } }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/security/rate-limit', () => ({
  recordRateLimit,
  enforceRateLimit,
  requestClientId: () => 'test-client',
}))
vi.mock('@/lib/auth/me-user', () => ({
  meUserSelect: { id: true },
  serializeMeUser,
}))
vi.mock('@/lib/audit/claim-anonymous', () => ({ claimAnonymousAudits, peekAnonymousAudits, ClaimSelectionChanged: class extends Error {} }))

import { GET } from '@/app/api/me/route'
import { GET as PEEK, POST } from '@/app/api/me/claim/route'
import { ProductLimitReached } from '@/lib/billing/product-capacity'

describe('/api/me', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getSession.mockResolvedValue({
      user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
    })
    findUnique.mockResolvedValue({ id: 'user-1' })
    serializeMeUser.mockResolvedValue({ id: 'user-1', email: 'person@example.com' })
    claimAnonymousAudits.mockResolvedValue(2)
    peekAnonymousAudits.mockResolvedValue({ hostnames: ['example.com'], hasFreeSlot: true })
  })

  it('keeps GET read-only even when a legacy claim query is present', async () => {
    const response = await GET(new Request('http://localhost/api/me?claim=1', {
      headers: { cookie: 'better-auth.session_token=verified-by-auth' },
    }))
    expect(response.status).toBe(200)
    expect(claimAnonymousAudits).not.toHaveBeenCalled()
    expect(await response.json()).toEqual({
      user: { id: 'user-1', email: 'person@example.com' },
    })
  })

  it('returns an anonymous state without touching session dependencies when no cookie exists', async () => {
    const response = await GET(new Request('http://localhost/api/me'))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ user: null })
    expect(recordRateLimit).not.toHaveBeenCalled()
    expect(getSession).not.toHaveBeenCalled()
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('claims only through authenticated POST and returns refreshed user state', async () => {
    const response = await POST(new Request('http://localhost/api/me/claim', { method: 'POST', body: JSON.stringify({ confirm: true }) }))
    expect(response.status).toBe(200)
    expect(claimAnonymousAudits).toHaveBeenCalledOnce()
    expect(claimAnonymousAudits).toHaveBeenCalledWith('user-1', { requireFreeSlot: true })
    expect(await response.json()).toEqual({
      claimedCount: 2,
      user: { id: 'user-1', email: 'person@example.com' },
    })
  })

  it('rejects an unauthenticated claim without mutating audits', async () => {
    getSession.mockResolvedValue(null)
    const response = await POST(new Request('http://localhost/api/me/claim', { method: 'POST', body: JSON.stringify({ confirm: true }) }))
    expect(response.status).toBe(401)
    expect(claimAnonymousAudits).not.toHaveBeenCalled()
  })

  it('returns a clear Product limit when a claim would add another Product', async () => {
    claimAnonymousAudits.mockRejectedValue(new ProductLimitReached(1))

    const response = await POST(new Request('http://localhost/api/me/claim', { method: 'POST', body: JSON.stringify({ confirm: true }) }))

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'PROJECT_LIMIT' })
  })

  it.each([undefined, {}, { confirm: false }, { confirm: 'true' }])('does not attach without explicit true confirmation: %s', async body => {
    const response = await POST(new Request('http://localhost/api/me/claim', {
      method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ claimedCount: 0 })
    expect(claimAnonymousAudits).not.toHaveBeenCalled()
  })

  it.each([{ accountId: 'other', hostname: 'example.com' }, { accountId: 'user-1', hostname: '' }, { hostname: 'example.com' }])('rejects a changed account or incomplete selection %o', async selection => {
    const response = await POST(new Request('http://localhost/api/me/claim', { method: 'POST', body: JSON.stringify({ confirm: true, ...selection }) }))
    expect(response.status).toBe(412)
    expect(claimAnonymousAudits).not.toHaveBeenCalled()
  })

  it('passes only the confirmed host to the signed claim transaction', async () => {
    const body = JSON.stringify({ confirm: true, accountId: 'user-1', hostname: 'example.com' })
    const response = await POST(new Request('http://localhost/api/me/claim', { method: 'POST', body }))
    expect(response.status).toBe(200)
    expect(claimAnonymousAudits).toHaveBeenCalledWith('user-1', { requireFreeSlot: true, hostname: 'example.com' })
  })

  it('peek writes nothing and returns cookie-proven pending hosts', async () => {
    const response = await PEEK()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await response.json()).toEqual({ hostnames: ['example.com'], hasFreeSlot: true, accountId: 'user-1' })
    expect(peekAnonymousAudits).toHaveBeenCalledWith('user-1')
    expect(claimAnonymousAudits).not.toHaveBeenCalled()
    expect(enforceRateLimit).not.toHaveBeenCalled()
  })

  it('rejects an unauthenticated peek without reading the cookie claim', async () => {
    getSession.mockResolvedValue(null)
    const response = await PEEK()
    expect(response.status).toBe(401)
    expect(peekAnonymousAudits).not.toHaveBeenCalled()
  })
})
