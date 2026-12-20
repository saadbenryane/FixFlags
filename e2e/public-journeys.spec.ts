import { expect, test } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { CAMPAIGNS, PRODUCT_PAGES, SOLUTION_PAGES } from '@/lib/marketing/copy/acquisition'
import { WAITLIST_PAGE } from '@/lib/marketing/copy/plans'
import AxeBuilder from '@axe-core/playwright'
import { accessibilityFailures } from './accessibility-failures'
import { PUBLIC_SITE_COPY } from '@/lib/marketing/copy/public-site'
import { CARE_HOME, HOMEPAGE_SAMPLE } from '@/lib/marketing/copy/care-homepage'
import { AUDIT_ERRORS } from '@/lib/marketing/copy/errors'
import { ANALYTICS_CONSENT_COPY } from '@/lib/marketing/copy/legal'
import { PRICING } from '@/lib/marketing/copy/plans'
import { PRICING_PAGE_FAQ, PRICING_TIERS } from '@/lib/marketing/copy/pricing-page'
import { SITE_RESULTS_GATE as PREVIEW } from '@/lib/marketing/copy/site-results-gate'
import { CHECK_VISITOR_HANDOFF } from '@/lib/audit/check-visitor-handoff'

// Context routing disables HTTP cache in every supported engine. Page routes
// retain precedence so failure injection observes the actual network request.
test.beforeEach(async ({ context }) => {
  await context.route('**/*', route => route.continue())
})

test('the blog cover fits a small phone without widening its layout viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/blog')
  await expect(page.locator('article').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
})

test('a mobile reader can search troubleshooting and navigate to another guide', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/docs/troubleshooting')
  await expect(page.getByRole('heading', { level: 1, name: 'Troubleshooting' })).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'Search help and docs' })
  await search.fill('Getting started')
  await expect(page.getByRole('search').locator('a[href="/docs/getting-started"]')).toBeVisible()
  await search.clear()
  await page.getByRole('button', { name: 'Open documentation navigation' }).click()
  await page.getByRole('dialog', { name: 'Documentation' }).getByRole('link', { name: 'Getting started' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Getting started' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Documentation' })).toBeHidden()
})

test('the mobile article cover loads once and reading progress follows the article', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const covers: string[] = []
  page.on('request', request => {
    if (request.resourceType() === 'image' && request.url().includes('website-quality-cover')) covers.push(request.url())
  })
  await page.goto('/blog/introducing-fixflags')
  const cover = page.locator('main figure img')
  await expect(cover).toBeVisible()
  await cover.evaluate(image => (image as HTMLImageElement).decode())
  expect(covers).toHaveLength(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  const progress = page.getByRole('progressbar', { name: 'Article reading progress' })
  await expect(progress).toHaveAttribute('aria-valuenow', '0')
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(progress).toHaveAttribute('aria-valuenow', '100')
})

const widths = [320, 375, 768, 1280]

