import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { prisma } from '@/lib/db'
import { getWaitlistConversionData } from '../waitlist-conversion'
import { upsertWaitlistLead, upsertPaidPlanWaitlistEntry } from '@/lib/billing/waitlist'

describe.skipIf(process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED !== 'true')('Waitlist reporting on migrated PostgreSQL', () => {
  it('keeps guest reservations through claim and requires plan-specific payment before activity', async () => {
    const db = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(db.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(db.pathname))
      throw new Error('Disposable execution database required')
    const email = randomUUID() + '@example.test'
    const user = await prisma.user.create({ data: { email, emailVerified: true, plan: 'BUILDER', subscriptionStatus: 'TRIALING' } })
    const plan = 'BUILDER' as const
    const previous = await prisma.waitlistPosition.findUnique({ where: { plan } })
    try {
      await prisma.waitlistPosition.upsert({ where: { plan }, create: { plan, lastPosition: 500 }, update: { lastPosition: 500 } })
      await upsertWaitlistLead({ email, plan })
      const guest = await getWaitlistConversionData()
      expect(guest.capRows.find(row => row.plan === plan && row.tier === 2)).toMatchObject({ claimed: 1, remaining: 499 })
      expect(guest.entries.some(row => row.accountEmail === email)).toBe(false)
      await upsertPaidPlanWaitlistEntry({ email, plan, userId: user.id })
      const joined = await getWaitlistConversionData()
      expect(joined.capRows).toEqual(guest.capRows)
      const entry = joined.entries.find(row => row.accountEmail === email)!
      expect(entry).toMatchObject({ tier: 2, purchased: false, active: false })
      const paid = { userId: user.id, subscriptionId: user.id, paymentReference: user.id, kind: 'INVOICE_PAYMENT',
        planAtPayment: plan, recurring: true, status: 'SUCCEEDED', amountMinor: 2900, currency: 'usd', occurredAt: entry.joinedAt }
      await prisma.billingLedgerEntry.createMany({ data: [
        { ...paid, providerId: randomUUID(), planAtPayment: 'TEAM' },
        { ...paid, providerId: randomUUID(), amountMinor: 0 },
        { ...paid, providerId: randomUUID(), occurredAt: new Date(+entry.joinedAt - 1000) },
      ] })
      const read = async () => (await getWaitlistConversionData()).entries.find(row => row.id === entry.id)
      expect(await read()).toMatchObject({ purchased: false })
      await prisma.billingLedgerEntry.create({ data: { ...paid, providerId: randomUUID() } })
      const check = { userId: user.id, url: 'https://example.test/', status: 'COMPLETED' as const, completedAt: new Date() }
      await prisma.audit.create({ data: { ...check, startedAt: new Date(+entry.joinedAt - 1000) } })
      expect(await read()).toMatchObject({ purchased: true, active: false })
      await prisma.audit.create({ data: { ...check, startedAt: entry.joinedAt } })
      expect(await read()).toMatchObject({ purchased: true, active: true, completedAudits: 1 })
    } finally {
      await prisma.billingLedgerEntry.deleteMany({ where: { userId: user.id } })
      await prisma.audit.deleteMany({ where: { userId: user.id } })
      await prisma.waitlistLead.deleteMany({ where: { email } })
      await prisma.user.delete({ where: { id: user.id } })
      if (previous) await prisma.waitlistPosition.update({ where: { plan }, data: { lastPosition: previous.lastPosition } })
      else await prisma.waitlistPosition.deleteMany({ where: { plan } })
    }
  })
})
