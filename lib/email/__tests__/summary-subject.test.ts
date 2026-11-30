import { describe, expect, it } from 'vitest'
import { summarySubject, type SummarySite } from '../website-summary'

const site = (overrides: Partial<SummarySite> = {}): SummarySite => ({
  id: 's', url: 'https://shop.com', problems: 0, checkedAt: new Date('2026-11-10T09:00:00Z'),
  incomplete: false, failed: false, unchanged: false, availability: null, ...overrides,
})

describe('summary subject', () => {
  it('leads with the number of problems across websites', () => {
    expect(summarySubject('WEEKLY', [site({ problems: 1 }), site({ problems: 2 })])).toBe('Weekly summary: 3 problems to review')
    expect(summarySubject('DAILY', [site({ problems: 1 })])).toBe('Daily summary: 1 problem to review')
  })

  it('says no problems were found only when every website has a fresh, complete check', () => {
    expect(summarySubject('WEEKLY', [site(), site()])).toBe('Weekly summary: no problems found')
    for (const gap of [{ checkedAt: null }, { incomplete: true }, { failed: true }, { stale: true }, { urgentOnly: true }])
      expect(summarySubject('WEEKLY', [site(), site(gap)])).toBe('Your weekly website update')
    expect(summarySubject('WEEKLY', [])).toBe('Your weekly website update')
    expect(summarySubject('WEEKLY', [site()], 2)).toBe('Your weekly website update')
  })

  it('leads with current availability ahead of past recoveries', () => {
    const recoveries = { count: 1, since: new Date('2026-11-03T09:00:00Z') }
    expect(summarySubject('WEEKLY', [site({ recoveries })])).toBe('Weekly summary: 1 page recovery recorded')
    expect(summarySubject('WEEKLY', [site({ recoveries, availability: 'unresolved' })]))
      .toBe('Weekly summary: 1 watched page needs attention')
  })
  it('points to actual repairs when there is no current problem or availability change', () => {
    const verifiedFix = { flagId: 'original', title: 'Exact recorded problem', verifiedAt: new Date('2026-11-10T09:00:00Z') }
    expect(summarySubject('WEEKLY', [site({ verifiedFix })])).toBe('Weekly summary: see your verified fix')
    expect(summarySubject('WEEKLY', [site({ verifiedFix, problems: 1 })])).toBe('Weekly summary: 1 problem to review')
  })
})