for (const height of [900, 225]) {
  test(`consent and copy feedback leave focused controls reachable at 375x${height}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 375, height })
    if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    const consent = page.getByRole('dialog', { name: ANALYTICS_CONSENT_COPY.title })
    await expect(consent).toBeVisible()
    const copy = page.getByRole('button', { name: CARE_HOME.fixHandoff.copy, exact: true })
    await copy.click()
    const toast = page.getByRole('button', { name: 'Dismiss confirmation', exact: true })
    const manual = page.getByRole('textbox', { name: HOMEPAGE_SAMPLE.guidanceLabel, exact: true })
    if (browserName === 'chromium') {
      await expect(toast).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CARE_HOME.workflow.instructions)
    } else {
      await expect(toast.or(manual).first()).toBeVisible()
    }
    if (await manual.isVisible()) {
      await manual.focus()
      await expect.poll(() => manual.evaluate(element => element instanceof HTMLTextAreaElement &&
        element.selectionStart === 0 && element.selectionEnd === element.value.length)).toBe(true)
    }
    const choice = consent.getByRole('button', { name: ANALYTICS_CONSENT_COPY.necessaryOnly, exact: true })
    await choice.focus()
    await expect.poll(() => choice.evaluate(element => {
      const box = element.getBoundingClientRect()
      const visible = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return Boolean(visible && element.contains(visible))
    })).toBe(true)
    await choice.click()
    await expect(consent).toHaveCount(0)
    await page.getByRole('button', { name: 'Cookie settings', exact: true }).click()
    await expect.poll(() => page.evaluate(() => {
      const focused = document.activeElement
      if (!(focused instanceof HTMLElement)) return false
      const box = focused.getBoundingClientRect()
      const visible = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return Boolean(visible && focused.contains(visible))
    })).toBe(true)
  })
}

test('homepage first-value entry is usable by keyboard', async ({ page }) => {
  const hydrated = page.waitForResponse((response) => response.url().includes('/api/me'))
  await page.goto('/')
  await hydrated
  const urlInput = page.getByRole('textbox', { name: 'Website URL' }).first()
  await expect(urlInput).toBeVisible()
  await urlInput.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/Enter a URL like/i)).toBeVisible()
})

for (const width of widths) {
  test(`homepage has no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const dimensions = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  })

  test(`focused sample preview is usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/how-it-works')
    await expect(page.locator('#sample')).toBeVisible()
    const dimensions = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1)
    expect(errors).toEqual([])
  })

}

for (const width of [320, 375]) {
  test(`mobile sample and primary action remain responsive at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/how-it-works')
    await expect(page.locator('#sample')).toBeVisible()

    const header = page.getByRole('banner')
    const logo = header.getByRole('link', { name: 'FixFlags' })
    const signIn = header.getByRole('link', { name: 'Sign in' })
    await expect(logo).toBeVisible()
    await expect(signIn).toBeVisible()
    const [logoBox, signInBox] = await Promise.all([
      logo.boundingBox(),
      signIn.boundingBox(),
    ])
    expect(logoBox).not.toBeNull()
    expect(signInBox).not.toBeNull()
    expect(logoBox!.x + logoBox!.width).toBeLessThanOrEqual(signInBox!.x)

    await expect(page.getByRole('link', { name: PUBLIC_SITE_COPY.analyze, exact: true })).toBeVisible()
  })
}

test('retired public pages permanently redirect to their canonical destinations', async ({ request }) => {
  for (const [path, destination] of [
    ['/samples', /\/how-it-works#sample$/],
    ['/samples/details', /\/how-it-works#sample$/],
    ['/examples', /\/how-it-works#sample$/],
    ['/use-cases', /\/ai-builders$/],
    ['/integrations', /\/docs\/integrations$/],
    ['/roast', /^(?:https?:\/\/[^/]+)?\/$/],
    ['/request-demo', /\/waitlist$/],
    ['/faq', /\/help#faq$/],
  ] as const) {
    const response = await request.get(path, { maxRedirects: 0 })
    expect(response.status(), path).toBe(308)
    expect(response.headers()['location'], path).toMatch(destination)
  }
})

test('canonical sample reflows at 200% text size and respects reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/how-it-works')
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await page.evaluate(() => document.fonts.ready)

  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  }))
  expect(dimensions.reducedMotion).toBe(true)
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1)

  await page.keyboard.press('Tab')
  const focused = await page.evaluate(() => {
    const active = document.activeElement
    return active !== document.body && active !== document.documentElement
  })
  expect(focused).toBe(true)
})

test('deleted or unknown reports render an explicit not-found state', async ({ page }) => {
  await page.goto('/report/report-that-does-not-exist')
  await expect(page.getByText(/not found|does not exist/i).first()).toBeVisible({
    timeout: 20_000,
  })
})

test('deleted or unknown reports render a helpful empty state with forward actions', async ({ page }) => {
  await page.goto('/report/report-that-does-not-exist')
  await expect(page.getByRole('heading', { name: 'Saved evidence not found' })).toBeVisible({
    timeout: 20_000,
  })
  await expect(
    page.getByText(/saved evidence does not exist or has been removed/i).first()
  ).toBeVisible()
  // Forward actions instead of a dead end.
  await expect(page.getByRole('main').getByRole('link', { name: AUDIT_ERRORS.startCheck, exact: true })).toHaveAttribute('href', '/#audit')
  await expect(page.getByRole('link', { name: 'Dashboard' })).toBeVisible()
  // No raw error page.
  await expect(page.getByText(/could not be loaded/i)).toHaveCount(0)
})

