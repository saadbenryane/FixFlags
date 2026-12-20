import type {
  PaidPlanWaitlistEntry,
  Plan,
  Prisma,
  WaitlistInvite,
  WaitlistLead,
} from '@prisma/client'
import { randomBytes } from 'node:crypto'
import { prisma } from '@/lib/db'
import {
  DEFAULT_WAITLIST_CAMPAIGN,
  discountTierForPosition,
} from '@/lib/billing/discount-tiers'
import { isBatchReleased } from '@/lib/billing/paid-open'

export type PaidWaitlistPlan = 'BUILDER' | 'TEAM'

export interface UpsertWaitlistInput {
  userId: string
  plan: PaidWaitlistPlan
  /** Captured email at join time; may differ from the account email (SSO private relay). */
  email?: string
  source?: string
  campaign?: string
}

/**
 * Batch sizing for the "first 500, then next 500" launch. Env-overridable via
 * WAITLIST_BATCH_SIZE (default 500). A batch is an ACCESS cohort (who may check
 * out); it is independent of the discount-tier caps in discount-tiers.ts, which
 * stay fixed at 500/500 per plan (Stripe promotion caps). Changing the batch
 * size changes release cohorts, not discount eligibility.
 */
export const DEFAULT_BATCH_SIZE = 500

export function waitlistBatchSize(): number {
  const raw = process.env.WAITLIST_BATCH_SIZE
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_BATCH_SIZE
}

/** Access cohort for a 1-indexed join position per plan: 1, 2, or null past both caps. */
export function batchForPosition(position: number): number | null {
  const size = waitlistBatchSize()
  if (position <= size) return 1
  if (position <= size * 2) return 2
  return null
}

/** Account and email-only joins share a transactional sequence. A deletion
 * never makes a previously allocated discount available again. */
async function reservePosition(tx: Prisma.TransactionClient, plan: PaidWaitlistPlan) {
  const cursor = await tx.waitlistPosition.upsert({
    where: { plan }, create: { plan, lastPosition: 1 }, update: { lastPosition: { increment: 1 } },
    select: { lastPosition: true },
  })
  return cursor.lastPosition
}

export async function upsertPaidPlanWaitlistEntry(input: UpsertWaitlistInput): Promise<PaidPlanWaitlistEntry> {
  return prisma.$transaction(async tx => {
    await lockWaitlistPlan(tx, input.plan)
    return claimOrCreateEntry(tx, { ...input, campaign: input.campaign ?? DEFAULT_WAITLIST_CAMPAIGN })
  })
}

/** Billing only offers a reservation to its verified owner. Never accept a lookup address from a client. */
export async function pendingProAccess(userId: string, db: Prisma.TransactionClient = prisma) {
  const user = await db.user.findUnique({
    where: { id: userId, emailVerified: true, lifecycleStatus: 'ACTIVE' }, select: { email: true },
  })
  if (!user) return null
  return db.waitlistLead.findUnique({
    where: { email_plan: { email: user.email.toLowerCase(), plan: 'BUILDER' }, status: 'PENDING', claimedUserId: null },
    select: { id: true, email: true },
  })
}

export async function linkProAccess(userId: string) {
  return prisma.$transaction(async tx => {
    await lockWaitlistPlan(tx, 'BUILDER')
    const lead = await pendingProAccess(userId, tx)
    if (!lead) return false
    const input = { userId, plan: 'BUILDER', email: lead.email } as const
    const reservation = await claimMatchingLead(tx, input)
    if (!reservation) return false
    await writeEntry(tx, { ...input, campaign: reservation.campaign ?? DEFAULT_WAITLIST_CAMPAIGN }, reservation)
    return true
  })
}

