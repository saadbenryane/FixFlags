import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import Stripe from 'stripe'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadEffectiveEntitlements } from '@/lib/billing/effective-entitlements'
import { prisma } from '@/lib/db'
import { POST } from '../route'

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip

run('signed Stripe subscription events on migrated PostgreSQL', () => {
  const secret = 'whsec_fixflags_order_fixture'
  const testKey = 'sk_test_fixflags_order_fixture'
  const priceId = 'price_fixflags_order_fixture'
  const stripe = new Stripe(testKey)

  beforeAll(() => {
    const database = new URL(process.env.DATABASE_URL!)
    if (!['127.0.0.1', 'localhost'].includes(database.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname))
      throw new Error('Use the disposable execution verifier')
    vi.stubEnv('STRIPE_SECRET_KEY', testKey)
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', secret)
    vi.stubEnv('STRIPE_LEGACY_BUILDER_PRICE_IDS', priceId)
  })

  afterAll(async () => { vi.unstubAllEnvs(); await prisma.$disconnect() })

  async function fixture(accountOffer = false) {
    const id = randomUUID().replaceAll('-', '')
    const customer = 'cus_' + id, subscription = 'sub_' + id
    const owner = await prisma.user.create({ data: { name: 'Subscription fixture', email: id + '@example.invalid',
      stripeCustomerId: customer, stripeSubscriptionId: subscription, plan: 'BUILDER', subscriptionStatus: 'ACTIVE',
      stripePriceId: priceId, licensedSiteQuantity: 2 } })
    const now = Math.floor(Date.now() / 1000)
    function send(event: string, created: number, status: Stripe.Subscription.Status, type: string) {
      const payload = JSON.stringify({ id: event, object: 'event', api_version: '2025-02-24.acacia', created, livemode: false, type,
        data: { object: { id: subscription, object: 'subscription', customer, status, metadata: { userId: owner.id, ...(accountOffer ? { offer: 'account-v1' } : {}) }, cancel_at_period_end: false,
          items: { data: [{ quantity: accountOffer ? 1 : 2, price: { id: priceId, unit_amount: 4900, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } } }] },
          current_period_start: now - 86400, current_period_end: now + 29 * 86400 } } })
      const signature = stripe.webhooks.generateTestHeaderString({ payload, secret })
      return POST(new NextRequest('http://localhost/api/webhooks/stripe', {
        method: 'POST', body: payload, headers: { 'stripe-signature': signature },
      }))
    }
    return { owner, id, now, subscription, send }
  }

  async function overlap(userId: string, first: () => Promise<Response>, second: () => Promise<Response>) {
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
    const pending: Promise<unknown>[] = []
    const holder = prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fixflags:usage-period:${userId}`}, 0))`
      entered.resolve()
      await release.promise
    }, { timeout: 10_000 })
    try {
      await Promise.race([entered.promise, holder])
      const waitForAdvisoryWaiters = (expected: number) => vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<Array<{ count: number }>>`
          SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
        expect(row.count).toBe(expected)
      }, { timeout: 1800, interval: 20 })
      const one = first(); pending.push(one)
      await waitForAdvisoryWaiters(1)
      const two = second(); pending.push(two)
      await waitForAdvisoryWaiters(2)
      release.resolve()
      return await Promise.all([one, two])
    } finally {
      release.resolve()
      await Promise.allSettled([holder, ...pending])
    }
  }

  it('does not count a hosted sandbox acknowledgement as delivery and accepts the same signed event on loopback', async () => {
    const { owner, id, now, send } = await fixture()
    const event = 'evt_origin_' + id
    const deliver = () => send(event, now, 'canceled', 'customer.subscription.deleted')
    const original = process.env.NEXT_PUBLIC_APP_URL
    try {
      vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://validation.example.test')
      const hosted = await deliver()
      expect(hosted.status).toBe(200)
      expect(await hosted.json()).toEqual({ received: true, ignored: true })
      expect(await prisma.processedStripeEvent.count({ where: { id: event } })).toBe(0)
      expect(await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).toMatchObject({ subscriptionStatus: 'ACTIVE' })

      vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://127.0.0.1:3419')
      const local = await deliver()
      expect(local.status).toBe(200)
      expect(await local.json()).toEqual({ received: true })
      expect(await prisma.processedStripeEvent.count({ where: { id: event } })).toBe(1)
      expect(await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).toMatchObject({ subscriptionStatus: 'CANCELED' })
    } finally {
      vi.stubEnv('NEXT_PUBLIC_APP_URL', original)
    }
  })

  it('keeps the newer cancellation when an older active update waits behind it', async () => {
    const { owner, id, now, subscription, send } = await fixture()
    const result = await overlap(owner.id,
      () => send('evt_newer_' + id, now, 'canceled', 'customer.subscription.deleted'),
      () => send('evt_older_' + id, now - 30, 'active', 'customer.subscription.updated'))

    expect(result.map(response => response.status)).toEqual([200, 200])
    expect(await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).toMatchObject({ plan: 'FREE',
      subscriptionStatus: 'CANCELED', licensedSiteQuantity: 0, stripeSubscriptionEventAt: new Date(now * 1000) })
    expect(await prisma.billingSubscriptionSnapshot.findUniqueOrThrow({ where: { subscriptionId: subscription } }))
      .toMatchObject({ status: 'canceled', observedAt: new Date(now * 1000) })
    expect(await prisma.subscriptionLifecycleEvent.findMany({ where: { userId: owner.id }, orderBy: { occurredAt: 'desc' },
      select: { type: true, stale: true, status: true } })).toEqual([
      { type: 'SUBSCRIPTION_DELETED', stale: false, status: 'CANCELED' },
      { type: 'SUBSCRIPTION_UPDATED', stale: true, status: 'CANCELED' },
    ])
  })

  it('acknowledges simultaneous delivery of one signed event with one applied receipt', async () => {
    const { owner, id, now, send } = await fixture()
    const event = 'evt_duplicate_' + id
    const deliver = () => send(event, now, 'canceled', 'customer.subscription.deleted')
    const result = await overlap(owner.id, deliver, deliver)

    expect(result.map(response => response.status)).toEqual([200, 200])
    expect(await Promise.all(result.map(response => response.json()))).toEqual([{ received: true }, { received: true, replay: true }])
    expect(await prisma.processedStripeEvent.count({ where: { id: event } })).toBe(1)
    expect(await prisma.subscriptionLifecycleEvent.count({ where: { stripeEventId: event } })).toBe(1)
  })

  it('applies a signed account offer to capacity and withdraws monitoring on cancellation', async () => {
    const { owner, id, now, send } = await fixture(true)
    expect((await send('evt_account_' + id, now, 'active', 'customer.subscription.updated')).status).toBe(200)
    const paid = await loadEffectiveEntitlements(owner.id)
    expect(paid?.maxSites).toBe(1)
    expect(paid?.watchIntervals).toContain('weekly')
    expect((await send('evt_end_' + id, now + 1, 'canceled', 'customer.subscription.deleted')).status).toBe(200)
    expect(await loadEffectiveEntitlements(owner.id)).toMatchObject({ plan: 'FREE', maxSites: 1, watchIntervals: [] })
  })

  it('retains a same-second cancellation on the same subscription', async () => {
    const { owner, id, now, send } = await fixture()
    expect((await send('evt_updated_' + id, now, 'active', 'customer.subscription.updated')).status).toBe(200)
    expect((await send('evt_deleted_' + id, now, 'canceled', 'customer.subscription.deleted')).status).toBe(200)
    expect((await send('evt_delayed_' + id, now + 1, 'active', 'customer.subscription.updated')).status).toBe(200)
    expect(await prisma.user.findUniqueOrThrow({ where: { id: owner.id } }))
      .toMatchObject({ plan: 'FREE', subscriptionStatus: 'CANCELED', licensedSiteQuantity: 0 })
    expect(await prisma.subscriptionLifecycleEvent.findUniqueOrThrow({ where: { stripeEventId: 'evt_delayed_' + id } }))
      .toMatchObject({ stale: true, status: 'CANCELED' })
  })
})
