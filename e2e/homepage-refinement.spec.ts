import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { CARE_HOME as C, HOMEPAGE_SAMPLE as S, SAMPLE_FLAGS } from '../lib/marketing/copy/care-homepage'
import { BOARD_PREVIEW_COPY as B } from '../lib/marketing/copy/board-preview'
import { MONITORING_SCHEDULE_COPY as M } from '../lib/marketing/copy/monitoring'
import { SITE_SETTINGS_COPY as Settings } from '../lib/marketing/copy/site-settings'
import { SITE_DASHBOARD_COPY } from '../lib/marketing/copy/site-dashboard'
import { UPTIME_COPY as U } from '../lib/marketing/copy/uptime'
import { ANALYTICS_CONSENT_COPY } from '../lib/marketing/copy/legal'
import { accessibilityFailures } from './accessibility-failures'

async function visit(page: Page, theme: 'light' | 'dark' = 'light', path = '/') {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme })
  await page.goto(path, { waitUntil: 'load' })
  const consent = page.getByRole('button', { name: ANALYTICS_CONSENT_COPY.necessaryOnly, exact: true })
  if (await consent.isVisible()) await consent.click()
  // Use the product control instead of replacing a document during its prefetches.
  if (!await page.locator('html').evaluate((node, value) => node.classList.contains(value), theme))
    await page.locator('footer').getByRole('button', { name: 'Toggle theme', exact: true }).click()
  await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  if (path === '/') await expect(page.getByRole('textbox', { name: 'Website URL' }).first()).toBeEnabled()
}

function board(page: Page) { return page.getByRole('region', { name: C.boardAria }) }
async function visitSample(page: Page, theme: 'light' | 'dark' = 'light') {
  await visit(page, theme, '/how-it-works')
  await page.locator('#sample').scrollIntoViewIfNeeded()
  await expect(board(page)).toBeVisible()
}
async function openCard(page: Page, name: string) {
  // Flag rows are independent controls inside the card. Its header opens the category.
  const opener = board(page).getByRole('button', { name: `Open ${name}`, exact: true })
  await opener.click({ position: { x: 24, y: 24 } })
  return opener
}
async function sharedTargets(page: Page) {
  const undersized = await page.locator('main button, main input, main select, [role="dialog"] button').evaluateAll(nodes =>
    nodes.flatMap(node => {
      const box = node.getBoundingClientRect(), style = getComputedStyle(node)
      return box.width && box.height && style.visibility !== 'hidden' && (box.width < 43.99 || box.height < 43.99)
        ? [{ name: node.getAttribute('aria-label') ?? node.textContent?.trim(), width: box.width, height: box.height }] : []
    }))
  expect(undersized).toEqual([])
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).analyze()
  expect(accessibilityFailures(result.violations)).toEqual([])
}