async function claimMatchingLead(tx: Prisma.TransactionClient, input: UpsertWaitlistInput) {
  if (!input.email) return
  const account = await tx.user.findUnique({
    where: { id: input.userId, emailVerified: true, lifecycleStatus: 'ACTIVE' }, select: { email: true },
  })
  if (!account || account.email.toLowerCase() !== input.email.trim().toLowerCase()) return
  const [lead] = await tx.waitlistLead.updateManyAndReturn({
    where: { email: account.email.toLowerCase(), plan: input.plan, status: 'PENDING', claimedUserId: null },
    data: { status: 'CLAIMED', claimedUserId: input.userId, claimedAt: new Date() },
    select: { batch: true, accessGrantedAt: true, launchPosition: true, joinedAt: true, source: true, campaign: true },
  })
  return lead
}

async function lockWaitlistPlan(tx: Prisma.TransactionClient, plan: PaidWaitlistPlan) {
  const lockKey = `waitlist_tier:${plan}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`
}

interface ClaimOrCreateEntryInput {
  plan: PaidWaitlistPlan
  userId: string
  email?: string
  source?: string
  campaign?: string
  /** Invite-reserved batch override; when provided it wins over join-order batch. */
  batchOverride?: number
  /** Access grant stamped on create (invite redeem). */
  accessGrantedAt?: Date | null
}

/**
 * Shared entry create/claim under the per-plan advisory lock. Used by the plain
 * join and by invite redemption. The lock releases at commit, so tier and batch
 * assignments are exact even under a concurrent burst.
 */
async function claimOrCreateEntry(
  tx: Prisma.TransactionClient,
  input: ClaimOrCreateEntryInput
): Promise<PaidPlanWaitlistEntry> {
  return writeEntry(tx, input, await claimMatchingLead(tx, input))
}

async function writeEntry(
  tx: Prisma.TransactionClient,
  input: ClaimOrCreateEntryInput,
  lead: Awaited<ReturnType<typeof claimMatchingLead>>,
) {
  const existing = await tx.paidPlanWaitlistEntry.findUnique({
    where: { userId_plan: { userId: input.userId, plan: input.plan } },
  })
  if (existing) {
    const earlierTier = lead?.launchPosition && lead.joinedAt < existing.joinedAt
      ? discountTierForPosition(lead.launchPosition) : null
    return tx.paidPlanWaitlistEntry.update({
      where: { id: existing.id },
      data: {
        source: input.source ?? undefined,
        campaign: input.campaign ?? undefined,
        ...(input.email ? { email: input.email } : {}),
        batch: input.batchOverride ?? lead?.batch ?? undefined,
        accessGrantedAt: existing.accessGrantedAt ?? input.accessGrantedAt ?? lead?.accessGrantedAt ?? undefined,
        ...(earlierTier && (!existing.discountTier || earlierTier < existing.discountTier)
          ? { discountTier: earlierTier } : {}),
      },
    })
  }

  const position = lead?.launchPosition ?? await reservePosition(tx, input.plan)
  const discountTier = discountTierForPosition(position)

  return tx.paidPlanWaitlistEntry.create({
    data: {
      userId: input.userId,
      plan: input.plan,
      email: input.email,
      source: input.source ?? lead?.source,
      campaign: lead?.campaign ?? input.campaign,
      joinedAt: lead?.joinedAt,
      discountTier,
      batch: input.batchOverride ?? lead?.batch ?? batchForPosition(position),
      accessGrantedAt: input.accessGrantedAt ?? lead?.accessGrantedAt ?? null,
    },
  })
}

export async function markWaitlistConverted(
  userId: string,
  plan: Plan,
  client: Prisma.TransactionClient | typeof prisma = prisma
) {
  if (plan !== 'BUILDER' && plan !== 'TEAM') return
  await client.paidPlanWaitlistEntry.updateMany({
    where: { userId, plan, convertedAt: null },
    data: { convertedAt: new Date() },
  })
}

// ---------------------------------------------------------------------------
// Batch access grants
// ---------------------------------------------------------------------------

export interface WaitlistAccessRow {
  batch: number | null
  accessGrantedAt: Date | null
}

// The server gate checks enrollment mode before calling this policy.
export function isCheckoutEligible(entry: WaitlistAccessRow | null): boolean {
  if (process.env.STRIPE_ENROLLMENT === 'public') return true
  return Boolean(entry && (entry.accessGrantedAt || isBatchReleased(entry.batch)))
}