test('legacy report details path redirects after access checks', async ({ page }) => {
  await page.goto('/report/report-that-does-not-exist/details')
  await expect(page.getByText(/not found|does not exist|access denied/i).first()).toBeVisible()
})

test('unknown share tokens render an unavailable or not-found state', async ({ page }) => {
  await page.goto('/share/revoked-or-unknown-share-token')
  await expect(
    page.locator('main').getByText(/not found|does not exist|unavailable/i).first()
  ).toBeVisible()
})

test('parked power-tool help stays closed and website connection Docs remain available', async ({ request, page }) => {
  for (const path of [
    '/help/mcp-and-editors',
  ]) {
    const response = await request.get(path, { maxRedirects: 0 })
    expect(response.status(), path).toBe(404)
  }
  await page.goto('/docs/integrations')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Integration guides')
  await expect(page.getByRole('heading', { name: 'Available integrations' })).toBeVisible()
})

test('/help/mcp redirects to the MCP guide', async ({ request }) => {
  const response = await request.get('/help/mcp', { maxRedirects: 0 })
  expect(response.status()).toBe(308)
  expect(response.headers()['location']).toMatch(/\/docs\/mcp$/)
})

test('keyboard focus stays visible on pricing questions', async ({ page }) => {
  await page.goto('/pricing')
  const question = page.getByRole('button', { name: PRICING_PAGE_FAQ[0].question, exact: true })
  await expect(question).toBeEnabled()
  await question.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(question).toBeFocused()
  await expect.poll(() => question.evaluate(element => {
    const style = getComputedStyle(element)
    return element.matches(':focus-visible') && (style.boxShadow !== 'none' ||
      style.outlineStyle !== 'none' && style.outlineColor !== 'rgba(0, 0, 0, 0)' && parseFloat(style.outlineWidth) >= 2)
  })).toBe(true)
  await page.keyboard.press('Enter')
  await expect(question).toHaveAttribute('aria-expanded', 'true')
})

test('auth and pricing entry points render without client errors', async ({ page }) => {
  const errors: string[] = []
  const recordError = (error: Error) => {
    const detail = (error.stack || error.message).trim()
    if (detail) errors.push(detail)
  }
  page.on('pageerror', recordError)

  await page.goto('/sign-in')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const pricingPage = await page.context().newPage()
  pricingPage.on('pageerror', recordError)
  await pricingPage.goto('/pricing')
  await expect(pricingPage.getByRole('heading', { name: PRICING.headline })).toBeVisible()
  const [free, pro] = PRICING_TIERS
  await expect(pricingPage.getByRole('article')).toHaveCount(2)
  for (const tier of [free, pro]) {
    const plan = pricingPage.getByRole('article', { name: tier.name, exact: true })
    await expect(plan.getByText(tier.price, { exact: true })).toBeVisible()
    await expect(plan.getByRole('link', { name: tier.cta.label, exact: true })).toHaveAttribute('href', tier.cta.href)
  }
  if (!pro.available) {
    await pricingPage.getByRole('link', { name: pro.cta.label, exact: true }).click()
    await pricingPage.waitForURL(url => url.pathname === pro.cta.href)
    await expect(pricingPage.getByRole('heading', { level: 1 })).toBeVisible()
  }
  expect(errors).toEqual([])
})

