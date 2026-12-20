import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const redeemInvite = vi.hoisted(() => vi.fn())
const getSession = vi.hoisted(() => vi.fn())
const enforceRateLimit = vi.hoisted(() => vi.fn())
const requestClientId = vi.hoisted(() => vi.fn(() => 'client-1'))
const upsertPaidPlanWaitlistEntry = vi.hoisted(() => vi.fn())
const changeEmail = vi.hoisted(() => vi.fn())
const recordSiteLifecycleEvent = vi.hoisted(() => vi.fn().mockResolvedValue({}))
vi.mock('@/lib/analytics/site-events', () => ({ recordSiteLifecycleEvent }))

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession, changeEmail } } }))
vi.mock('@/lib/security/rate-limit', () => ({
  enforceRateLimit,
  requestClientId,
}))
vi.mock('@/lib/billing/waitlist', () => ({ upsertPaidPlanWaitlistEntry, redeemInvite }))
const send = vi.hoisted(() => vi.fn().mockResolvedValue({ error: null }))
vi.mock('@/lib/email/client', () => ({ resend: { emails: { send } } }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

import { POST } from '../route'

function postReq(body: unknown) {
  return {
    headers: new Headers(),
    json: async () => body,
  } as unknown as NextRequest
}

describe('POST /api/stripe/waitlist', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    enforceRateLimit.mockResolvedValue({ exceeded: false })
    upsertPaidPlanWaitlistEntry.mockResolvedValue({
      id: 'entry-1',
      discountTier: 1,
    })
  })

  it('accepts a personal invitation only for the current account and returns an account receipt', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1', email: 'owner@example.com' } })
    redeemInvite.mockResolvedValue({ ok: true, mode: 'entry', batch: 1 })
    const response = await POST(postReq({ plan: 'BUILDER', code: 'abcdefgh', email: 'contact@example.com' }))
    expect(redeemInvite).toHaveBeenCalledWith({
      userId: 'user-1', plan: 'BUILDER', code: 'abcdefgh', email: 'owner@example.com',
    })
    expect(await response.json()).toEqual({ ok: true, mode: 'redeemed', account: true })
    expect(upsertPaidPlanWaitlistEntry).not.toHaveBeenCalled()
    expect(changeEmail).not.toHaveBeenCalled()
  })

  it('requires a signed-in session', async () => {
    getSession.mockResolvedValue(null)
    const response = await POST(postReq({ plan: 'BUILDER' }))
    expect(response.status).toBe(401)
    expect(upsertPaidPlanWaitlistEntry).not.toHaveBeenCalled()
    expect(changeEmail).not.toHaveBeenCalled()
  })

  it('records the captured email, plan, source, and campaign', async () => {
    getSession.mockResolvedValue({
      user: { id: 'user-1', email: 'account@example.com', name: 'Builder' },
    })
    const response = await POST(
      postReq({
        plan: 'BUILDER',
        source: 'waitlist',
        campaign: 'ph_2026',
        email: 'captured@example.com',
      })
    )
    expect(response.status).toBe(200)
    expect(upsertPaidPlanWaitlistEntry).toHaveBeenCalledWith({
      userId: 'user-1',
      plan: 'BUILDER',
      email: 'captured@example.com',
      source: 'waitlist',
      campaign: 'ph_2026',
    })
  })

  it('falls back to the account email when no email is sent', async () => {
    getSession.mockResolvedValue({
      user: { id: 'user-1', email: 'account@example.com', name: 'Builder' },
    })
    const response = await POST(postReq({ plan: 'TEAM', source: 'pricing' }))
    expect(response.status).toBe(200)
    expect(recordSiteLifecycleEvent).toHaveBeenCalledWith(expect.objectContaining({ name: 'waitlist_interest_recorded', properties: expect.objectContaining({ plannedPrice: '$149', plan: 'TEAM' }) }))
    expect(upsertPaidPlanWaitlistEntry).toHaveBeenCalledWith({
      userId: 'user-1',
      plan: 'TEAM',
      email: 'account@example.com',
      source: 'pricing',
      campaign: undefined,
    })
  })

  it('keeps a different contact address separate from the account sign-in address', async () => {
    getSession.mockResolvedValue({
      user: { id: 'user-1', email: 'xyz@privaterelay.appleid.com', name: 'Builder' },
    })
    const response = await POST(
      postReq({ plan: 'BUILDER', email: 'real@example.com' })
    )
    expect(response.status).toBe(200)
    expect(changeEmail).not.toHaveBeenCalled()
    expect(upsertPaidPlanWaitlistEntry).toHaveBeenCalledWith(expect.objectContaining({ email: 'real@example.com' }))
  })

  it('does not attach when the captured email equals the account email', async () => {
    getSession.mockResolvedValue({
      user: { id: 'user-1', email: 'same@example.com', name: 'Builder' },
    })
    const response = await POST(postReq({ plan: 'BUILDER', email: 'same@example.com' }))
    expect(response.status).toBe(200)
    expect(changeEmail).not.toHaveBeenCalled()
  })

  it('keeps Agency pricing in the receipt while retaining the shared Team cohort', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1', email: 'account@example.com' } })
    const response = await POST(postReq({ plan: 'TEAM', source: 'waitlist-agency' }))
    expect(response.status).toBe(200)
    expect(upsertPaidPlanWaitlistEntry).toHaveBeenCalledWith(expect.objectContaining({ plan: 'TEAM', source: 'waitlist-agency' }))
    expect(recordSiteLifecycleEvent).toHaveBeenCalledWith(expect.objectContaining({
      properties: expect.objectContaining({ plan: 'AGENCY', plannedPrice: '$399' }),
    }))
  })

  it('rejects invalid plans', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1', email: 'builder@example.com' } })
    const response = await POST(postReq({ plan: 'FREE' }))
    expect(response.status).toBe(400)
  })
})

it('keeps the recorded join when confirmation delivery fails and includes no account or discount claim', async () => {
  vi.clearAllMocks()
  getSession.mockResolvedValue({ user: { id: 'user-1', name: 'Private name', email: 'account@example.com' } })
  upsertPaidPlanWaitlistEntry.mockResolvedValue({ id: 'record', discountTier: null, batch: null })
  send.mockRejectedValueOnce(new Error('Delivery unavailable'))
  const response = await POST(postReq({ plan: 'BUILDER', email: 'contact@example.com' }))
  expect(await response.json()).toEqual({ ok: true })
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'contact@example.com', subject: expect.stringContaining('Pro') }))
  const receipt = send.mock.calls.find(([message]) => message.to === 'contact@example.com')![0]
  expect(receipt.html).not.toMatch(/Private name|spot is locked|25% off|free account stays active/)
  expect(changeEmail).not.toHaveBeenCalled()
})
