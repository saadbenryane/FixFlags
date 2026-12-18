import { readMcpResponse } from '../fixflags-cli/src/mcp-response'
import { generateApiKey } from '../lib/security/api-keys'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { PrismaClient } from '@prisma/client'
import { hashPassword } from 'better-auth/crypto'
import { PUBLIC_LINK_VERIFICATION_RULE, publicLinkContext } from '../lib/audit/checks/destination-evidence'
import { RELEASE_COPY as releases } from '../lib/marketing/copy/release-checks'
import { SITE_AGENT_COPY } from '../lib/marketing/copy/site-agent'
import { SITE_SETTINGS_COPY } from '../lib/marketing/copy/site-settings'
import { SITE_DASHBOARD_COPY } from '../lib/marketing/copy/site-dashboard'
import { flagAgentReview } from '../lib/marketing/copy/ai-connection'
import { CARE_HOME } from '../lib/marketing/copy/care-homepage'

async function recordChecks(db: PrismaClient, userId: string, projectId: string, flagId: string) {
  const url = 'https://atelier.example/'
  const binding = await db.releaseBinding.create({ data: { userId, projectId, origin: new URL(url).origin,
    repository: 'atelier/website', repositoryId: '123', installationId: '1234', lastPushAt: new Date(), lastPushSha: 'b'.repeat(40) } })
  const context = publicLinkContext(url, url + 'quote')
  const ids: string[] = []
  let parentId: string | undefined
  for (const passed of [true, false]) {
    const at = new Date(Date.now() - (passed ? 86400 : 3600) * 1000)
    const audit = await db.audit.create({ data: { userId, projectId, url, status: 'COMPLETED', includeAi: false, createdAt: at,
      completedAt: at, reportCompleteness: 'FULL', parentId, executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE',
        targetUrl: url, environment: 'production', checks: { 'broken-internal-links': 1 }, outcomes: [], verificationTarget: null } } })
    const auditId = audit.id
    parentId = auditId
    if (!passed) await db.flag.create({ data: { id: flagId, auditId, source: 'DETERMINISTIC', checkId: 'broken-internal-links',
      fingerprint: 'repair-missing-quote', rubric: 'REACH', severity: 'IMPORTANT', pageUrl: url, affectedPaths: [url],
      problem: 'The “Get a quote” link opens a missing page', evidence: url + 'quote (not_found 404)',
      whyItMatters: 'Visitors cannot reach the quote form from this link.', fix: 'Restore /quote or redirect it to the intended page.',
      confidence: 1, position: 0, verificationRule: PUBLIC_LINK_VERIFICATION_RULE,
      evidenceTargets: [{ kind: 'page', source: 'measured', device: 'desktop', label: 'Public link response', context }] } })
    const taskData = { auditId, targetKey: 'module:seo', scopeKey: 'page:' + url + ':public-links:first',
      source: 'DETERMINISTIC', status: 'COMPLETED' as const }
    const task = await db.auditExecutionTask.create({ data: taskData })
    await db.auditVerificationReceipt.create({ data: { ...taskData, taskId: task.id, pageUrl: url, checkVersion: 1,
      detail: { kind: 'site-module-check', version: 1, module: 'seo', pageUrl: url, applicable: true, passed, complete: true,
        assertions: [{ key: 'public-destination', name: 'Public link response', expected: 'Opens',
          observed: 'GET HTTP ' + (passed ? 200 : 404), passed, complete: true, context }],
        execution: { auditId, taskId: task.id, collectedAt: at.toISOString(), source: 'http', checkVersion: 1 } } } })
    const deploymentId = passed ? '1' : '2'
    const run = await db.runRequest.create({ data: { projectId, requestedByUserId: userId, source: 'DEPLOYMENT', auditId,
      context: { releaseBinding: binding.id, deployment: 'github:' + deploymentId },
      idempotencyKey: randomUUID(), status: 'COMPLETED', completedAt: at } })
    const release = await db.releaseCheck.create({ data: { deploymentId, reportedAt: new Date(at.getTime() - 60000),
      revision: (passed ? 'a' : 'b').repeat(40), bindingId: binding.id, runId: run.id, status: 'admitted' } })
    ids.push(release.id)
  }
  return { before: ids[0], after: ids[1] }
}

async function review(page: Page, name: string) {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 850 })
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBe(0)
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    expect(axe.violations.map(v => [v.id, v.nodes.map(node => [node.target, node.failureSummary])]), name).toEqual([])
    await page.screenshot({ path: test.info().outputPath(name + '-' + width + '.png'), fullPage: name !== 'home',
      style: 'nextjs-portal { display: none !important }', animations: 'disabled' })
  }
}