for (const width of widths) {
  test(`auth shell keeps its wordmark and controls in bounds at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible()

    const geometry = await page.evaluate(() => {
      const logo = document.querySelector<HTMLElement>('header a[href="/"]')
      const rect = logo?.getBoundingClientRect()
      return {
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        logoText: logo?.textContent?.trim(),
        logoLeft: rect?.left ?? -1,
        logoRight: rect?.right ?? Number.POSITIVE_INFINITY,
        logoClientWidth: logo?.clientWidth ?? 0,
        logoScrollWidth: logo?.scrollWidth ?? 1,
      }
    })

    expect(geometry.logoText).toBe('FixFlags')
    expect(geometry.logoLeft).toBeGreaterThanOrEqual(0)
    expect(geometry.logoRight).toBeLessThanOrEqual(geometry.clientWidth)
    expect(geometry.logoScrollWidth).toBeLessThanOrEqual(geometry.logoClientWidth)
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1)
  })
}

test('auth shell supports light and dark themes without reflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/sign-in')
  const themeToggle = page.locator('footer').getByRole('button', { name: 'Toggle theme' })
  await expect(themeToggle).toBeVisible()
  await themeToggle.click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(1)
})

test('anonymous check reaches a Site board without exposing fix prompts', async ({ page }) => {
  test.skip(process.env.E2E_FULL !== 'true', 'Set E2E_FULL=true for the queue-backed journey')
  test.setTimeout(240_000)

  const targetUrl = process.env.E2E_AUDIT_URL ?? 'https://example.com'
  const host = new URL(targetUrl).host
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Website URL' }).first().fill(targetUrl)
  await page.getByRole('button', { name: CARE_HOME.hero.cta, exact: true }).first().click()
  await page.waitForURL(/\/sites\//, { timeout: 30_000 })
  await expect(page.getByRole('heading', { name: PREVIEW.ready.title(host), exact: true })).toBeVisible({ timeout: 150_000 })
  await expect(page.getByRole('link', { name: PREVIEW.signUp })).toBeVisible()
  await expect(page.getByText(PREVIEW.pageResponse.success(200))).toBeVisible()
  await expect(page.getByRole('button', { name: /verify|mark fixed/i })).toHaveCount(0)

  const { pathname } = new URL(page.url())
  const preview = await page.evaluate(async path => {
    const response = await fetch(`/api${path}`, { cache: 'no-store' })
    return { status: response.status, body: await response.json(), cacheControl: response.headers.get('cache-control') }
  }, pathname)
  expect(preview.status).toBe(200)
  expect(preview.cacheControl).toBe('private, no-store')
  expect(preview.body).toMatchObject({ kind: 'results_gate', state: 'ready', observations: expect.arrayContaining([
    { check: 'page-response', result: 'passed', pageResponse: { kind: 'success', status: 200 } },
  ]) })
  for (const field of ['audit', 'flags', 'captures', 'site', 'execution', 'pageUrl']) expect(preview.body).not.toHaveProperty(field)
  await page.reload()
  await expect(page.getByText(PREVIEW.pageResponse.success(200))).toBeVisible()

  await page.goto('/new')
  await page.getByLabel('Website URL').first().fill('https://www.iana.org')
  await page.getByRole('button', { name: PUBLIC_SITE_COPY.analyze, exact: true }).first().click()
  await expect(
    page.getByText(/Create (a free )?account|already used your anonymous|Too many requests/i).first()
  ).toBeVisible()
})

// ---------------------------------------------------------------------------
// Touch tier: axe-core accessibility scans on the canonical routes.
// The signed-in dashboard and a live completed report need E2E_FULL or
// credentialed runs; the public suite scans the routes it can reach.
// ---------------------------------------------------------------------------

const AXE_ROUTES: Array<{ name: string; path: string; expectHeading?: RegExp }> = [
  { name: 'homepage', path: '/' },
  {
    name: 'report (deleted/unknown state)',
    path: '/report/report-that-does-not-exist',
    expectHeading: /Saved evidence not found/,
  },
  {
    name: 'dashboard (anonymous redirects to sign-in)',
    path: '/dashboard',
    expectHeading: /Sign in to your account/,
  },
  { name: 'pricing', path: '/pricing' },
  { name: 'help', path: '/help' },
  { name: 'sign-in', path: '/sign-in' },
]

for (const route of AXE_ROUTES) {
  test(`accessibility: no axe violations on ${route.name}`, async ({ page }) => {
    await page.goto(route.path)
    if (route.expectHeading) {
      await expect(page.getByRole('heading', { level: 1 })).toContainText(route.expectHeading)
    } else {
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    }
    const results = await new AxeBuilder({ page: page as never }).analyze()
    expect(accessibilityFailures(results.violations)).toEqual([])
  })
}

test('accessibility: interactive product sample has no axe violations', async ({ page }) => {
  await page.goto('/how-it-works')
  await expect(page.locator('#sample')).toBeVisible()
  const results = await new AxeBuilder({ page: page as never }).analyze()
  expect(accessibilityFailures(results.violations)).toEqual([])
})

test('accessibility: key marketing surfaces pass in light and dark at launch widths', async ({ page }) => {
  test.setTimeout(120_000)
  const routes = ['/', '/pricing', '/how-it-works'] as const
  const schemes = ['light', 'dark'] as const
  const violations: string[] = []

  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const colorScheme of schemes) {
      await page.emulateMedia({ colorScheme })
      for (const route of routes) {
        await page.goto(route)
        await page.evaluate(theme => localStorage.setItem('theme', theme), colorScheme)
        await page.reload()
        await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${colorScheme}\\b`))
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        const results = await new AxeBuilder({ page: page as never }).analyze()
        violations.push(
          ...accessibilityFailures(results.violations).map(
            (violation) => `${route} ${colorScheme} ${width}px: ${violation}`
          )
        )
      }
    }
  }

  expect(violations).toEqual([])
})

