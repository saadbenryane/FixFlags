import { weeklyMonitoringStartedEmail } from '../monitoring-started'
import { afterEach, expect, it, vi } from 'vitest'
import { websiteSummaryEmail, type SummarySite } from '../website-summary'
import { uptimeNotificationEmail } from '../uptime-notification'
import { load } from 'cheerio'

afterEach(() => vi.unstubAllEnvs())
const site: SummarySite = { id: 'website', url: 'https://example.com', checkedAt: new Date('2026-10-28T08:00:00Z'),
  problems: 0, incomplete: false, failed: false, unchanged: false, availability: null }
it('distinguishes missing, incomplete, old and failing checks without claiming everything is healthy', () => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://validation.example.test')
  const email = websiteSummaryEmail({ cadence: 'DAILY', asOf: new Date('2026-10-29T09:00:00Z'), timeZone: 'UTC', totalSites: 4,
    sites: [{ ...site, checkedAt: null }, { ...site, incomplete: true }, { ...site, unchanged: true }, { ...site, problems: 3, availability: 'unavailable' }] })
  expect(email.text).toContain('No completed website review yet.')
  expect(email.text).toContain('Coverage was limited.')
  expect(email.text).toContain('The watched page was unavailable in the latest uptime check.')
  expect(email.text).toContain('No newer completed review since the last summary.')
  expect(email.text).toContain('3 problems to review')
  expect(email.html).toContain('https://validation.example.test/settings#email-updates')
  expect(email.html).not.toMatch(/<script|<style|@font-face|<hr/)
  expect(email.text).not.toContain('All clear')
})
it('shares the last check time without giving limited coverage an all-clear', () => {
  const email = websiteSummaryEmail({ cadence: 'DAILY', sites: [{ ...site, incomplete: true }], totalSites: 1,
    timeZone: 'UTC', asOf: new Date('2026-10-29T09:00:00Z') })
  expect(email.text).toContain('Last website review')
  expect(email.text).toContain('Coverage was limited.')
  expect(email.text).not.toMatch(/no problems to review/i)
  expect(email.html).not.toMatch(/no problems to review/i)
})
it('shows confirmed recovery and distinguishes an unresolved incident from fresh downtime', () => {
  const email = websiteSummaryEmail({ cadence: 'WEEKLY', timeZone: 'UTC', asOf: new Date('2026-10-29T09:00:00Z'), totalSites: 2,
    sites: [{ ...site, id: 'recovered', recoveries: { count: 1, since: new Date('2026-10-22T09:00:00Z') } },
      { ...site, id: 'unresolved', url: 'https://other.example.com/pricing?access=private#current', availability: 'unresolved' }] })
  expect(email.text).toContain('1 page recovery recorded since Oct 22, 2026, 9:00 AM UTC.')
  expect(email.text).toContain('An earlier outage remains open. We haven’t confirmed recovery.')
  expect(email.text).toContain('Watched page /pricing.')
  expect(email.text).not.toMatch(/access=private|#current/)
  expect(email.text).not.toContain('unavailable in the latest uptime check')
  expect(email.html).toContain('/sites/recovered?view=timeline&amp;source=summary-email')
  expect(email.html).toContain('/sites/unresolved?source=summary-email#category-uptime')
})
it('bounds summary size even for accounts with many websites', () => {
  const email = websiteSummaryEmail({ cadence: 'WEEKLY', sites: Array.from({ length: 500 }, () => site),
    totalSites: 500, timeZone: 'UTC', asOf: new Date() })
  expect(Buffer.byteLength(email.html)).toBeLessThan(30_000)
  expect(email.text).toContain('480 more websites')
})
it('does not turn stale results into a current clean bill of health', () => {
  const email = websiteSummaryEmail({ cadence: 'DAILY', sites: [{ ...site, stale: true }], totalSites: 1,
    timeZone: 'UTC', asOf: new Date('2026-10-29T09:00:00Z') })
  expect(email.text).toContain('older than your monitoring schedule')
  expect(email.text).not.toContain('No problems to review')
})
it('previews recorded problems and opens the fix list in both email formats', () => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://validation.example.test')
  const email = websiteSummaryEmail({ cadence: 'DAILY', sites: [{ ...site, id: 'site/<id>', problems: 37,
    issuePreview: ['Images take too much time to load', 'Some links lead to missing pages', 'The contact form has no labels', 'Fourth problem'] }],
    totalSites: 1, timeZone: 'UTC', asOf: new Date('2026-11-10T09:00:00Z') })
  const $ = load(email.html)
  expect($('h1').text()).toBe('Your daily website summary')
  expect($('li').map((_, el) => $(el).text()).get()).toEqual([
    'Images take too much time to load', 'Some links lead to missing pages', 'The contact form has no labels',
  ])
  expect(email.text).toContain('- Images take too much time to load')
  expect(email.text).not.toContain('Fourth problem')
  expect(email.text.match(/37 problems to review/g)).toHaveLength(1)
  const action = $('a').filter((_, el) => $(el).text() === 'View fix instructions')
  expect(action.attr('href')).toBe('https://validation.example.test/sites/site%2F%3Cid%3E/flags?source=summary-email')
  expect(email.text).toContain('View fix instructions: ' + action.attr('href'))
  expect(email.text).toContain('review and copy its fix instructions')
  expect($('a').filter((_, el) => $(el).text() === 'View all websites')).toHaveLength(0)
  expect(email.html).not.toMatch(/<hr\b|border-(top|bottom|left|right):/)
})
it('keeps a linked verified fix separate from current problems within the preview budget', () => {
  const email = websiteSummaryEmail({ cadence: 'WEEKLY', sites: [{ ...site, problems: 3,
    issuePreview: ['Current failure', 'Other failure', 'Extra item'], verifiedFix: { flagId: 'original/flag',
      title: '<Pricing> opens again', verifiedAt: new Date('2026-10-28T08:00:00Z') } }],
    totalSites: 1, timeZone: 'UTC', asOf: new Date('2026-10-29T09:00:00Z') })
  const $ = load(email.html)
  const fix = $('a').filter((_, element) => $(element).text() === '<Pricing> opens again')
  expect(fix.attr('href')).toContain('/sites/website/flags/original%2Fflag?source=summary-email')
  expect(email.text).toContain('Recently verified fix')
  expect(email.text).toContain('Verified Oct 28, 2026, 8:00 AM UTC.')
  expect(email.text).toContain('3 problems to review')
  expect(email.text).not.toContain('Extra item')
  expect(email.html).toContain('&lt;Pricing&gt;')
})
it('escapes and bounds previews without inventing issues for quiet websites', () => {
  const email = websiteSummaryEmail({ cadence: 'WEEKLY', sites: [
    { ...site, problems: 2, issuePreview: [' <script>R&D</script> ', '<script>R&D</script>', 'A'.repeat(500), 'Not shown'] },
    { ...site, issuePreview: ['Old issue must not appear'] },
  ], totalSites: 2, timeZone: 'UTC', asOf: new Date() })
  const $ = load(email.html)
  expect($('script')).toHaveLength(0)
  expect($('li')).toHaveLength(2)
  expect($('li').first().text()).toBe('<script>R&D</script>')
  expect($('li').last().text()).toHaveLength(160)
  expect(email.text).not.toMatch(/Old issue must not appear|Not shown/)
  expect(email.html).toContain('&lt;script&gt;R&amp;D&lt;/script&gt;')
  expect(email.text).toContain('Your weekly website summary')
  expect(email.text).toContain('View website:')
})
it('keeps a full account of long previews below inbox clipping limits', () => {
  const email = websiteSummaryEmail({ cadence: 'DAILY', sites: Array.from({ length: 20 }, (_, i) => ({ ...site,
    id: String(i), problems: 37, issuePreview: ['<'.repeat(500), '>'.repeat(500), '&'.repeat(500)] })),
    totalSites: 20, timeZone: 'UTC', asOf: new Date() })
  expect(Buffer.byteLength(email.html)).toBeLessThan(90_000)
  expect(load(email.html)('li')).toHaveLength(60)
})
it('gives outage and recovery emails a real button and matching plain text action', () => {
  for (const kind of ['DOWN', 'RECOVERED'] as const) {
    const email = uptimeNotificationEmail({ projectId: 'site/<id>', url: site.url, kind, reason: 'response_error', at: new Date('2026-10-29T09:00:00Z') })
    expect(email.html).toContain('/sites/site%2F%3Cid%3E?view=timeline')
    expect(email.html).toContain('View website status</a>')
    expect(email.text).toContain('View website status:')
    expect(email.text).not.toContain('HTTP')
    expect(Buffer.byteLength(email.html)).toBeLessThan(8_000)
  }
})

it('confirms weekly setup without asserting the first check passed or revealing a query', () => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://validation.example.test')
  const email = weeklyMonitoringStartedEmail({ projectId: 'site/id', url: 'https://example.com/pricing?token=private#secret' })
  expect(email.text).toContain('Weekly monitoring is on')
  expect(email.text).toContain('every 10 minutes')
  expect(email.text).toContain('/sites/site%2Fid/settings#watch')
  expect(email.text).toContain('/sites/site%2Fid/settings#notifications')
  expect(email.html + email.text).not.toMatch(/private|secret|all clear/i)
})

it('only promises a next check when the saved date is in the future', () => {
  const asOf = new Date('2026-10-29T09:00:00Z')
  for (const days of [-1, 0, 1]) {
    const nextRunAt = new Date(asOf.getTime() + days * 86400_000)
    const email = websiteSummaryEmail({ cadence: 'WEEKLY', asOf, timeZone: 'UTC', totalSites: 1, sites: [{ ...site, nextRunAt }] })
    expect(email.text.includes('Next scheduled check')).toBe(days > 0)
  }
})
