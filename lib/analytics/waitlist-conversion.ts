import type { Plan, SubscriptionStatus } from '@prisma/client'
import { prisma } from '@/lib/db'
import { TIER_1_CAP, TIER_2_CAP, TIER_PERCENT } from '@/lib/billing/discount-tiers'
import { pct } from '@/lib/admin/date-ranges'
import { getEnv } from '@/lib/env'

export type WaitlistTier = 1 | 2 | null

export const WAITLIST_TIERS: WaitlistTier[] = [1, 2, null]

export const WAITLIST_PLANS: Plan[] = ['BUILDER', 'TEAM']

/** Tier-2 slot count: positions 501..1000 of each plan (500 slots). */
export const TIER_2_SLOTS = TIER_2_CAP - TIER_1_CAP

export function tierLabel(tier: WaitlistTier): string {
  if (tier) return `T${tier} · ${TIER_PERCENT[tier]}% off`
  return 'No tier (list)'
}

/** Discount percentage per tier (25 or 15), or null for list price. */
export function tierPercent(tier: WaitlistTier): number | null {
  return tier === 1 || tier === 2 ? TIER_PERCENT[tier] : null
}

/** Slot cap per tier: 500 for tier 1, 500 for tier 2, none past the caps. */
export function tierSlotCap(tier: WaitlistTier): number | null {
  if (tier === 1) return TIER_1_CAP
  if (tier === 2) return TIER_2_SLOTS
  return null
}

export interface WaitlistEntryStats {
  id: string
  /** Email captured at join time; may differ from the account email (SSO). */
  email: string | null
  accountEmail: string
  plan: Plan
  tier: number | null
  joinedAt: Date
  invitedAt: Date | null
  convertedAt: Date | null
  source: string | null
  campaign: string | null
  subscriptionStatus: SubscriptionStatus
  currentPlan: Plan
  completedAudits: number
  purchased: boolean
  active: boolean
}

export interface ConversionRow {
  plan: Plan
  tier: WaitlistTier
  tierLabel: string
  tierPercent: number | null
  signups: number
  invited: number
  purchased: number
  /** Percentage of signups that purchased, rounded to whole percent. */
  conversionRate: number
}

export interface CapRow {
  plan: Plan
  tier: WaitlistTier
  tierLabel: string
  /** Slot cap: 500 for tier 1, 500 for tier 2, null past the caps. */
  cap: number | null
  /** Allocated positions, including guests and historical reservations. */
  claimed: number
  /** Remaining capacity, 0 once a tier is full. */
  remaining: number
  /** Fill percentage of the cap, rounded. */
  fillPercent: number
}

export interface FunnelStage {
  key: 'signups' | 'invited' | 'purchased' | 'active'
  label: string
  count: number
}

export interface WaitlistConversionData {
  entries: WaitlistEntryStats[]
  conversionRows: ConversionRow[]
  capRows: CapRow[]
  funnel: FunnelStage[]
}

function entriesFor(entries: WaitlistEntryStats[], plan: Plan, tier: WaitlistTier) {
  return entries.filter((entry) => entry.plan === plan && entry.tier === tier)
}

/** Conversion rows per plan x discount tier (signups -> invited -> purchased). */
export function buildConversionRows(entries: WaitlistEntryStats[]): ConversionRow[] {
  const rows: ConversionRow[] = []
  for (const plan of WAITLIST_PLANS) {
    for (const tier of WAITLIST_TIERS) {
      const group = entriesFor(entries, plan, tier)
      const signups = group.length
      const invited = group.filter((entry) => entry.invitedAt !== null).length
      const purchased = group.filter((entry) => entry.purchased).length
      rows.push({
        plan,
        tier,
        tierLabel: tierLabel(tier),
        tierPercent: tierPercent(tier),
        signups,
        invited,
        purchased,
        conversionRate: pct(purchased, signups),
      })
    }
  }
  return rows
}

/** Cap fill status per plan x tier: claimed slots, remaining capacity, fill %. */
export function buildCapRows(positions: { plan: Plan, lastPosition: number }[]): CapRow[] {
  const rows: CapRow[] = []
  for (const plan of WAITLIST_PLANS) {
    for (const tier of WAITLIST_TIERS) {
      const cap = tierSlotCap(tier)
      if (cap === null) continue
      const allocated = positions.find(row => row.plan === plan)?.lastPosition ?? 0
      const start = tier === 1 ? 0 : TIER_1_CAP
      const claimed = Math.min(cap, Math.max(0, allocated - start))
      rows.push({
        plan,
        tier,
        tierLabel: tierLabel(tier),
        cap,
        claimed,
        remaining: Math.max(0, cap - claimed),
        fillPercent: pct(claimed, cap),
      })
    }
  }
  return rows
}