// ---------------------------------------------------------------------------
// Touch tier: viewport matrix for the canonical report and dashboard surfaces
// at 375/768/1280px plus 200% text zoom and reduced motion.
// ---------------------------------------------------------------------------

const DENSITY_WIDTHS = [375, 768, 1280]

for (const width of DENSITY_WIDTHS) {
  test(`Site sample reflows at ${width}px with 200% text and reduced motion`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/how-it-works')
    await page.locator('#sample').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const dimensions = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    }))
    expect(dimensions.reducedMotion).toBe(true)
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1)

    const analyze = page.getByRole('main').getByRole('link', { name: PUBLIC_SITE_COPY.analyze, exact: true })
    await analyze.scrollIntoViewIfNeeded()
    await expect(analyze).toBeVisible()
    await analyze.focus()
    await expect(analyze).toBeFocused()
  })

  test(`dashboard entry reflows at ${width}px with 200% text and reduced motion`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/dashboard')
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible()

    const dimensions = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    }))
    const overflowing = await page.locator('body *').evaluateAll((elements) =>
      elements
        .map((element) => {
          const box = element.getBoundingClientRect()
          return {
            tag: element.tagName.toLowerCase(),
            className: element.getAttribute('class'),
            text: element.textContent?.trim().slice(0, 80),
            left: Math.round(box.left),
            right: Math.round(box.right),
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
          }
        })
        .filter((element) => element.left < -1 || element.right > document.documentElement.clientWidth + 1)
        .slice(0, 12)
    )
    expect(dimensions.reducedMotion).toBe(true)
    expect(
      dimensions.scrollWidth,
      `Overflowing elements: ${JSON.stringify(overflowing)}`
    ).toBeLessThanOrEqual(dimensions.clientWidth + 1)
  })
}


test('public destinations have distinct canonical pages and campaigns stay out of the sitemap', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text()
  const routes = [
    '/new', '/solutions', '/resources', '/for-agencies', '/ai-builders',
    ...Object.keys(PRODUCT_PAGES).map(slug => `/product/${slug}`),
    ...Object.keys(SOLUTION_PAGES).map(slug => `/solutions/${slug}`),
    ...Object.keys(CAMPAIGNS).map(slug => `/campaign/${slug}`),
  ]
  for (const path of routes) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(200)
    const html = await response.text()
    expect(html, path).toMatch(new RegExp(`rel="canonical" href="https?://[^/]+${path}"`))
    expect(sitemap.includes(path + '</loc>'), path).toBe(!path.startsWith('/campaign/'))
    if (path.startsWith('/campaign/')) expect(html, path).toContain('name="robots" content="noindex, follow"')
  }
  expect((await request.get('/campaign/unknown')).status()).toBe(404)
  expect((await request.get('/solutions/unknown')).status()).toBe(404)
  const comparison = await request.get('/compare')
  expect(comparison.ok()).toBe(true)
  expect(comparison.headers()['x-robots-tag'] ?? '').not.toContain('noindex')
})

