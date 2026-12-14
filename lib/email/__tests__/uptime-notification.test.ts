import { afterEach, expect, it, vi } from 'vitest'
import { load } from 'cheerio'
import { uptimeNotificationEmail } from '../uptime-notification'

afterEach(() => vi.unstubAllEnvs())
const input = { projectId: 'site/<id>', url: 'https://example.com/shop?category=books&sort=new',
  at: new Date('2026-11-02T09:00:00Z'), reason: 'response_error' }

it('shows what changed after an outage without claiming pages or checkout work', () => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://validation.example.test')
  const email = uptimeNotificationEmail({ ...input, kind: 'RECOVERED', failureStatusCode: 404, recoveryStatusCode: 200 })
  const $ = load(email.html)
  expect($('h1').text()).toBe('The monitored page is responding again')
  expect(email.text).toContain('Before\n\nTwo checks found this page unavailable.\n\nHTTP 404')
  expect(email.text).toContain('Now\n\nThe latest check received a successful response from this address.\n\nHTTP 200')
  expect(email.text).toContain('This check does not test page content, forms or checkout.')
  expect(email.text).toContain('Checked Nov 2, 2026, 9:00 AM UTC.')
  expect(email.html).not.toContain('category=books')
  expect(email.text).toContain('https://example.com/shop')
  expect(email.text).toContain('https://validation.example.test/sites/site%2F%3Cid%3E?view=timeline')
  expect(email.text).not.toMatch(/recovery verified|availability probe|all clear|check your hosting/i)
})

it('explains the failed checks and next step without inventing a previous online observation', () => {
  const email = uptimeNotificationEmail({ ...input, kind: 'DOWN', failureStatusCode: 404 })
  expect(email.subject).toBe('Page unavailable on example.com')
  expect(email.text).toContain('Now\n\nTwo checks found this page unavailable.\n\nHTTP 404')
  expect(email.text).toContain('Restore the page, or redirect the monitored address to its replacement.')
  expect(email.text).not.toContain('Before')
  expect(email.html).not.toMatch(/<hr\b|border-(top|bottom|left|right):/)
})

it('shows the recorded certificate failure and peer without inferring an HTTP response', () => {
  const email = uptimeNotificationEmail({ ...input, kind: 'DOWN', reason: 'certificate_expired',
    failureOrigin: 'https://edge.example.com:8443' })
  expect(email.text).toContain('Certificate expired at https://edge.example.com:8443')
  expect(email.text).toContain('Renew the certificate on the affected HTTPS endpoint')
  expect(email.text).not.toMatch(/HTTP \d{3}/)
})

it('bounds the incident by real observations and omits missing history', () => {
  const timestamps = { firstFailedAt: new Date('2026-11-02T08:50:00Z'), confirmedAt: new Date('2026-11-02T08:51:00Z') }
  const email = uptimeNotificationEmail({ ...input, ...timestamps, kind: 'RECOVERED', lastPassedAt: new Date('2026-11-02T08:40:00Z') })
  expect(email.text).toMatch(/Last successful check.*8:40 AM UTC[\s\S]+First failed check.*8:50 AM UTC[\s\S]+Confirmed.*8:51 AM UTC[\s\S]+Back online.*9:00 AM UTC/)
  expect(uptimeNotificationEmail({ ...input, ...timestamps, kind: 'DOWN' }).text).not.toContain('Last successful check')
})
