import { test, expect } from '@playwright/test'
import { archivePreviews, previewDatabase, waitForPreviewWrites } from './support/preview-archive'
import { readFile } from 'node:fs/promises'
import { CARE_HOME } from '../lib/marketing/copy/care-homepage'
import { ANALYTICS_CONSENT_COPY } from '../lib/marketing/copy/legal'
import { SITE_RESULTS_GATE as PREVIEW } from '../lib/marketing/copy/site-results-gate'
import type { SiteResultsGateView } from '../lib/sites/results-gate-contract'
import { CHECK_VISITOR_HANDOFF } from '../lib/audit/check-visitor-handoff'

test.use({ actionTimeout: 15_000 })

// Run separately from signup so each journey exercises the one-check anonymous allowance.
test('a signed-out visitor can see and recheck a page failure before signup on a narrow phone', async ({ page, baseURL }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Explicit isolated local proof only')
  test.setTimeout(190_000)
  if (!baseURL || !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)) throw new Error('Local app required')
  const runtime = JSON.parse(await readFile('.cache/customer-reliability-runtime.json', 'utf8'))
  const configured = await page.request.post(`${runtime.fixtureOrigin}/control`, {
    headers: { Authorization: `Bearer ${runtime.token}` }, data: { fixtureEnabled: true, broken: true, missingTitle: false },
  })
  expect(configured.ok()).toBe(true)
  await page.setViewportSize({ width: 320, height: 480 })
  await page.goto('/')
  const consent = page.getByRole('button', { name: ANALYTICS_CONSENT_COPY.necessaryOnly, exact: true })
  if (await consent.isVisible()) await consent.click()
  await page.getByLabel('Website URL').first().fill(`https://example.com${runtime.prefix}/checkout`)
  const admission = page.waitForResponse(response => new URL(response.url()).pathname === '/api/checks' &&
    response.request().method() === 'POST' && response.status() !== CHECK_VISITOR_HANDOFF.preparedStatus, { timeout: 15_000 })
  await page.getByRole('button', { name: CARE_HOME.hero.cta, exact: true }).first().click()
  const created = await admission
  expect(created.status()).toBe(201)
  const { reportId } = await created.json()
  expect(reportId).toBeTruthy()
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

  const originalSite = new URL(page.url()).pathname
  const recheck = page.getByRole('button', { name: PREVIEW.recheckPage, exact: true })
  await expect(recheck).toBeVisible({ timeout: 90_000 })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 820 })
    await expect(page.getByText(PREVIEW.firstAction, { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: test.info().outputPath('failure-' + width + '.png'), fullPage: true })
  }
  await expect.poll(async () => page.evaluate(async () =>
    (await (await fetch('/api' + location.pathname)).json()).state), { timeout: 90_000 }).toBe('ready')
  const db = previewDatabase()
  try {
    await waitForPreviewWrites(db, [reportId])
    const { startedAt } = await db.audit.findUniqueOrThrow({ where: { id: reportId }, select: { startedAt: true } })
    expect(startedAt).not.toBeNull()
    await expect(page.locator('time')).toHaveAttribute('datetime', startedAt!.toISOString())
    await archivePreviews(page.request, runtime, db, [reportId])
    await page.reload()
    await expect(page.locator('time')).toHaveAttribute('datetime', startedAt!.toISOString())
  } finally { await db.$disconnect() }
  await expect(page.getByText(PREVIEW.pageResponse.httpError(503))).toBeVisible()
  const restored = await page.request.post(`${runtime.fixtureOrigin}/control`, {
    headers: { Authorization: `Bearer ${runtime.token}` }, data: { fixtureEnabled: true, broken: false, missingTitle: false },
  })
  expect(restored.ok()).toBe(true)
  await recheck.focus()
  await recheck.evaluate(control => control.scrollIntoView({ block: 'start' }))
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).not.toBeInViewport()
  await recheck.press('Enter')
  await expect(heading).toBeFocused({ timeout: 20_000 })
  await expect(heading).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('heading', { name: PREVIEW.comparison.recovered })).toBeVisible({ timeout: 90_000 })
  const times = await page.locator('time').evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')!))
  expect(times).toHaveLength(2)
  expect(Date.parse(times[0])).toBeLessThan(Date.parse(times[1]))
  await page.reload()
  await expect(page.getByRole('heading', { name: PREVIEW.comparison.recovered })).toBeVisible()
  expect(await page.locator('time').evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')!))).toEqual(times)
  await expect(page.getByText(PREVIEW.pageResponse.httpError(503))).toHaveCount(0)
  await expect(heading).toHaveText(PREVIEW.ready.title('example.com'), { timeout: 90_000 })
  await expect(recheck).toHaveCount(0)
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 820 })
    await expect(page.getByText(PREVIEW.comparison.status(503), { exact: true })).toBeVisible()
    await expect(page.getByText(PREVIEW.comparison.status(200), { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: test.info().outputPath('restored-' + width + '.png'), fullPage: true })
  }
  expect(new URL(page.url()).pathname).toBe(originalSite)
  await expect(page.getByRole('link', { name: PREVIEW.signUp })).toHaveAttribute('href', `/sign-up?next=${encodeURIComponent(originalSite)}`)
})