for (const width of [320, 375, 390, 768, 1086, 1280, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`homepage and interactive sample reflow at ${width}px in ${theme}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height: 900 })
    await visit(page, theme)
    await expect(page.getByRole('heading', { level: 1, name: C.hero.headline.join(' '), exact: true })).toBeVisible()
    for (const input of await page.getByRole('textbox', { name: 'Website URL' }).all())
      expect(await input.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16)
    await sharedTargets(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await visitSample(page, theme)
    await expect(board(page).getByText(S.sampleLabel, { exact: true })).toBeVisible()
    for (const category of S.categories) if (category.id !== 'uptime')
      await expect(board(page).getByRole('button', { name: `Open ${category.name}`, exact: true })).toBeVisible()
    await expect(board(page).getByRole('button', { name: U.details, exact: true })).toBeVisible()
    await sharedTargets(page)
    const chart = board(page).getByRole('img', { name: /Flag count across/ })
    await expect.poll(() => chart.evaluate(node => Math.abs((node as SVGSVGElement).viewBox.baseVal.width - node.getBoundingClientRect().width))).toBeLessThan(1)
    const clippedToolbar = await board(page).locator('[data-site-content] > div').first().evaluate(node => [...node.querySelectorAll('button, a')].filter(control => {
      const box = control.getBoundingClientRect(), parent = node.getBoundingClientRect()
      return box.width > 0 && (box.left < parent.left - 1 || box.right > parent.right + 1)
    }).map(control => control.getAttribute('aria-label') ?? control.textContent))
    expect(clippedToolbar).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
  })
}

test('category depth keeps original Flag scope, evidence, guidance and focus', async ({ page }) => {
  await visitSample(page)
  const opener = board(page).getByRole('button', { name: 'Open Conversion', exact: true })
  await opener.focus(); await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Conversion', exact: true })).toBeVisible()
  await expect(dialog.getByText(S.couldNotVerify, { exact: true })).toBeVisible()
  const detail = dialog.getByRole('button', { name: 'View Flag for Add to cart', exact: true })
  await detail.focus(); await page.keyboard.press('Enter')
  await expect(dialog.getByRole('heading', { name: SAMPLE_FLAGS.checkout.title, exact: true })).toBeFocused()
  await expect(dialog.getByText(SAMPLE_FLAGS.checkout.observed, { exact: true })).toBeVisible()
  await expect(dialog.getByText(SAMPLE_FLAGS.checkout.expected, { exact: true })).toBeVisible()
  await expect(dialog.getByText(S.sampleScope(SAMPLE_FLAGS.checkout.scope), { exact: true })).toBeVisible()
  await expect(dialog.locator('a[href*=".example/"]')).toHaveCount(0)
  await dialog.getByText('Check details', { exact: true }).click()
  await expect(dialog.getByRole('link', { name: S.guidanceAction, exact: true })).toHaveAttribute('href', '/docs/fix-with-ai')
  await page.keyboard.press('Tab')
  expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true)
  await dialog.getByRole('button', { name: 'Back to Conversion', exact: true }).click()
  await expect(detail).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible(); await expect(opener).toBeFocused()
})

test('mobile depth uses the viewport and each page’s own illustrative capture', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); await visitSample(page)
  const opener = await openCard(page, 'Pages')
  const dialog = page.getByRole('dialog'), box = await dialog.boundingBox()
  expect(box!.width).toBeCloseTo(375, 0); expect(box!.height).toBeCloseTo(812, 0)
  await dialog.getByRole('button', { name: `Open ${SAMPLE_FLAGS.availability.title}`, exact: true }).click()
  await expect(dialog.getByRole('img', { name: S.availabilityAlt, exact: true })).toHaveAttribute('src', /pricing-unavailable\.png/)
  await expect(dialog.getByText(S.availabilityObserved, { exact: true })).toBeVisible()
  await expect(dialog.getByText(S.sampleScope(SAMPLE_FLAGS.availability.scope), { exact: true })).toBeVisible()
  await expect(dialog.locator('a[href*=".example/"]')).toHaveCount(0)
  await expect(dialog.locator('time')).toHaveCount(2)
  await sharedTargets(page)
  await page.keyboard.press('Escape'); await expect(opener).toBeFocused()
})

test('unverified signup and analytics delivery remain separate from checked observations', async ({ page }) => {
  await visitSample(page)
  await openCard(page, 'Conversion')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(S.couldNotVerify, { exact: true })).toBeVisible()
  await dialog.getByText('Check details', { exact: true }).click()
  await expect(dialog.getByText(S.connections, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await board(page).getByRole('button', { name: 'Open Tracking', exact: true }).click()
  await expect(dialog.getByText(S.notChecked, { exact: true })).toBeVisible()
  await expect(dialog.getByText('Analytics delivery', { exact: true })).toBeVisible()
  await dialog.locator('summary').filter({ hasText: 'Analytics delivery' }).click()
  await expect(dialog.getByText(/does not prove it reached an analytics account/)).toBeVisible()
})

test('illustrative history, monitoring and HTTP uptime retain separate scope', async ({ page }) => {
  await visitSample(page)
  await board(page).getByRole('button', { name: U.details, exact: true }).click()
  await page.getByRole('dialog').getByText('Check details', { exact: true }).click()
  await expect(page.getByRole('dialog').getByText(U.scope, { exact: false })).toBeVisible()
  await expect(page.getByRole('dialog').getByText(U.limitation, { exact: false })).toBeVisible()
  await page.keyboard.press('Escape')
  await board(page).getByRole('button', { name: 'Timeline', exact: true }).click()
  await expect(board(page).getByText(S.sampleLabel, { exact: true })).toBeVisible()
  await expect(board(page).getByRole('list', { name: B.checkHistory, exact: true })).toBeVisible()
  await board(page).getByRole('button', { name: /^Monitoring:/ }).click()
  await page.getByRole('region', { name: M.title, exact: true }).getByRole('button', { name: M.edit, exact: true }).click()
  const editor = page.getByRole('dialog')
  await expect(editor.getByRole('option')).toHaveText([M.weekly, M.off])
  await expect(editor.getByText(M.uptimeFrequency, { exact: true })).toBeVisible()
  await expect(editor.getByRole('button', { name: M.updateSample, exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await board(page).getByRole('button', { name: Settings.pause, exact: true }).click()
  await expect(board(page).getByRole('button', { name: Settings.resume, exact: true })).toBeVisible()
  await board(page).getByRole('button', { name: 'Overview', exact: true }).click()
  await expect(board(page).getByRole('button', { name: U.details, exact: true })).toContainText(U.states.paused)
  await board(page).getByRole('button', { name: 'Settings', exact: true }).click()
  await board(page).getByRole('button', { name: Settings.resume, exact: true }).click()
  await expect(board(page).getByRole('button', { name: Settings.pause, exact: true })).toBeVisible()
})

test('the example email opens the dated finding and returns focus to the email', async ({ page }) => {
  await visit(page)
  const opener = page.getByRole('button', { name: C.notifications.action, exact: true })
  await opener.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('time')).toHaveCount(2)
  await expect(dialog.getByText(SAMPLE_FLAGS.availability.fix, { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Back to example email' }).press('Enter')
  await expect(opener).toBeFocused()
})

test('an anonymous check without an ownership cookie preserves the Site through sign-in', async ({ page }) => {
  let submitted: unknown
  await page.route('**/api/checks', async route => {
    submitted = route.request().postDataJSON()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reportId: 'sample-audit', siteId: 'submitted-site', isLoggedIn: false }) })
  })
  await visit(page)
  await page.getByRole('textbox', { name: 'Website URL' }).first().fill('https://example.com')
  await page.getByRole('button', { name: C.hero.cta, exact: true }).first().click()
  await expect(page).toHaveURL(url => url.pathname === '/sign-in' &&
    url.searchParams.get('next') === '/sites/submitted-site', { timeout: 15000 })
  expect(submitted).toMatchObject({ url: 'https://example.com', source: 'homepage' })
})

test('reduced motion and shared controls remain usable across sample views', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); await visitSample(page)
  for (const view of ['Overview', 'Timeline', 'Settings']) {
    await board(page).getByRole('button', { name: view, exact: true }).click()
    if (view === 'Settings') await expect(board(page).getByRole('region', { name: S.navigation.integrations, exact: true })).toBeVisible()
    await sharedTargets(page)
    expect(await board(page).evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(await board(page).evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length)).toBe(0)
  }
})

test('category depth retains keyboard containment and accessible names in both themes', async ({ page }) => {
  for (const theme of ['light', 'dark'] as const) {
    await visitSample(page, theme)
    await openCard(page, 'Pages')
    const dialog = page.getByRole('dialog')
    for (const direction of ['Tab', 'Shift+Tab']) for (let step = 0; step < 12; step++) {
      await page.keyboard.press(direction)
      expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true)
    }
    await accessible(page)
    await page.keyboard.press('Escape')
  }
})

test('both homepage website fields have distinct keyboard focus in both themes', async ({ page }) => {
  for (const width of [375, 1280]) for (const theme of ['dark', 'light'] as const) {
    await page.setViewportSize({ width, height: 900 })
    await visit(page, theme)
    const entries = page.locator('main [data-audit-entry]')
    await expect(entries).toHaveCount(2)
    for (const entry of await entries.all()) {
      const input = entry.getByRole('textbox', { name: 'Website URL' })
      const submit = entry.getByRole('button', { name: C.hero.cta, exact: true })
      await submit.focus()
      await page.keyboard.press('Shift+Tab')
      await expect(input).toBeFocused()
      const focus = await input.evaluate(node => {
        const style = getComputedStyle(node)
        const parent = node.closest('[data-audit-entry]')!
        const painted = document.createElement('canvas').getContext('2d')!
        const luminance = (color: string) => {
          painted.clearRect(0, 0, 1, 1)
          painted.fillStyle = color
          painted.fillRect(0, 0, 1, 1)
          const [red, green, blue] = [...painted.getImageData(0, 0, 1, 1).data].slice(0, 3).map(channel => {
            const value = channel / 255
            return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
          })
          return .2126 * red + .7152 * green + .0722 * blue
        }
        const colors = [luminance(style.outlineColor), luminance(getComputedStyle(parent).backgroundColor)]
        return { width: parseFloat(style.outlineWidth), style: style.outlineStyle,
          contrast: (Math.max(...colors) + .05) / (Math.min(...colors) + .05) }
      })
      expect(focus.style).toBe('solid')
      expect(focus.width).toBeGreaterThanOrEqual(2)
      expect(focus.contrast).toBeGreaterThanOrEqual(3)
      await page.keyboard.press('Tab')
      await expect(submit).toBeFocused()
    }
  }
})

test('brand controls meet text contrast requirements in both themes', async ({ page }) => {
  for (const theme of ['light', 'dark'] as const) {
    await visit(page, theme)
    await page.getByRole('textbox', { name: 'Website URL' }).first().fill('https://example.com')
    const button = page.getByRole('button', { name: C.hero.cta, exact: true }).first()
    for (const hover of [false, true]) {
      if (hover) await button.hover(); else await page.mouse.move(0, 0)
      await page.waitForTimeout(250)
      const contrast = await button.evaluate(node => {
        const style = getComputedStyle(node)
        const luminance = (rgb: string) => {
          const channels = rgb.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(value => { const s = value / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 })
          return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
        }
        const fg = luminance(style.color), bg = luminance(style.backgroundColor)
        return { ratio: (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05), background: style.backgroundColor, foreground: style.color }
      })
      expect(contrast.foreground).toBe('rgb(11, 11, 13)')
      expect(contrast.ratio).toBeGreaterThanOrEqual(4.5)
      if (!hover) expect(contrast.background).toBe('rgb(255, 90, 0)')
      await test.info().attach(`orange-${theme}-${hover ? 'hover' : 'rest'}`, { contentType: 'application/json',
        body: Buffer.from(JSON.stringify({ ...contrast, smallTextMinimum: 4.5 })) })
    }
    await accessible(page)
  }
})

for (const [view, flagId] of [['Overview', 'availability'], ['Pages', 'availability'], ['Timeline', 'contact']] as const) {
  test(`sample Flag returns to its ${view} workspace and actual opener`, async ({ page }) => {
    await visitSample(page)
    const navigation = board(page).getByRole('button', { name: view, exact: true })
    await navigation.click()
    const title = SAMPLE_FLAGS[flagId].title
    const trigger = board(page).getByRole('button', { name: view === 'Timeline' ? title : `Open ${title}`, exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: `Back to ${view}`, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(navigation).toHaveAttribute('aria-pressed', 'true')
    await expect(trigger).toBeFocused()
  })
}

test('selected page fixes use the native clipboard and keep their exact scope', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Native clipboard permission proof uses Chromium')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await visitSample(page)
  await board(page).getByRole('button', { name: 'Pages', exact: true }).click()
  await board(page).getByRole('button', { name: 'Select Flags', exact: true }).click()
  const box = board(page).getByRole('checkbox', { name: `Select ${SAMPLE_FLAGS.availability.title}`, exact: true })
  const label = board(page).locator('label').filter({ has: page.getByRole('checkbox', { name: `Select ${SAMPLE_FLAGS.availability.title}`, exact: true }) })
  const bounds = await label.boundingBox()
  expect(bounds!.width).toBeGreaterThanOrEqual(44)
  expect(bounds!.height).toBeGreaterThanOrEqual(44)
  await label.click({ position: { x: 2, y: 2 } })
  await expect(box).toBeChecked()
  await expect(board(page).getByText('1 selected', { exact: true })).toBeVisible()
  await board(page).getByRole('button', { name: SITE_DASHBOARD_COPY.fixSelected(1), exact: true }).click()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain(SAMPLE_FLAGS.availability.prompt)
  expect(copied).not.toContain(SAMPLE_FLAGS.contact.prompt)
  expect(copied).not.toContain(SAMPLE_FLAGS.checkout.prompt)
  await board(page).getByRole('button', { name: 'Cancel selection', exact: true }).click()
  await expect(box).toHaveCount(0)
})

for (const theme of ['light', 'dark'] as const) test(`workspace reflows with 200 percent text in ${theme}`, async ({ page }) => {
  await visitSample(page, theme)
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  // Resize the mounted workspace so its live layout and chart observers are exercised.
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const view of ['Overview', 'Pages', 'Timeline', 'Settings']) {
      await board(page).getByRole('button', { name: view, exact: true }).click()
      if (view === 'Settings') await expect(board(page).getByRole('region', { name: S.navigation.integrations, exact: true })).toBeVisible()
      expect(await board(page).evaluate(node => node.scrollWidth - node.clientWidth), `${view} workspace at ${width}px`).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${view} page at ${width}px`).toBeLessThanOrEqual(1)
      await sharedTargets(page)
    }
  }
})

test.describe('Homepage first paint', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })

  test('shows the headline, URL entry and incident example before hydration', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toContainText(C.hero.headline[0])
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport()
    await expect(page.getByLabel('Website URL').first()).toBeVisible()
    await expect(page.getByRole('complementary', { name: C.hero.example.label })).toBeVisible()
  })
})
