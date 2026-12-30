import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'
import { ACCOUNT_OFFER_VERSION } from '@/lib/billing/beta-policy'
import { proCohort } from '../pro-cohort'

describe.skipIf(process.env.DEFAULT_MONITORING_DB_REQUIRED !== 'true')('eligible Pro offer reporting', () => {
  it('counts an owner once, waits 14 days and matches paid activation, refund and repeat receipts', async () => {
    const target = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(target.pathname))
      throw new Error('Use the disposable execution verifier')
    const userId = randomUUID()
    const day = (days: number) => new Date(Date.UTC(2026, 0, 1 + days))
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test' } })
    try {
      await prisma.siteLifecycleEvent.createMany({ data: ['pro_offer_viewed', 'pro_offer_viewed', 'watch_enabled'].map((name, i) =>
        ({ userId, name, properties: { offer: ACCOUNT_OFFER_VERSION }, idempotencyKey: randomUUID(), createdAt: day(i) })) })
      const payment = { userId, subscriptionId: userId, paymentReference: userId, amountMinor: 2900, planAtPayment: 'BUILDER' as const,
        recurring: true, currency: 'usd', status: 'SUCCEEDED', kind: 'INVOICE_PAYMENT', occurredAt: day(1) }
      await prisma.billingLedgerEntry.createMany({ data: [
        { ...payment, providerId: randomUUID() },
        { ...payment, providerId: randomUUID(), occurredAt: day(3) },
        { ...payment, providerId: randomUUID(), occurredAt: day(4), recurring: false, paymentReference: randomUUID() },
        { ...payment, providerId: randomUUID(), occurredAt: day(5), planAtPayment: 'TEAM', paymentReference: randomUUID() },
        { ...payment, providerId: randomUUID(), occurredAt: day(30), paymentReference: randomUUID() },
        { ...payment, providerId: randomUUID(), occurredAt: day(6), recurring: false, kind: 'REFUND' },
      ] })
      expect(await proCohort(day(13))).toMatchObject({ exposed: 1, mature: 0, purchased: 0 })
      expect(await proCohort(day(14))).toEqual({ exposed: 1, mature: 1, purchased: 1, activated: 1, refunded: 1, repeatPayment: 0 })
      expect((await proCohort(day(31))).repeatPayment).toBe(1)
    } finally {
      await prisma.billingLedgerEntry.deleteMany({ where: { userId } })
      await prisma.siteLifecycleEvent.deleteMany({ where: { userId } })
      await prisma.user.delete({ where: { id: userId } })
    }
  })
})