test('mobile navigation reaches the main offers and the landing page form validates without a browser check', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open menu' }).click()
  const menu = page.getByRole('dialog').filter({ has: page.getByRole('link', { name: 'Solutions' }) })
  for (const [label, href] of [['Product', '/how-it-works'], ['Solutions', '/solutions'], ['Free tools', '/tools'], ['Resources', '/resources'], ['Pricing', '/pricing']]) {
    await expect(menu.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', href)
  }
  await menu.getByRole('link', { name: 'Solutions', exact: true }).click()
  await page.getByRole('link', { name: 'Businesses running ads', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(SOLUTION_PAGES['paid-traffic'].title)
  await expect(page.getByRole('textbox', { name: 'Website URL' })).toHaveAttribute('placeholder', CARE_HOME.hero.placeholder)
  await page.getByRole('button', { name: CARE_HOME.hero.cta, exact: true }).click()
  await expect(page.getByText(/Enter a URL like/i)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(376)
  const audit = await new AxeBuilder({ page }).analyze()
  expect(accessibilityFailures(audit.violations)).toEqual([])
})

test('Pro pricing and signup terms stay visible on the narrow waitlist before a visitor commits', async ({ page }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Disposable local database and controlled email only')
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/waitlist/pro')
  const consent = page.getByRole('button', { name: ANALYTICS_CONSENT_COPY.necessaryOnly, exact: true })
  if (await consent.isVisible()) await consent.click()
  const offer = WAITLIST_PAGE.plans.pro
  await expect(page.getByRole('heading', { name: offer.priceLine })).toBeVisible()
  for (const feature of offer.features) await expect(page.getByText(feature, { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('waitlist-320.png'), fullPage: true })
  const input = page.getByRole('textbox', { name: WAITLIST_PAGE.emailLabel })
  await expect(input).toBeInViewport({ ratio: 1 })
  await input.fill(`public-pro-${randomBytes(10).toString('hex')}@example.invalid`)
  await page.getByRole('button', { name: offer.submit }).click()
  await expect(page.getByRole('status')).toHaveText(WAITLIST_PAGE.success)
  await page.getByRole('tab', { name: 'Team' }).click()
  await expect(page.getByRole('heading', { name: WAITLIST_PAGE.plans.team.priceLine })).toBeVisible()
  await expect(input).toHaveValue('')
  await expect(page.getByText(WAITLIST_PAGE.success)).toHaveCount(0)
})

test('an interested visitor can join the planned Agency waitlist by email', async ({ page }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Disposable local database and controlled email only')
  const address = `public-agency-${randomBytes(10).toString('hex')}@example.invalid`
  await page.goto('/pricing')
  await page.getByRole('link', { name: 'Join Agency waitlist', exact: true }).click()
  await expect(page.getByRole('heading', { name: WAITLIST_PAGE.headline })).toBeVisible()
  await page.getByRole('textbox', { name: 'Email address' }).fill(address)
  const joined = page.waitForResponse(response => response.url().endsWith('/api/stripe/waitlist'))
  await page.getByRole('button', { name: 'Join Agency waitlist' }).click()
  expect(await (await joined).json()).toMatchObject({ ok: true, mode: 'lead' })
  await expect(page.getByRole('status')).toHaveText(WAITLIST_PAGE.success)
})

test('the free tools read FixFlags without submitting any actions on the target', async ({ page }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Local tool runtime only')
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const { path, api, button, result } of [
    { path: '/tools/meta-preview', api: '/api/tools/meta-preview', button: 'Check preview', result: { error: null, title: expect.stringContaining('FixFlags') } },
    { path: '/tools/placeholder-detector', api: '/api/tools/placeholder-detector', button: 'Scan page', result: { error: null, matches: expect.any(Array) } },
    { path: '/tools/broken-link-checker', api: '/api/tools/broken-links', button: 'Check links', result: { checked: expect.any(Number) } },
  ]) {
    await page.goto(path)
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: button, exact: true }) })
    await form.getByRole('textbox', { name: 'Website URL' }).fill('https://fixflags.com/security')
    const resultResponse = page.waitForResponse(response => new URL(response.url()).pathname === api)
    await page.getByRole('button', { name: button, exact: true }).click()
    const response = await resultResponse
    expect(response.status(), path).toBe(200)
    const payload = await response.json()
    expect(payload, path).toMatchObject(result)
    if (api.endsWith('placeholder-detector')) expect(payload.matches).not.toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Literal "undefined" in text' })]))
    if (api.endsWith('broken-links')) {
      expect(payload.error).toBeNull()
      expect(payload.checked).toBeGreaterThan(0)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391)
  }
})

