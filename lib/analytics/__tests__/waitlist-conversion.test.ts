import { describe, expect, it } from 'vitest'
import {
  buildCapRows,
  buildConversionRows,
  buildFunnel,
  capRowsToCsv,
  conversionRowsToCsv,
  tierLabel,
  tierPercent,
  tierSlotCap,
  waitlistEntryStatsToCsv,
  type WaitlistEntryStats,
} from '@/lib/analytics/waitlist-conversion'

function makeEntry(overrides: Partial<WaitlistEntryStats> = {}): WaitlistEntryStats {
  const base: WaitlistEntryStats = {
    id: 'entry-1',
    email: 'join@example.com',
    accountEmail: 'account@example.com',
    plan: 'BUILDER',
    tier: 1,
    joinedAt: new Date('2026-07-01T00:00:00Z'),
    invitedAt: null,
    convertedAt: null,
    source: null,
    campaign: 'waitlist_launch_2026',
    subscriptionStatus: 'NONE',
    currentPlan: 'FREE',
    completedAudits: 0,
    purchased: false,
    active: false,
  }
  return { ...base, ...overrides }
}

describe('tier helpers', () => {
  it('labels tiers by discount percent and maps slot caps to 500/500', () => {
    expect(tierLabel(1)).toContain('25%')
    expect(tierLabel(2)).toContain('15%')
    expect(tierLabel(null)).toContain('list')
    expect(tierPercent(1)).toBe(25)
    expect(tierPercent(2)).toBe(15)
    expect(tierPercent(null)).toBeNull()
    expect(tierSlotCap(1)).toBe(500)
    expect(tierSlotCap(2)).toBe(500)
    expect(tierSlotCap(null)).toBeNull()
  })
})

describe('buildConversionRows', () => {
  const entries = [
    makeEntry({ plan: 'BUILDER', tier: 1, purchased: true }),
    makeEntry({ plan: 'BUILDER', tier: 1, purchased: true, invitedAt: new Date() }),
    makeEntry({ plan: 'BUILDER', tier: 1, purchased: false, invitedAt: new Date() }),
    makeEntry({ plan: 'BUILDER', tier: 2, purchased: true }),
    makeEntry({ plan: 'BUILDER', tier: null, purchased: false }),
    makeEntry({ plan: 'TEAM', tier: 1, purchased: true }),
  ]

  it('counts signups, invited, and purchased per plan x tier with rounded conversion', () => {
    const rows = buildConversionRows(entries)
    const proT1 = rows.find((r) => r.plan === 'BUILDER' && r.tier === 1)
    expect(proT1).toMatchObject({ signups: 3, invited: 2, purchased: 2, conversionRate: 67 })
    const proT2 = rows.find((r) => r.plan === 'BUILDER' && r.tier === 2)
    expect(proT2).toMatchObject({ signups: 1, invited: 0, purchased: 1, conversionRate: 100 })
    const proNone = rows.find((r) => r.plan === 'BUILDER' && r.tier === null)
    expect(proNone).toMatchObject({ signups: 1, purchased: 0, conversionRate: 0 })
    const studioT1 = rows.find((r) => r.plan === 'TEAM' && r.tier === 1)
    expect(studioT1).toMatchObject({ signups: 1, purchased: 1, conversionRate: 100 })
    expect(rows).toHaveLength(6)
  })

  it('yields zero conversion rate (not NaN) when a group has no signups', () => {
    const rows = buildConversionRows([makeEntry({ plan: 'BUILDER', tier: 1 })])
    const studioT2 = rows.find((r) => r.plan === 'TEAM' && r.tier === 2)
    expect(studioT2?.signups).toBe(0)
    expect(studioT2?.conversionRate).toBe(0)
  })
})

describe('buildCapRows', () => {
  it('computes claimed, remaining, and fill percent against 500-slot caps', () => {
    const rows = buildCapRows([{ plan: 'BUILDER', lastPosition: 3 }])
    const proT1 = rows.find((r) => r.plan === 'BUILDER' && r.tier === 1)
    expect(proT1).toMatchObject({ cap: 500, claimed: 3, remaining: 497, fillPercent: 1 })
    const proT2 = rows.find((r) => r.plan === 'BUILDER' && r.tier === 2)
    expect(proT2).toMatchObject({ cap: 500, claimed: 0, remaining: 500, fillPercent: 0 })
    expect(rows.some((r) => r.tier === null)).toBe(false)
  })

  it('clamps remaining at zero and fill at 100% once a tier is full', () => {
    const rows = buildCapRows([{ plan: 'BUILDER', lastPosition: 500 }])
    const proT1 = rows.find((r) => r.plan === 'BUILDER' && r.tier === 1)
    expect(proT1).toMatchObject({ claimed: 500, remaining: 0, fillPercent: 100 })
  })
})

describe('buildFunnel', () => {
  it('counts signups, invitations, purchases and use independently', () => {
    const entries = [
      makeEntry({ invitedAt: new Date(), purchased: true, active: true }),
      makeEntry({ invitedAt: new Date(), purchased: true, active: false }),
      makeEntry({ invitedAt: new Date(), purchased: false }),
      makeEntry({ invitedAt: null, purchased: false }),
    ]
    const funnel = buildFunnel(entries)
    const byKey = Object.fromEntries(funnel.map((s) => [s.key, s]))
    expect(byKey.signups.count).toBe(4)
    expect(byKey.invited.count).toBe(3)
    expect(byKey.purchased.count).toBe(2)
    expect(byKey.active.count).toBe(1)
  })

  it('counts direct purchases without an invitation', () => {
    const stages = buildFunnel([makeEntry({ invitedAt: null, purchased: true })])
    expect(stages.map(stage => stage.count)).toEqual([1, 0, 1, 0])
  })

  it('handles an empty waitlist without dividing by zero', () => {
    const funnel = buildFunnel([])
    expect(funnel.map((s) => s.count)).toEqual([0, 0, 0, 0])
  })
})

describe('CSV serializers', () => {
  it('escapes quotes and includes headers for conversion and cap tables', () => {
    const conversionCsv = conversionRowsToCsv(buildConversionRows([makeEntry()]))
    expect(conversionCsv.split('\n')[0]).toBe(
      'plan,tier,tier_label,discount_percent,signups,invited,purchased,conversion_rate_pct'
    )
    const capCsv = capRowsToCsv(buildCapRows([]))
    expect(capCsv.split('\n')[0]).toBe(
      'plan,tier,tier_label,cap,claimed,remaining,fill_percent'
    )
  })

  it('serializes waitlist entries with tier, status, and paid state', () => {
    const csv = waitlistEntryStatsToCsv([
      makeEntry({ email: 'a"b@example.com', purchased: true, active: true }),
    ])
    const lines = csv.split('\n')
    expect(lines[0]).toBe(
      'email,account_email,plan,discount_tier,joined_at,source,campaign,invited_at,converted_at,subscription_status,current_plan,purchased,active,completed_audits'
    )
    expect(lines[1]).toContain('"a""b@example.com"')
    expect(lines[1]).toContain('"yes"')
  })
})
