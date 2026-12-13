import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { NextRequest } from 'next/server'

const {
  mockFindUniqueProcessed,
  mockCreateProcessed,
  mockUserFindUnique,
  mockUserFindFirst,
  mockUserUpdate,
  mockStripeUsagePeriodChanges,
  mockCreditFindUnique,
  mockCreditUpdate,
  mockCreditDeleteMany,
  mockRefundPurchasedCredit,
  mockNotify,
  mockSubscriptionsRetrieve,
  mockInvoiceRetrieve,
  mockRefundList,
  mockConstructEvent,
  mockCreateLifecycle,
  mockWaitlistUpdateMany,
} = vi.hoisted(() => ({
  mockFindUniqueProcessed: vi.fn(),
  mockCreateProcessed: vi.fn(),
  mockUserFindUnique: vi.fn(),
  mockUserFindFirst: vi.fn(),
  mockUserUpdate: vi.fn(),
  mockStripeUsagePeriodChanges: vi.fn(),
  mockCreditFindUnique: vi.fn(),
  mockCreditUpdate: vi.fn(),
  mockCreditDeleteMany: vi.fn(),
  mockRefundPurchasedCredit: vi.fn(),
  mockNotify: vi.fn(),
  mockSubscriptionsRetrieve: vi.fn(),
  mockInvoiceRetrieve: vi.fn(),
  mockRefundList: vi.fn(),
  mockConstructEvent: vi.fn(),
  mockCreateLifecycle: vi.fn(),
  mockWaitlistUpdateMany: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  prisma: {
    billingSubscriptionSnapshot:{findUnique:vi.fn(async()=>null),upsert:vi.fn(async()=>({}))},
    billingLedgerEntry:{findUnique:vi.fn(async()=>null),findFirst:vi.fn(async()=>null),upsert:vi.fn(async()=>({}))},
    processedStripeEvent: {
      findUnique: mockFindUniqueProcessed,
      create: mockCreateProcessed,
    },
    user: {
      findUnique: mockUserFindUnique,
      findFirst: mockUserFindFirst,
      update: mockUserUpdate,
    },
    creditPurchase: {
      findUnique: mockCreditFindUnique,
      update: mockCreditUpdate,
      deleteMany: mockCreditDeleteMany,
    },
    subscriptionLifecycleEvent: {
      create: mockCreateLifecycle,
    },
    paidPlanWaitlistEntry: {
      updateMany: mockWaitlistUpdateMany,
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => unknown) =>
      cb({
        $executeRaw:vi.fn(),
        billingSubscriptionSnapshot:{findUnique:vi.fn(async()=>null),upsert:vi.fn(async()=>({}))},
    billingLedgerEntry:{findUnique:vi.fn(async()=>null),findFirst:vi.fn(async()=>null),upsert:vi.fn(async()=>({}))},
    processedStripeEvent: {
          findUnique: mockFindUniqueProcessed,
          create: mockCreateProcessed,
        },
        user: {
          findUnique: mockUserFindUnique,
          findUniqueOrThrow: mockUserFindUnique,
          findFirst: mockUserFindFirst,
          update: mockUserUpdate,
        },
        creditPurchase: {
          findUnique: mockCreditFindUnique,
          update: mockCreditUpdate,
          deleteMany: mockCreditDeleteMany,
        },
        subscriptionLifecycleEvent: {
          create: mockCreateLifecycle,
        },
        paidPlanWaitlistEntry: {
          updateMany: mockWaitlistUpdateMany,
        },
      })
    ),
  },
}))

vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    webhooks: { constructEvent: mockConstructEvent },
    subscriptions: { retrieve: mockSubscriptionsRetrieve },
    invoices: { retrieve: mockInvoiceRetrieve },
    refunds: { list: mockRefundList },
  }),
  planFromPriceId: (id: string) => {
    if (id === 'price_builder') return 'BUILDER'
    if (id === 'price_team') return 'TEAM'
    return null
  },
}))

vi.mock('@/lib/billing/usage-period', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/usage-period')>(),
  stripeUsagePeriodChanges: mockStripeUsagePeriodChanges,
}))

vi.mock('@/lib/billing/credits', () => ({
  refundPurchasedCredit: mockRefundPurchasedCredit,
}))