export async function hasPlanAccessGranted(
  userId: string,
  plan: Plan
): Promise<boolean> {
  // A batch may contain hundreds of existing members. A live pilot can
  // narrow eligibility, never create a checkout grant or change a discount.
  if (process.env.STRIPE_ENROLLMENT === 'invite' && process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_')) {
    const owners = new Set((process.env.STRIPE_PILOT_OWNER_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean))
    if (owners.size > 10 || !owners.has(userId)) return false
  }
  const entry = await prisma.paidPlanWaitlistEntry.findUnique({
    where: { userId_plan: { userId, plan } },
    select: { batch: true, accessGrantedAt: true },
  })
  return isCheckoutEligible(entry)
}

/**
 * Bulk grant for a whole cohort: sets accessGrantedAt on every not-yet-granted
 * member of a plan's batch. Returns the number of members newly granted.
 */
export async function grantBatchAccess(
  plan: PaidWaitlistPlan,
  batch: number
): Promise<number> {
  const result = await prisma.paidPlanWaitlistEntry.updateMany({
    where: { plan, batch, accessGrantedAt: null },
    data: { accessGrantedAt: new Date() },
  })
  return result.count
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

/**
 * Create a one-time invite with a unique 8-char URL-safe code (base64url of 6
 * random bytes). Collisions are handled by the unique constraint with a retry.
 */
export async function generateWaitlistInvite(input: {
  inviteeEmail: string
  plan: PaidWaitlistPlan
  batch?: number | null
  inviterUserId?: string | null
}): Promise<WaitlistInvite> {
  const inviteeEmail = input.inviteeEmail.trim().toLowerCase()
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = randomBytes(6).toString('base64url')
    try {
      return await prisma.waitlistInvite.create({
        data: {
          inviteeEmail,
          plan: input.plan,
          batch: input.batch ?? null,
          inviterUserId: input.inviterUserId ?? null,
          code,
        },
      })
    } catch (error) {
      const code_ = (error as { code?: string } | null)?.code
      if (code_ !== 'P2002') throw error
    }
  }
  throw new Error(`Could not allocate a unique invite code for ${inviteeEmail}`)
}

export type RedeemInviteFailure =
  | 'NOT_FOUND'
  | 'PLAN_MISMATCH'
  | 'REVOKED'
  | 'ALREADY_REDEEMED'
  | 'EMAIL_REQUIRED'
  | 'ACCOUNT_MISMATCH'

export type RedeemInviteResult =
  | {
      ok: true
      /** The member's waitlist entry (signed-in) or the captured lead (pre-account). */
      entryId: string
      batch: number | null
      accessGrantedAt: Date | null
      /** 'entry' = PaidPlanWaitlistEntry created/claimed, 'lead' = email-only capture. */
      mode: 'entry' | 'lead'
    }
  | { ok: false; reason: RedeemInviteFailure }

/**
 * Redeem a one-time invitation for the matching account. Grants immediate
 * access: the invitee's waitlist row (or pre-account lead) is created with the
 * invite's batch and accessGrantedAt = now. A signed-in user gets a real
 * PaidPlanWaitlistEntry; an anonymous invitee is captured email-only and the
 * grant is carried onto the entry when the account signs up and joins.
 */
