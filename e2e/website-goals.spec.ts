import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { SOLUTIONS_INDEX } from '../lib/marketing/copy/acquisition'
import { WEBSITE_GOALS } from '../lib/marketing/copy/website-goals'
import { CARE_HOME } from '../lib/marketing/copy/care-homepage'
import { ANALYTICS_CONSENT_COPY } from '../lib/marketing/copy/legal'

for (const width of [1280, 360]) {
  test(`find a website check by customer goal at ${width}px`, async ({ page, baseURL, context }) => {
    test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Isolated browser review only')
    if (!baseURL || !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)) throw new Error('Local app required')
    test.setTimeout(100_000)
    const origin = new URL(baseURL).origin
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/')
    await page.getByRole('button', { name: ANALYTICS_CONSENT_COPY.necessaryOnly }).click()
    const goals = page.getByRole('region', { name: CARE_HOME.business.heading.join(' ') })
    await goals.scrollIntoViewIfNeeded()
    await page.evaluate(() => document.fonts.ready)
    await goals.screenshot({ path: test.info().outputPath('goals-' + width + '.png'), animations: 'disabled' })
    const titles = new Set<string>()
    for (const { href, question } of WEBSITE_GOALS) {
      const link = goals.getByRole('link').filter({ hasText: question })
      await expect(link).toHaveAttribute('href', href)
      await link.press('Enter')
      await page.waitForURL(url => url.pathname === href)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(href + '$'))
      await expect(page.getByLabel('Website URL').first()).toBeEditable()
      await expect(page.getByRole('button', { name: CARE_HOME.hero.cta }).first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), href).toBe(true)
      titles.add(await page.title())
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
      expect(axe.violations.map(v => [v.id, v.nodes.map(node => node.target)]), href).toEqual([])
      await page.goBack()
      await expect(goals).toBeVisible()
    }
    expect(titles.size).toBe(WEBSITE_GOALS.length)
    await goals.getByRole('link', { name: CARE_HOME.business.action }).click()
    await page.waitForURL('**/solutions')
    await expect(page.getByRole('heading', { level: 1, name: SOLUTIONS_INDEX.title })).toBeVisible()
    const scripts = await page.locator('script[type="application/ld+json"]').allTextContents()
    const items = scripts.map(text => JSON.parse(text)).find(data => data['@type'] === 'ItemList')?.itemListElement
    expect(items).toHaveLength(WEBSITE_GOALS.length)
    expect(items.map((item: { url: string }) => new URL(item.url).pathname)).toEqual(WEBSITE_GOALS.map(goal => goal.href))
    const discovery = await page.request.get('/llms.txt')
    expect(discovery.ok()).toBeTruthy()
    const text = await discovery.text()
    for (const { href } of WEBSITE_GOALS) expect(text).toContain(href)
  })
}