test('marketing pages keep key content in the viewport and record local rendering metrics', async ({ page }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Production-mode local measurement only')
  await page.addInitScript(() => {
    const values = { lcpMs: 0, cls: 0 }
    Object.defineProperty(window, '__marketingMetrics', { value: values })
    const lcp = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) values.lcpMs = Math.round(entry.startTime)
    })
    const cls = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const { value, hadRecentInput } = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
        if (!hadRecentInput) values.cls += value
      }
    })
    lcp.observe({ type: 'largest-contentful-paint', buffered: true })
    cls.observe({ type: 'layout-shift', buffered: true })
  })
  for (const [view, width, height] of [['mobile', 390, 844], ['desktop', 1280, 900]] as const) {
    await page.setViewportSize({ width, height })
    for (const path of ['/', '/solutions/paid-traffic', '/pricing']) {
      await page.goto(path)
      await page.evaluate(() => document.fonts.ready)
      await expect(page.getByRole('heading', { level: 1 })).toBeInViewport()
      await expect(page.getByRole('textbox', { name: 'Website URL' }).first()).toBeInViewport()
      const label = path === '/' ? 'homepage' : path.split('/').at(-1)
      await page.screenshot({ path: test.info().outputPath(`${label}-${view}.png`), animations: 'disabled' })
      const metrics = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
        const observations = (window as Window & { __marketingMetrics?: { lcpMs: number; cls: number } }).__marketingMetrics
        return { ...observations, responseMs: Math.round(nav.responseStart), domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd) }
      })
      await test.info().attach(`${label}-${view}-performance`, { body: JSON.stringify(metrics), contentType: 'application/json' })
    }
  }
})


test('service, SaaS and booking pages start real previews of the submitted public page', async ({ browser, baseURL }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1' || !baseURL || !process.env.E2E_AUDIT_URL, 'Controlled worker fixture only')
  test.setTimeout(180_000)
  if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname)) throw new Error('The visitor simulation requires loopback')
  for (const [index, [segment, target]] of [['services', 'service'], ['saas', 'saas'], ['bookings', 'booking']].entries()) {
    // The isolated runtime represents separate visitors with documentation-range addresses.
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': `192.0.2.${10 + index}` },
    })
    try {
      const page = await context.newPage()
      await page.goto(`/solutions/${segment}`)
      await page.getByLabel('Website URL').fill(`${process.env.E2E_AUDIT_URL}/${target}`)
      const started = page.waitForResponse(response => new URL(response.url()).pathname === '/api/checks' &&
        response.request().method() === 'POST' && response.status() !== CHECK_VISITOR_HANDOFF.preparedStatus)
      await page.getByRole('button', { name: CARE_HOME.hero.cta, exact: true }).click()
      expect((await started).status(), segment).toBe(201)
      await expect(page.getByText(PREVIEW.pageResponse.success(200))).toBeVisible({ timeout: 55_000 })
      await expect(page.getByText(PREVIEW.checks['description-presence'].action)).toBeVisible({ timeout: 55_000 })
    } finally { await context.close() }
  }
})