test('an owner follows the alert, copies a fix and reviews the production releases', async ({ page, baseURL, context }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_INCIDENT_REVIEW !== '1', 'Isolated incident database and local GitHub configuration required')
  test.setTimeout(150_000)
  const database = new URL(process.env.DATABASE_URL!)
  const local = ['localhost', '127.0.0.1']
  if (!baseURL || !local.includes(new URL(baseURL).hostname) || !local.includes(database.hostname) ||
      !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(database.pathname)) throw new Error('Use a disposable local environment')
  const origin = new URL(baseURL).origin
  const db = new PrismaClient()
  const userId = randomUUID(), projectId = randomUUID(), flagId = randomUUID()
  const email = userId + '@example.invalid', password = randomUUID() + 'Q!'
  const exact = (name: string) => page.getByText(name, { exact: true }).first()
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await db.user.create({ data: { id: userId, email, name: 'Jo Rivera', emailVerified: true,
      plan: 'BUILDER', subscriptionStatus: 'ACTIVE', accountPricedSubscription: true } })
    await db.account.create({ data: { userId, accountId: userId, providerId: 'credential', password: await hashPassword(password) } })
    await db.project.create({ data: { id: projectId, userId, name: 'Atelier', url: 'https://atelier.example/',
      canonicalHost: 'atelier.example', watchInterval: 'WEEKLY', watchNextRunAt: new Date(Date.now() + 86400000), notificationLevel: 'OFF' } })
    const pair = await recordChecks(db, userId, projectId, flagId)
    await page.goto('/')
    const consent = exact('Turn off analytics')
    await expect(consent).toBeVisible()
    await consent.click()
    await review(page, 'home')
    await page.locator('button[data-event="release"]').press('Enter')
    await expect(exact(CARE_HOME.hero.example.release.title)).toBeVisible()
    await exact(CARE_HOME.hero.example.release.next).press('Enter')
    await exact(CARE_HOME.hero.example.failed.next).press('Enter')
    await expect(exact(CARE_HOME.hero.example.fix.title)).toBeVisible()
    await exact(CARE_HOME.hero.example.fix.next).press('Enter')
    await expect(exact(CARE_HOME.hero.example.verified.title)).toBeVisible()

    const login = await page.request.post('/api/auth/sign-in/email', { headers: { origin }, data: { email, password } })
    expect(login.ok()).toBeTruthy()
    await page.goto(`/sites/${projectId}/flags/${flagId}?source=watch-email`)
    await expect(exact('Last passed')).toBeVisible()
    await expect(exact('Deployment reported')).toBeVisible()
    await expect(exact('Failure observed')).toBeVisible()
    await expect(exact('Review the deployment in Timeline')).toHaveAttribute('href', /view=timeline/)
    await review(page, 'flag')
    const chat = page.getByRole('button', { name: SITE_AGENT_COPY.openChat })
    const bar = await page.getByRole('navigation', { name: 'Mobile Site' }).boundingBox()
    const launcher = await chat.boundingBox()
    expect(launcher!.x).toBeGreaterThanOrEqual(bar!.x + bar!.width)
    expect(launcher!.y).toBeGreaterThanOrEqual(bar!.y)
    expect(launcher!.y + launcher!.height).toBeLessThanOrEqual(bar!.y + bar!.height)
    await chat.press('Enter')
    await expect(page.locator('#site-chat-window')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(chat).toBeFocused()
    await exact('Preview').press('Enter')
    await expect(page.getByText(/Problem to fix on https:\/\/atelier.example/).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(exact('Preview')).toBeFocused()
    await page.getByRole('button', { name: 'Copy fix', exact: true }).press('Enter')
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('/quote')

    const confirmation = page.getByRole('button', { name: 'Dismiss confirmation', exact: true })
    await expect(confirmation).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').filter({ has: confirmation })).toHaveCSS('opacity', '1')
    const feedback = await new AxeBuilder({ page }).include('[data-sonner-toast]').withRules(['color-contrast']).analyze()
    expect(feedback.violations.map(v => v.nodes.map(node => node.failureSummary))).toEqual([])
    await confirmation.click()
    await expect(confirmation).toHaveCount(0)
    const request = flagAgentReview(projectId, flagId)
    await page.locator('summary').filter({ hasText: SITE_DASHBOARD_COPY.agentReview }).press('Enter')
    await expect(page.getByLabel(request.label)).toBeVisible()
    await expect(page.getByLabel(request.label)).toHaveValue(request.body)
    await page.getByRole('button', { name: request.copy }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(request.body)
    await review(page, 'agent')
    // Exercise the copied arguments through the local MCP server with a short-lived, read-only key.
    const { rawKey, ...key } = generateApiKey()
    const issued = await db.apiKey.create({ data: { ...key, userId, name: 'Local review', scopes: ['flags:read'],
      expiresAt: new Date(Date.now() + 60_000) } })
    try {
      const args = JSON.parse(request.body.match(/fixflags\.get_flag with (\{[^}]+\})/)![1])
      const response = await fetch(new URL('/api/mcp', origin), {
        method: 'POST', headers: { Authorization: 'Bearer ' + rawKey, 'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fixflags.get_flag', arguments: args } }),
      })
      expect(response.status).toBe(200)
      const reply = await readMcpResponse(response, 1)
      expect(reply).toMatchObject({ result: { structuredContent: { repairBrief: { siteId: projectId, referenceFlagId: flagId } } } })
    } finally {
      await db.apiKey.delete({ where: { id: issued.id } })
    }
    await page.goto(`/sites/${projectId}/settings#watch`)
    const focus = page.getByLabel(SITE_SETTINGS_COPY.journey.label)
    await expect(page.locator('#watch')).toBeVisible()
    await expect(focus).toBeVisible()
    await review(page, 'monitoring')
    const schedule = page.locator('#watch')
    const pause = schedule.getByRole('button', { name: SITE_SETTINGS_COPY.pause, exact: true })
    await pause.click()
    await schedule.getByRole('button', { name: SITE_SETTINGS_COPY.resume, exact: true }).click()
    await expect(pause).toBeVisible()
    await focus.selectOption('PRICING')
    await expect(focus).toHaveValue('PRICING')
    await page.reload()
    await expect(focus).toHaveValue('PRICING')

    await page.goto(`/sites/${projectId}?view=integrations`)
    await expect(exact(releases.history)).toBeVisible()
    await review(page, 'integrations')
    await exact(releases.disconnect).press('Enter')
    await expect(exact(releases.cancel)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(exact(releases.disconnect)).toBeFocused()
    await exact(releases.history).press('Enter')
    await expect(page).toHaveURL(/view=timeline/)
    const folder = page.getByLabel(releases.directory)
    await expect(folder).toBeVisible()
    await review(page, 'timeline')
    await folder.fill('../')
    await folder.press('Enter')
    await expect(exact(releases.invalidFolder)).toBeVisible()
    const stale = await page.request.post('/api/integrations/release/compare?site=' + projectId,
      { headers: { origin }, data: { before: pair.before, after: 'obsolete', directory: '' } })
    expect(await stale.json()).toEqual({ status: 'stale' })

    // The browser exercises display and clearing of a simulated private comparison.
    // The route integration suite tests the real database and a controlled GitHub boundary.
    await page.route('**/api/integrations/release/compare?*', route => route.fulfill({ json: {
      status: 'compared', ...pair, base: 'a'.repeat(40), head: 'b'.repeat(40), files: ['apps/web/landing page.tsx'], markersMatched: false,
    } }))
    await folder.fill('apps/web')
    await folder.press('Enter')
    const match = exact('apps/web/landing page.tsx')
    await expect(match).toHaveAttribute('href', /landing%20page.tsx$/)
    await expect(exact(releases.unverifiedMatches)).toBeVisible()
    await exact(releases.refresh).press('Enter')
    await expect(folder).toHaveValue('')
    await expect(match).toHaveCount(0)
    // A report at the exact time of the failure cannot establish an intervening release.
    const readFlag = async () => {
      const result = await page.request.get(`/api/sites/${projectId}/flags/${flagId}`)
      expect(result.status()).toBe(200)
      return result.json()
    }
    const detail = await readFlag()
    expect(Date.parse(detail.missingPage.detectedAt) - Date.parse(detail.releaseReportedAt)).toBe(60_000)
    await db.releaseCheck.update({ where: { id: pair.after }, data: { reportedAt: new Date(detail.missingPage.detectedAt) } })
    const simultaneous = await readFlag()
    expect(simultaneous.fromRelease).toBe(true)
    expect(simultaneous.releaseReportedAt).toBeUndefined()

    await page.goto(`/sites/${projectId}?view=integrations`)
    await exact(releases.disconnect).press('Enter')
    await exact(releases.confirm).press('Enter')
    await expect(exact(releases.removed)).toBeVisible()
    expect(await db.releaseBinding.count({ where: { projectId } })).toBe(0)
    expect(await db.audit.count({ where: { projectId } })).toBe(2)
    const disconnected = await readFlag()
    expect(disconnected.missingPage).toEqual(detail.missingPage)
    expect(disconnected.fromRelease).toBeUndefined()
    expect(disconnected.releaseReportedAt).toBeUndefined()
    await review(page, 'setup')

    await db.audit.updateMany({ where: { projectId, userId }, data: { parentId: null } })
    const first = await readFlag()
    expect(first.missingPage.detectedAt).toBe(detail.missingPage.detectedAt)
    expect(first.missingPage.lastPassedAt).toBeUndefined()
    await page.goto(`/sites/${projectId}/flags/${flagId}`)
    await expect(exact('Failure observed')).toBeVisible()
    await expect(exact('Last passed')).toHaveCount(0)
    await review(page, 'first-observation')
  } finally {
    await db.audit.deleteMany({ where: { userId } })
    await db.user.deleteMany({ where: { id: userId } })
    await db.$disconnect()
  }
})
