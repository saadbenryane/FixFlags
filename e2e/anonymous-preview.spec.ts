import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { CARE_HOME } from '../lib/marketing/copy/care-homepage'
import { ANALYTICS_CONSENT_COPY } from '../lib/marketing/copy/legal'
import { SITE_RESULTS_GATE as PREVIEW } from '../lib/marketing/copy/site-results-gate'
import type { SiteResultsGateView } from '../lib/sites/results-gate-contract'

test.use({ actionTimeout: 15_000 })

// Run separately from signup so each journey exercises the one-check anonymous allowance.
test('a signed-out visitor sees the observed server error and a next action before signup', async ({ page, baseURL }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Explicit isolated local proof only')
  test.setTimeout(120_000)
  if (!baseURL || !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)) throw new Error('Local app required')
  const runtime = JSON.parse(await readFile('.cache/customer-reliability-runtime.json', 'utf8'))
  const configured = await page.request.post(`${runtime.fixtureOrigin}/control`, {
    headers: { Authorization: `Bearer ${runtime.token}` }, data: { fixtureEnabled: true, broken: true, missingTitle: false },
  })
  expect(configured.ok()).toBe(true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const consent = page.getByRole('button', { name: ANALYTICS_CONSENT_COPY.necessaryOnly, exact: true })
  if (await consent.isVisible()) await consent.click()
  await page.getByLabel('Website URL').first().fill(`https://example.com${runtime.prefix}/checkout`)
  const admission = page.waitForResponse(response => new URL(response.url()).pathname === '/api/checks' &&
    response.request().method() === 'POST', { timeout: 15_000 })
  await page.getByRole('button', { name: CARE_HOME.hero.cta, exact: true }).first().click()
  expect((await admission).status()).toBe(201)
  await page.waitForURL(/\/sites\//, { timeout: 15_000 })
  await expect(page.getByText(PREVIEW.pageResponse.httpError(503))).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText(PREVIEW.pageResponse.httpErrorAction)).toBeVisible()
  const preview = await page.evaluate(async () => {
    const response = await fetch(`/api${location.pathname}`, { cache: 'no-store' })
    return { cache: response.headers.get('cache-control'), body: await response.json() as SiteResultsGateView }
  })
  expect(preview.cache).toBe('private, no-store')
  expect(preview.body.observations).toEqual(expect.arrayContaining([
    { check: 'page-response', result: 'attention', pageResponse: { kind: 'http_error', status: 503 } },
  ]))
  expect(preview.body).not.toHaveProperty('flags')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