export async function redeemInvite(input: {
  code: string
  plan: PaidWaitlistPlan
  userId?: string
  email?: string
}): Promise<RedeemInviteResult> {
  const invite = await prisma.waitlistInvite.findUnique({
    where: { code: input.code.trim() },
  })
  if (!invite) return { ok: false, reason: 'NOT_FOUND' }
  if (invite.status === 'REVOKED') return { ok: false, reason: 'REVOKED' }
  if (invite.status === 'JOINED') return { ok: false, reason: 'ALREADY_REDEEMED' }
  if (invite.plan !== input.plan) return { ok: false, reason: 'PLAN_MISMATCH' }

  const email = input.email?.trim().toLowerCase()
  if (!email) return { ok: false, reason: 'EMAIL_REQUIRED' }
  if (email !== invite.inviteeEmail.trim().toLowerCase()) return { ok: false, reason: 'ACCOUNT_MISMATCH' }

  return prisma.$transaction(async (tx): Promise<RedeemInviteResult> => {
    await lockWaitlistPlan(tx, input.plan)
    if (input.userId) {
      const account = await tx.user.findUnique({
        where: { id: input.userId, emailVerified: true, lifecycleStatus: 'ACTIVE' }, select: { email: true },
      })
      if (account?.email.toLowerCase() !== email) return { ok: false, reason: 'ACCOUNT_MISMATCH' }
    } else {
      // A legacy email-only request must never reopen an already claimed lead.
      const lead = await tx.waitlistLead.findUnique({
        where: { email_plan: { email, plan: input.plan } }, select: { status: true },
      })
      if (lead?.status === 'CLAIMED') return { ok: false, reason: 'ACCOUNT_MISMATCH' }
    }
    // Only one request can consume a pending invite. Roll back consumption
    // together with the grant if the entry or lead cannot be written.
    const grantedAt = new Date()
    const claimed = await tx.waitlistInvite.updateMany({
      where: { id: invite.id, status: 'PENDING', plan: input.plan, inviteeEmail: invite.inviteeEmail, code: invite.code },
      data: { status: 'JOINED', redeemedAt: grantedAt, joinedUserId: input.userId ?? null },
    })
    if (claimed.count !== 1) return { ok: false, reason: 'ALREADY_REDEEMED' }
    const grant = { plan: input.plan, email, accessGrantedAt: grantedAt, source: 'invite' }
    const entry = input.userId
      ? await claimOrCreateEntry(tx, {
        ...grant, userId: input.userId, batchOverride: invite.batch ?? undefined, campaign: DEFAULT_WAITLIST_CAMPAIGN,
      })
      : await writeLead(tx, { ...grant, batch: invite.batch })
    return {
      ok: true, entryId: entry.id, batch: entry.batch, accessGrantedAt: entry.accessGrantedAt,
      mode: input.userId ? 'entry' : 'lead',
    }
  })
}

// ---------------------------------------------------------------------------
// Pre-account (email-only) capture
// ---------------------------------------------------------------------------

/**
 * Email-only waitlist join for visitors without a session. Creates a
 * WaitlistLead row; when the account signs up and joins, upsertPaidPlanWaitlistEntry
 * attaches it and carries any invite-granted batch/access onto the real entry.
 */
interface LeadInput {
  email: string
  plan: PaidWaitlistPlan
  source?: string
  campaign?: string
  batch?: number | null
  accessGrantedAt?: Date | null
}

export async function upsertWaitlistLead(input: LeadInput): Promise<WaitlistLead> {
  return prisma.$transaction(async tx => {
    await lockWaitlistPlan(tx, input.plan)
    return writeLead(tx, input)
  })
}

async function writeLead(db: Prisma.TransactionClient, input: LeadInput): Promise<WaitlistLead> {
  const email = input.email.trim().toLowerCase()
  const campaign = input.campaign ?? DEFAULT_WAITLIST_CAMPAIGN
  const previous = await db.waitlistLead.findUnique({
    where: { email_plan: { email, plan: input.plan } },
  })
  // A repeat anonymous form cannot change the account or its grant.
  if (previous && !input.accessGrantedAt) return previous
  const launchPosition = previous ? previous.launchPosition : await reservePosition(db, input.plan)
  return db.waitlistLead.upsert({
    where: { email_plan: { email, plan: input.plan } },
    create: {
      email, plan: input.plan, source: input.source, campaign, launchPosition,
      batch: input.batch ?? null, accessGrantedAt: input.accessGrantedAt ?? null,
    },
    update: {
      source: input.source, campaign, batch: input.batch ?? undefined,
      accessGrantedAt: input.accessGrantedAt ?? undefined,
    },
  })
}
