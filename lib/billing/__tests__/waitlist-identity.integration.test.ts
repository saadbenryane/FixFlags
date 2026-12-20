import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { proInterest } from '../early-access'
import { prisma } from '@/lib/db'
import { linkProAccess, pendingProAccess, generateWaitlistInvite, redeemInvite, upsertPaidPlanWaitlistEntry, upsertWaitlistLead } from '../waitlist'

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip
run('waitlist contact and account identity', () => {
  const id = randomUUID()
  const email = `${id}@example.invalid`
  const alternate = `contact-${id}@example.invalid`
  const plan = 'BUILDER' as const
  let created = false
  beforeAll(async () => {
    const db = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(db.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(db.pathname))
      throw new Error('Disposable execution database required')
    await prisma.user.create({ data: { id, email, emailVerified: false } })
    created = true
  })
  afterAll(async () => {
    if (created) {
      await prisma.waitlistInvite.deleteMany({ where: { inviteeEmail: email } })
      await prisma.waitlistLead.deleteMany({ where: { email: { in: [email, alternate] } } })
      await prisma.user.delete({ where: { id } })
    }
    await prisma.$disconnect()
  })
  it('preserves the account, claims only verified evidence and keeps a single grant on concurrent rejoin', async () => {
    const accessGrantedAt = new Date()
    const join = (contact: string) => upsertPaidPlanWaitlistEntry({ userId: id, email: contact, plan })
    const lead = await upsertWaitlistLead({ email, plan, batch: 2, accessGrantedAt })
    const other = await upsertWaitlistLead({ email: alternate, plan, batch: 3, accessGrantedAt })
    expect((await join(email)).accessGrantedAt).toBeNull()
    await prisma.user.update({ where: { id }, data: { emailVerified: true } })
    expect(await join(alternate)).toMatchObject({ email: alternate, accessGrantedAt: null })
    const [first, second] = await Promise.all([join(email), join(email)])
    expect(first).toMatchObject({ id: second.id, batch: 2, accessGrantedAt })
    expect(second).toMatchObject({ batch: 2, accessGrantedAt })
    expect(await prisma.waitlistLead.findUnique({ where: { id: lead.id } })).toMatchObject({ status: 'CLAIMED', claimedUserId: id })
    expect(await prisma.waitlistLead.findUnique({ where: { id: other.id } })).toMatchObject({ status: 'PENDING', claimedUserId: null })
    expect(await prisma.user.findUnique({ where: { id } })).toMatchObject({ email, emailVerified: true })
  })

  it('requires the verified recipient and consumes a single invitation once under contention', async () => {
    const invite = await generateWaitlistInvite({ inviteeEmail: email, plan: 'TEAM', batch: 1 })
    const input = { code: invite.code, plan: 'TEAM' as const, userId: id, email }
    await prisma.user.update({ where: { id }, data: { emailVerified: false } })
    expect(await redeemInvite(input)).toEqual({ ok: false, reason: 'ACCOUNT_MISMATCH' })
    expect(await redeemInvite({ ...input, userId: undefined, email: alternate }))
      .toEqual({ ok: false, reason: 'ACCOUNT_MISMATCH' })
    await prisma.user.update({ where: { id }, data: { emailVerified: true } })
    const outcomes = await Promise.all([redeemInvite(input), redeemInvite(input)])
    expect(outcomes.filter(row => row.ok)).toHaveLength(1)
    expect(outcomes).toContainEqual({ ok: false, reason: 'ALREADY_REDEEMED' })
    expect(await prisma.waitlistInvite.findUnique({ where: { id: invite.id } }))
      .toMatchObject({ status: 'JOINED', joinedUserId: id })
    expect(await prisma.paidPlanWaitlistEntry.findUnique({ where: { userId_plan: { userId: id, plan: 'TEAM' } } }))
      .toMatchObject({ accessGrantedAt: expect.any(Date), batch: 1 })
  })

  it('reserves the first 500 across anonymous and account joins and never consumes a second spot on link', async () => {
    const guest = randomUUID() + '@example.invalid'
    const member = await prisma.user.create({ data: { email: guest, emailVerified: true } })
    const other = randomUUID() + '@example.invalid'
    const previous = await prisma.waitlistPosition.findUnique({ where: { plan } })
    const recipientHash = createHash('sha256').update(other).digest('hex')
    const before = await proInterest(prisma)
    try {
      await prisma.waitlistPosition.upsert({ where: { plan }, create: { plan, lastPosition: 499 }, update: { lastPosition: 499 } })
      const join = () => upsertWaitlistLead({ email: guest.toUpperCase(), plan, campaign: 'launch' })
      const [first, duplicate] = await Promise.all([join(), join()])
      expect(first.launchPosition).toBe(500)
      expect(duplicate.id).toBe(first.id)
      expect((await upsertWaitlistLead({ email: other, plan })).launchPosition).toBe(501)
      await prisma.emailSuppression.create({ data: { recipientHash, reason: 'bounce', providerId: randomUUID(), occurredAt: new Date() } })
      expect(await proInterest(prisma)).toMatchObject({ guests: before.guests + 1, excluded: before.excluded + 1 })
      expect((await pendingProAccess(member.id))?.id).toBe(first.id)
      const linked = await Promise.all([linkProAccess(member.id), linkProAccess(member.id)])
      expect(linked.sort()).toEqual([false, true])
      expect(await pendingProAccess(member.id)).toBeNull()
      expect(await proInterest(prisma)).toMatchObject({ guests: before.guests, accounts: before.accounts + 1 })
      expect(await prisma.paidPlanWaitlistEntry.findUnique({ where: { userId_plan: { userId: member.id, plan } } }))
        .toMatchObject({ discountTier: 1, campaign: 'launch', joinedAt: first.joinedAt, accessGrantedAt: null })
      expect((await prisma.waitlistPosition.findUniqueOrThrow({ where: { plan } })).lastPosition).toBe(501)
    } finally {
      await prisma.emailSuppression.deleteMany({ where: { recipientHash } })
      await prisma.waitlistLead.deleteMany({ where: { email: { in: [guest, other] } } })
      await prisma.user.delete({ where: { id: member.id } })
      if (previous) await prisma.waitlistPosition.update({ where: { plan }, data: { lastPosition: previous.lastPosition } })
      else await prisma.waitlistPosition.deleteMany({ where: { plan } })
    }
  })
})