// An invitation is optional, so these counts do not form a sequential funnel.
export function buildFunnel(entries: WaitlistEntryStats[]): FunnelStage[] {
  return [
    { key: 'signups', label: 'Account signups', count: entries.length },
    { key: 'invited', label: 'Invited', count: entries.filter(entry => entry.invitedAt !== null).length },
    { key: 'purchased', label: 'First payment', count: entries.filter(entry => entry.purchased).length },
    { key: 'active', label: 'Checked after payment', count: entries.filter(entry => entry.active).length },
  ]
}

/** Escaped CSV cell, matching the waitlist export convention. */
function csvCell(value: unknown): string {
  return `"${String(value ?? '').replace(/"/g, '""')}"`
}

export function conversionRowsToCsv(rows: ConversionRow[]): string {
  const headers = [
    'plan',
    'tier',
    'tier_label',
    'discount_percent',
    'signups',
    'invited',
    'purchased',
    'conversion_rate_pct',
  ]
  const lines = rows.map((row) =>
    [
      row.plan,
      row.tier ?? '',
      row.tierLabel,
      row.tierPercent ?? '',
      row.signups,
      row.invited,
      row.purchased,
      row.conversionRate,
    ]
      .map(csvCell)
      .join(',')
  )
  return [headers.join(','), ...lines].join('\n')
}

export function capRowsToCsv(rows: CapRow[]): string {
  const headers = ['plan', 'tier', 'tier_label', 'cap', 'claimed', 'remaining', 'fill_percent']
  const lines = rows.map((row) =>
    [row.plan, row.tier ?? '', row.tierLabel, row.cap ?? '', row.claimed, row.remaining, row.fillPercent]
      .map(csvCell)
      .join(',')
  )
  return [headers.join(','), ...lines].join('\n')
}

/** Waitlist entries with tier + status, for the CSV export table. */
export function waitlistEntryStatsToCsv(entries: WaitlistEntryStats[]): string {
  const headers = [
    'email',
    'account_email',
    'plan',
    'discount_tier',
    'joined_at',
    'source',
    'campaign',
    'invited_at',
    'converted_at',
    'subscription_status',
    'current_plan',
    'purchased',
    'active',
    'completed_audits',
  ]
  const lines = entries.map((entry) =>
    [
      entry.email ?? '',
      entry.accountEmail,
      entry.plan,
      entry.tier ?? '',
      entry.joinedAt.toISOString(),
      entry.source ?? '',
      entry.campaign ?? '',
      entry.invitedAt?.toISOString() ?? '',
      entry.convertedAt?.toISOString() ?? '',
      entry.subscriptionStatus,
      entry.currentPlan,
      entry.purchased ? 'yes' : 'no',
      entry.active ? 'yes' : 'no',
      entry.completedAudits,
    ]
      .map(csvCell)
      .join(',')
  )
  return [headers.join(','), ...lines].join('\n')
}

// Count gross first payments for the selected plan. Trials, grants, unrelated
// purchases and checks run before the invoice do not establish paid usage.
export async function getWaitlistConversionData(): Promise<WaitlistConversionData> {
  const [entries, positions] = await prisma.$transaction([
    prisma.$queryRaw<WaitlistEntryStats[]>`
      SELECT e.id, e.email, u.email AS "accountEmail", e.plan, e."discountTier" AS tier,
        e."joinedAt", e."invitedAt", e."convertedAt", e.source, e.campaign,
        u."subscriptionStatus", u.plan AS "currentPlan", checks.total AS "completedAudits",
        payment.paid_at IS NOT NULL AS purchased, checks.total > 0 AS active
      FROM paid_plan_waitlist_entries e JOIN users u ON u.id = e."userId"
      LEFT JOIN LATERAL (
        SELECT min(b."occurredAt") AS paid_at FROM billing_ledger_entries b
        WHERE b."userId" = e."userId" AND b."planAtPayment" = e.plan
          AND b.kind = 'INVOICE_PAYMENT' AND b.status = 'SUCCEEDED' AND b.recurring
          AND b."amountMinor" > 0 AND b."subscriptionId" IS NOT NULL AND lower(b.currency) = 'usd'
          AND b."occurredAt" >= e."joinedAt" AND b."occurredAt" <= now()
      ) payment ON true
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS total FROM audits a WHERE a."userId" = e."userId"
          AND a.status = 'COMPLETED' AND a."startedAt" >= payment.paid_at AND a."completedAt" <= now()
      ) checks
      WHERE e.plan IN ('BUILDER', 'TEAM') AND u.role = 'user'
        AND u.id <> ALL(${getEnv().ADMIN_USER_IDS}::text[])
      ORDER BY e.plan, e."joinedAt", e.id`,
    prisma.waitlistPosition.findMany({ select: { plan: true, lastPosition: true } }),
  ], { isolationLevel: 'RepeatableRead' })
  return { entries, conversionRows: buildConversionRows(entries), capRows: buildCapRows(positions), funnel: buildFunnel(entries) }
}