vi.mock('@/lib/billing/notify', () => ({
  notifyAdminPaymentFailed: mockNotify,
  notifyUserPaymentFailed: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

import { POST } from '../route'

const WEBHOOK_SECRET = 'whsec_test_secret'

function signBody(body: string): string {
  const timestamp = Math.floor(Date.now() / 1000)
  const payload = `${timestamp}.${body}`
  const sig = createHmac('sha256', WEBHOOK_SECRET).update(payload).digest('hex')
  return `t=${timestamp},v1=${sig}`
}

function makeRequest(body: string, signature?: string) {
  return new NextRequest('http://localhost/api/webhooks/stripe', {
    method: 'POST',
    body,
    headers: signature ? { 'stripe-signature': signature } : {},
  })
}

const baseUser = {
  id: 'user_1',
  email: 'a@example.com',
  plan: 'FREE',
  stripeCurrentPeriodEnd: null,
  stripeSubscriptionEventAt: null,
  licensedSiteQuantity: 0,
  subscriptionStatus: 'NONE',
  stripePriceId: null,
}

function subscriptionObject(status: string = 'active') {
  return {
    id: 'sub_1',
    customer: 'cus_1',
    status,
    metadata: { userId: 'user_1' },
    items: { data: [{ quantity: 2, price: { id: 'price_builder' } }] },
    current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
  process.env.STRIPE_SECRET_KEY = 'sk_test_x'
  mockFindUniqueProcessed.mockResolvedValue(null)
  mockCreateProcessed.mockResolvedValue({})
  mockCreateLifecycle.mockResolvedValue({})
  mockUserFindUnique.mockResolvedValue(baseUser)
  mockUserFindFirst.mockResolvedValue(baseUser)
  mockUserUpdate.mockResolvedValue({})
  mockStripeUsagePeriodChanges.mockReturnValue({})
  mockNotify.mockResolvedValue(undefined)
})

afterEach(() => {
  delete process.env.STRIPE_WEBHOOK_SECRET
  delete process.env.STRIPE_SECRET_KEY
})

describe('POST /api/webhooks/stripe', () => {
  it('rejects missing signature', async () => {
    const res = await POST(makeRequest('{}'))
    expect(res.status).toBe(400)
  })

  it('rejects bad signature', async () => {
    mockConstructEvent.mockImplementation(() => {
      throw new Error('bad sig')
    })
    const res = await POST(makeRequest('{}', 't=1,v1=bad'))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.message).toBe('Webhook signature verification failed')
    expect(JSON.stringify(body)).not.toContain('bad sig')
  })

  it('is idempotent on replay with same payload', async () => {
    const body = JSON.stringify({ id: 'evt_1' })
    const hash = await import('node:crypto').then((c) =>
      c.createHash('sha256').update(body).digest('hex')
    )
    mockFindUniqueProcessed.mockResolvedValue({ id: 'evt_1', payloadHash: hash })
    mockConstructEvent.mockReturnValue({ id: 'evt_1', type: 'customer.subscription.updated', data: { object: {} } })
    const res = await POST(makeRequest(body, signBody(body)))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.replay).toBe(true)
    expect(mockStripeUsagePeriodChanges).not.toHaveBeenCalled()
  })

  it('marks a same-payload replay discovered inside the transaction', async () => {
    const body = JSON.stringify({ id: 'evt_race' })
    const hash = await import('node:crypto').then((crypto) =>
      crypto.createHash('sha256').update(body).digest('hex')
    )
    mockFindUniqueProcessed
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'evt_race', payloadHash: hash })
    mockConstructEvent.mockReturnValue({
      id: 'evt_race',
      type: 'customer.subscription.updated',
      data: { object: {} },
    })

    const res = await POST(makeRequest(body, signBody(body)))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true, replay: true })
    expect(mockStripeUsagePeriodChanges).not.toHaveBeenCalled()
    expect(mockCreateProcessed).not.toHaveBeenCalled()
  })

  it('rejects a mismatched payload discovered inside the transaction', async () => {
    const body = JSON.stringify({ id: 'evt_race', value: 'current' })
    const otherHash = await import('node:crypto').then((crypto) =>
      crypto.createHash('sha256').update('different payload').digest('hex')
    )
    mockFindUniqueProcessed
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'evt_race', payloadHash: otherHash })
    mockConstructEvent.mockReturnValue({
      id: 'evt_race',
      type: 'customer.subscription.updated',
      data: { object: {} },
    })

    const res = await POST(makeRequest(body, signBody(body)))

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ message: 'Payload hash mismatch' })
    expect(mockStripeUsagePeriodChanges).not.toHaveBeenCalled()
    expect(mockCreateProcessed).not.toHaveBeenCalled()
  })

  it('licenses the Team bundle from the recognized price without trusting a site count in metadata', async () => {
    const subscription = { ...subscriptionObject(), metadata: { userId: 'user_1', offer: 'account-v1', licensed_site_quantity: '99' },
      items: { data: [{ quantity: 1, price: { id: 'price_team' } }] } }
    const event = { id: 'evt_team_bundle', created: Math.floor(Date.now() / 1000),
      type: 'customer.subscription.created', data: { object: subscription } }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)
    expect((await POST(makeRequest(body, signBody(body)))).status).toBe(200)
    expect(mockUserUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ accountPricedSubscription: true, licensedSiteQuantity: 5 }),
    }))
  })

  it('syncs subscription created to BUILDER', async () => {
    const event = {
      id: 'evt_sub',
      created: Math.floor(Date.now() / 1000),
      type: 'customer.subscription.created',
      data: { object: subscriptionObject('active') },
    }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)
    const res = await POST(makeRequest(body, signBody(body)))
    expect(res.status).toBe(200)
    expect(mockStripeUsagePeriodChanges).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user_1' }),
      expect.objectContaining({ plan: 'BUILDER', status: 'ACTIVE' })
    )
    expect(mockUserUpdate).toHaveBeenCalled()
    expect(mockUserUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ licensedSiteQuantity: 2 }),
    }))
    expect(mockCreateProcessed).toHaveBeenCalled()
    expect(mockCreateLifecycle).toHaveBeenCalledWith({
      data: expect.objectContaining({
        stripeEventId: 'evt_sub',
        type: 'SUBSCRIPTION_CREATED',
        previousPlan: 'FREE',
        plan: 'BUILDER',
        status: 'ACTIVE',
        siteQuantity: 2,
      }),
    })
  })

  it('grandfathers an active subscriber on their already-stored legacy price', async () => {
    mockUserFindUnique.mockResolvedValue({
      ...baseUser,
      plan: 'TEAM',
      stripePriceId: 'price_legacy_studio',
    })
    const subscription = subscriptionObject('active')
    subscription.items.data[0].price.id = 'price_legacy_studio'
    const event = {
      id: 'evt_legacy_sub',
      created: Math.floor(Date.now() / 1000),
      type: 'customer.subscription.updated',
      data: { object: subscription },
    }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)

    const res = await POST(makeRequest(body, signBody(body)))

    expect(res.status).toBe(200)
    expect(mockStripeUsagePeriodChanges).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user_1' }),
      expect.objectContaining({
        plan: 'TEAM',
        status: 'ACTIVE',
        priceId: 'price_legacy_studio',
      })
    )
  })

  it('records but does not apply an out-of-order subscription event', async () => {
    const now = Math.floor(Date.now() / 1000)
    mockUserFindUnique.mockResolvedValue({
      ...baseUser,
      plan: 'BUILDER',
      subscriptionStatus: 'ACTIVE',
      stripePriceId: 'price_builder',
      licensedSiteQuantity: 3,
      stripeSubscriptionEventAt: new Date((now + 60) * 1000),
    })
    const event = {
      id: 'evt_stale',
      created: now,
      type: 'customer.subscription.updated',
      data: { object: subscriptionObject('canceled') },
    }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)

    const res = await POST(makeRequest(body, signBody(body)))

    expect(res.status).toBe(200)
    expect(mockStripeUsagePeriodChanges).not.toHaveBeenCalled()
    expect(mockUserUpdate).not.toHaveBeenCalled()
    expect(mockCreateLifecycle).toHaveBeenCalledWith({
      data: expect.objectContaining({ stale: true, plan: 'BUILDER', siteQuantity: 3 }),
    })
  })

  it('acknowledges signed sandbox events on the public site without writing customer data', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://fixflags.com')
    try {
      const event = { id: 'evt_test', livemode: false, type: 'customer.subscription.created', data: { object: subscriptionObject() } }
      const body = JSON.stringify(event)
      mockConstructEvent.mockReturnValue(event)
      const res = await POST(makeRequest(body, signBody(body)))
      expect(await res.json()).toMatchObject({ ignored: true })
      expect(mockUserUpdate).not.toHaveBeenCalled()
      expect(mockCreateProcessed).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('reads the plan item period from current Stripe subscriptions', async () => {
    const subscription = subscriptionObject()
    const item = { ...subscription.items.data[0], current_period_start: 100, current_period_end: 200 }
    const event = { id: 'evt_period', created: 105, type: 'customer.subscription.created',
      data: { object: { ...subscription, items: { data: [item] }, current_period_end: undefined } } }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)
    expect((await POST(makeRequest(body, signBody(body)))).status).toBe(200)
    expect(mockStripeUsagePeriodChanges).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ start: new Date(100000), end: new Date(200000) }))
  })

  it('keeps first-payment declines retryable with no grant or renewal notice', async () => {
    const event = { id: 'evt_declined', created: 101, type: 'invoice.payment_failed',
      data: { object: { id: 'in_first', parent: { type: 'subscription_details' } } } }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)
    mockInvoiceRetrieve.mockResolvedValue({ subscription: 'sub_1' })
    mockSubscriptionsRetrieve.mockResolvedValue(subscriptionObject('incomplete'))
    expect((await POST(makeRequest(body, signBody(body)))).status).toBe(200)
    expect(mockInvoiceRetrieve).toHaveBeenCalledWith('in_first', {}, { apiVersion: '2025-02-24.acacia' })
    expect(mockSubscriptionsRetrieve).toHaveBeenCalledWith('sub_1')
    expect(mockUserUpdate).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('loads refunds omitted from charge events before closing the receipt', async () => {
    const event = { id: 'evt_refund', created: 120, type: 'charge.refunded',
      data: { object: { id: 'ch_1', payment_intent: 'pi_1', amount: 2900 } } }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)
    mockRefundList.mockReturnValue([{ id: 're_1', created: 120, currency: 'usd', status: 'succeeded', amount: 2900 }])
    expect((await POST(makeRequest(body, signBody(body)))).status).toBe(200)
    expect(mockRefundPurchasedCredit).toHaveBeenCalledWith(expect.anything(), 'pi_1',
      { refundedMinor: 2900, paidMinor: 2900 })
  })

  it('payment_failed syncs subscription and notifies admin', async () => {
    const pastDueSub = subscriptionObject('past_due')
    mockSubscriptionsRetrieve.mockResolvedValue(pastDueSub)
    const event = {
      id: 'evt_fail',
      created: Math.floor(Date.now() / 1000),
      type: 'invoice.payment_failed',
      data: { object: { subscription: 'sub_1' } },
    }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)
    const res = await POST(makeRequest(body, signBody(body)))
    expect(res.status).toBe(200)
    expect(mockSubscriptionsRetrieve).toHaveBeenCalledWith('sub_1')
    expect(mockStripeUsagePeriodChanges).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user_1' }),
      expect.objectContaining({ plan: 'FREE', status: 'PAST_DUE' })
    )
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user_1', subscriptionId: 'sub_1' })
    )
  })

  it('fulfills credit pack on checkout.session.completed', async () => {
    mockCreditFindUnique.mockResolvedValue({
      id: 'cp_1',
      status: 'PENDING',
      creditsPurchased: 10,
    })
    const event = {
      id: 'evt_credits',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_1',
          customer: 'cus_1',
          payment_intent: 'pi_1',
          payment_status:'paid',metadata: { type: 'credit_pack', userId: 'user_1', packId: 'pack_10', credits: '10' },
        },
      },
    }
    const body = JSON.stringify(event)
    mockConstructEvent.mockReturnValue(event)
    const res = await POST(makeRequest(body, signBody(body)))
    expect(res.status).toBe(200)
    expect(mockCreditUpdate).toHaveBeenCalledWith({
      where: { id: 'cp_1' },
      data: expect.objectContaining({
        status: 'PAID',
        creditsRemaining: 10,
        stripePaymentIntentId: 'pi_1',
      }),
    })
  })
})
