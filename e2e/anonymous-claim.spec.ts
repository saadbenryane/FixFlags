import { test, expect } from '@playwright/test'
import { archivePreviews, previewDatabase, runArchiveCycle, waitForPreviewWrites } from './support/preview-archive'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { loadEnvConfig } from '@next/env'
import { AUTH } from '../lib/marketing/copy/auth'
import { PUBLIC_SITE_COPY } from '../lib/marketing/copy/public-site'
import { WAITLIST_PAGE } from '../lib/marketing/copy/plans'
import { PRO_MONITORING } from '../lib/marketing/copy/pro-monitoring'
import { MONITORING_COPY } from '../lib/marketing/copy/monitoring'
import { ANALYTICS_CONSENT_COPY } from '../lib/marketing/copy/legal'
import { SITE_RESULTS_GATE as PREVIEW } from '../lib/marketing/copy/site-results-gate'
import type { SiteResultsGateView } from '../lib/sites/results-gate-contract'
import type { SiteHomeView } from '../lib/sites/application/queries'
import { repairFileSchema } from '../lib/sites/repair-file-contract'
import { SITE_BOARD_COPY } from '../lib/marketing/copy/terminology'
import { AGENT_HANDOFF_COPY } from '../lib/marketing/copy/agent-handoff'
import { SITE_SETTINGS_COPY } from '../lib/marketing/copy/site-settings'
import { verifyClaimSignup } from './support/verify-claim-signup'

test.use({ actionTimeout: 15_000, navigationTimeout: 45_000 })

test('anonymous evidence survives ordinary signup and becomes private owner evidence after verification', async ({ page, browser, baseURL }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Explicit isolated local proof only')
  test.setTimeout(240_000)
  loadEnvConfig(process.cwd())
  if (!baseURL || !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)) throw new Error('Local app required')
  const db = previewDatabase()
  const runtime = JSON.parse(await readFile('.cache/customer-reliability-runtime.json', 'utf8'))
  const nonce = randomBytes(8).toString('hex')
  const email = `reliability-${nonce}@${runtime.reliabilityEmailDomain}`
  const password = `Ff1!${randomBytes(18).toString('base64url')}`
  try {
    const configured = await page.request.post(`${runtime.fixtureOrigin}/control`, {
      headers: { Authorization: `Bearer ${runtime.token}` }, data: { fixtureEnabled: true, broken: false, missingTitle: true },
    })
    expect(configured.ok()).toBe(true)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/campaign/ai-discovery?utm_source=fixture&utm_medium=cpc&utm_campaign=search-campaign')
    const consent = page.getByRole('button', { name: ANALYTICS_CONSENT_COPY.allow, exact: true })
    if (await consent.isVisible()) await consent.click()
    await page.getByRole('button', { name: 'Open menu' }).click()
    await page.getByRole('dialog').getByRole('link', { name: PUBLIC_SITE_COPY.analyze, exact: true }).click()
    await page.waitForURL(url => url.pathname === '/new' && !url.search)
    await page.getByLabel('Website URL').first().fill(`https://example.com${runtime.prefix}/search-excluded`)
    await page.getByRole('button', { name: PUBLIC_SITE_COPY.analyze, exact: true }).first().click()
    await page.waitForURL(/\/sites\//)
    const siteId = new URL(page.url()).pathname.split('/').filter(Boolean).at(-1)!
    // Native browser fetch retains the Secure creator cookie on trusted loopback.
    const home = () => page.evaluate(async id => {
      const response = await fetch(`/api/sites/${id}`, { cache: 'no-store' })
      return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() as SiteHomeView | SiteResultsGateView }
    }, siteId)
    await expect(page.getByText(PREVIEW.pageResponse.success(200))).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText(PREVIEW.checks['indexing-directive'].action)).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText(PREVIEW.checks['title-presence'].action)).toBeVisible({ timeout: 90_000 })
    await expect(page.getByRole('heading', { name: PREVIEW.ready.title('example.com'), exact: true })).toBeVisible({ timeout: 150_000 })
    const provisional = await db.provisionalSite.findUniqueOrThrow({ where: { id: siteId.slice(2) } })
    const originalAuditId = provisional.primaryAuditId!
    await waitForPreviewWrites(db, [originalAuditId])
    const preview = await home()
    expect(preview.cache).toBe('private, no-store')
    expect(preview.body).toMatchObject({ kind: 'results_gate', state: 'ready', observations: expect.arrayContaining([
      { check: 'page-response', result: 'passed', pageResponse: { kind: 'success', status: 200 } },
      { check: 'title-presence', result: 'attention' },
      { check: 'indexing-directive', result: 'attention' },
    ]) })
    for (const field of ['audit', 'flags', 'captures', 'site', 'execution', 'pageUrl']) expect(preview.body).not.toHaveProperty(field)
    expect(await page.locator('meta[name="robots"]').getAttribute('content')).toMatch(/noindex/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const original = await db.audit.findUniqueOrThrow({ where: { id: originalAuditId },
      select: { url: true, userId: true, projectId: true, utmSource: true, utmMedium: true, utmCampaign: true, flags: { select: { id: true, checkId: true } } } })
    expect(original).toMatchObject({ utmSource: 'fixture', utmMedium: 'cpc', utmCampaign: 'search-campaign' })
    expect(original.userId).toBeNull()
    expect(original.projectId).toBeNull()
    expect(original.flags.length).toBeGreaterThan(0)
    await archivePreviews(page.request, runtime, db, [originalAuditId])
    expect(await db.flag.count({ where: { auditId: originalAuditId } })).toBe(0)
    expect((await home()).body).toEqual(preview.body)
    const capturePath = `/api/screenshots/${originalAuditId}/desktop`
    const captureStatus = () => page.evaluate(async path => (await fetch(path, { cache: 'no-store' })).status, capturePath)
    expect(await captureStatus()).toBe(404)
    const stranger = await browser.newContext()
    try {
      expect((await stranger.request.get(new URL(`/api/sites/${siteId}`, baseURL).toString())).status()).toBe(404)
      expect((await stranger.request.get(new URL(capturePath, baseURL).toString())).status()).toBe(404)
    } finally { await stranger.close() }
    await page.getByRole('link', { name: PREVIEW.signUp }).click()
    await page.waitForURL(url => url.pathname === '/sign-up')
    const setArchiveOutage = async (refuseArchiveReads: boolean) => {
      const response = await page.request.post(`${runtime.fixtureOrigin}/control`, {
        headers: { Authorization: `Bearer ${runtime.token}` }, data: { refuseArchiveReads },
      })
      expect(response.ok()).toBe(true)
    }
    const outage = process.env.FIXFLAGS_LOCAL_ARCHIVE_OUTAGE === '1'
    if (outage) await setArchiveOutage(true)
    const claimResponse = () => page.waitForResponse(response => new URL(response.url()).pathname === '/api/me/claim' &&
      response.request().method() === 'POST', { timeout: 100_000 })
    const claim = claimResponse()
    const userId = await verifyClaimSignup({ page, db, email, password, origin: new URL(baseURL).origin, surface: 'page', hostname: 'example.com',
      stillAnonymous: async () => { expect((await home()).body).toMatchObject({ kind: 'results_gate' }) },
      messages: async () => {
        const response = await page.request.get(`${runtime.fixtureOrigin}/control`, { headers: { Authorization: `Bearer ${runtime.token}` } })
        expect(response.ok()).toBe(true)
        return (await response.json()).messages
      },
    })
    if (outage) {
      expect((await claim).status()).toBe(503)
      await expect(page.getByRole('alert').filter({ hasText: AUTH.me.claimUnavailable })).toBeVisible()
      expect(await db.audit.findUniqueOrThrow({ where: { id: originalAuditId } })).toMatchObject({ userId: null, projectId: null })
      expect(await db.previewArchive.count({ where: { auditId: originalAuditId } })).toBe(1)
      await setArchiveOutage(false)
      const retry = claimResponse()
      await page.getByRole('button', { name: AUTH.reportContext.retryCta, exact: true }).click()
      expect((await retry).status()).toBe(200)
    } else {
      expect((await claim).ok()).toBe(true)
    }
    await page.waitForURL(url => url.pathname === `/sites/${siteId}`)
    expect(await db.previewArchive.count({ where: { auditId: originalAuditId } })).toBe(0)
    expect(await db.auditExecutionTask.count({ where: { auditId: originalAuditId } })).toBeGreaterThan(0)
    expect(await runArchiveCycle(page.request, runtime)).toMatchObject({ removed: 1 })
    const claimed = (await home()).body as SiteHomeView
    expect(await db.user.findUniqueOrThrow({ where: { id: userId }, select: { emailVerified: true } })).toEqual({ emailVerified: true })
    expect(claimed.site.userId).toBe(userId)
    expect(claimed.site.url).toBe(original.url)
    const retained = await db.audit.findUniqueOrThrow({ where: { id: originalAuditId }, select: { userId: true, projectId: true, utmCampaign: true, includeAi: true, failureCode: true, aiReviewAt: true } })
    expect(retained).toMatchObject({ includeAi: false, failureCode: null, aiReviewAt: null })
    expect(await db.auditPipelineEvent.count({ where: { auditId: originalAuditId, event: { endsWith: '_provider_attempt' } } })).toBe(0)
    expect(await db.auditPipelineEvent.count({ where: { auditId: originalAuditId, event: 'deterministic_completed' } })).toBe(1)
    expect(retained.utmCampaign).toBe('search-campaign')
    expect(retained.userId).toBe(userId)
    expect(retained.projectId).toBe(claimed.site.projectId)
    expect(claimed.flags.some(flag => original.flags.some(source => source.id === (flag.sourceFlagId ?? flag.id)))).toBe(true)
    expect(claimed.monitoringHistory).toEqual(expect.arrayContaining([expect.objectContaining({ id: originalAuditId })]))
    expect(claimed.monitoringTrend).toEqual(expect.arrayContaining([expect.objectContaining({ id: originalAuditId })]))
    const capture = claimed.captures?.find(item => item.device === 'desktop' && item.auditId === originalAuditId)
    expect(capture).toBeTruthy()
    expect(await page.evaluate(async path => {
      const response = await fetch(path, { cache: 'no-store' })
      return response.ok ? (await response.arrayBuffer()).byteLength : 0
    }, capture!.url)).toBeGreaterThan(0)
    const repair = claimed.flags[0]
    const projectId = claimed.site.projectId!
    expect(await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { watchInterval: true, watchNextRunAt: true } }))
      .toEqual({ watchInterval: null, watchNextRunAt: null })
    expect(await db.uptimeMonitor.findUnique({ where: { projectId } })).toBeNull()
    expect(await db.runRequest.count({ where: { projectId, source: 'WATCH' } })).toBe(0)
    await page.goto(`/sites/${projectId}/settings`)
    const monitoring = page.locator('#watch')
    await expect(monitoring.getByRole('heading', { name: MONITORING_COPY.paidTitle })).toBeVisible()
    await expect(monitoring.getByText(PRO_MONITORING.priceLine, { exact: true })).toBeVisible()
    await monitoring.getByText(MONITORING_COPY.included, { exact: true }).click()
    for (const label of [PRO_MONITORING.deploys, PRO_MONITORING.weekly, PRO_MONITORING.uptime])
      await expect(monitoring.getByText(label, { exact: true })).toBeVisible()
    await expect(monitoring.getByRole('link', { name: PRO_MONITORING.details })).toHaveAttribute('href', '/pricing')
    await expect(monitoring.getByRole('link', { name: MONITORING_COPY.paidLink })).toHaveAttribute('href', MONITORING_COPY.paidHref)
    await expect(page.getByRole('button', { name: SITE_BOARD_COPY.watchSetup, exact: true })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: SITE_SETTINGS_COPY.checkAddress.label })).toHaveValue(original.url)
    const availability = await db.siteOutcome.findUniqueOrThrow({ where: { projectId_slug: { projectId, slug: 'page-loads' } } })
    const outcome = await page.request.get(`/sites/${projectId}/outcomes/${availability.id}`)
    expect(outcome.ok()).toBe(true)
    expect(new URL(outcome.url()).pathname).toBe(`/sites/${projectId}/outcomes/${availability.id}`)
    const copiedCount = () => db.improvementCycleEvent.count({ where: { cycle: { projectId }, type: 'HANDOFF_COPIED' } })
    const beforeCopy = await copiedCount()
    const beforeAttempts = await db.improvementAttempt.count({ where: { improvement: { projectId } } })
    await page.goto(`/sites/${claimed.site.siteId}/flags/${repair.id}`)
    await page.getByRole('button', { name: SITE_BOARD_COPY.viewPrompt, exact: true }).click()
    const downloaded = page.waitForEvent('download')
    await page.getByRole('button', { name: AGENT_HANDOFF_COPY.fileDownload, exact: true }).click()
    const file = await downloaded
    expect(file.suggestedFilename()).toBe('fixflags-repairs.json')
    const filePath = test.info().outputPath('complete-repair.json')
    await file.saveAs(filePath)
    const offline = repairFileSchema.parse(JSON.parse(await readFile(filePath, 'utf8')))
    expect(offline.tasks).toHaveLength(1)
    expect(offline.tasks[0].referenceFlagId).toBe(repair.id)
    expect(offline.tasks[0].flag.sourceAuditId).toBe(originalAuditId)
    expect(offline.tasks[0].flag.evidence?.trim().length).toBeGreaterThan(0)
    expect(await copiedCount()).toBe(beforeCopy)
    expect(await db.improvementAttempt.count({ where: { improvement: { projectId } } })).toBe(beforeAttempts)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL })
    await page.getByRole('button', { name: SITE_BOARD_COPY.copyPrompt, exact: true }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(repair.problem)
    await expect.poll(copiedCount).toBe(beforeCopy + 1)
    expect(await db.improvementAttempt.count({ where: { improvement: { projectId } } })).toBe(beforeAttempts)
    const returning = await browser.newContext({ viewport: { width: 390, height: 844 } })
    try {
      const login = await returning.newPage()
      await login.goto(`${baseURL}/sign-in?next=${encodeURIComponent(`/sites/${projectId}`)}`)
      await login.getByRole('textbox', { name: 'Email' }).fill(email)
      await login.getByLabel('Password', { exact: true }).fill(password)
      await login.getByRole('button', { name: 'Sign in', exact: true }).click()
      await login.waitForURL(url => url.pathname === `/sites/${projectId}`)
      const opened = await login.evaluate(async id => {
        const response = await fetch(`/api/sites/${id}`)
        return await response.json() as SiteHomeView
      }, projectId)
      expect(opened.site.url).toBe(original.url)
    } finally { await returning.close() }
    const invite = await db.waitlistInvite.create({ data: {
      code: randomBytes(18).toString('base64url'), inviteeEmail: email, plan: 'BUILDER', batch: 1,
    } })
    const invited = await browser.newContext({ viewport: { width: 320, height: 720 } })
    try {
      const mobile = await invited.newPage()
      const copy = WAITLIST_PAGE.invitation
      await mobile.goto(`${baseURL}/waitlist/pro?code=${invite.code}`)
      await mobile.getByRole('link', { name: copy.signIn }).click()
      await mobile.getByRole('textbox', { name: 'Email' }).fill(email)
      await mobile.getByLabel('Password', { exact: true }).fill(password)
      await mobile.getByRole('button', { name: 'Sign in', exact: true }).click()
      await expect(mobile.getByText(email, { exact: true }).first()).toBeVisible()
      const accept = mobile.getByRole('button', { name: copy.accept, exact: true })
      await expect(accept).toBeVisible()
      expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect((await db.waitlistInvite.findUniqueOrThrow({ where: { id: invite.id } })).status).toBe('PENDING')
      await accept.click()
      await expect(mobile.getByText(copy.success)).toBeVisible()
      await expect(mobile.getByRole('link', { name: copy.billing })).toHaveAttribute('href', '/billing')
      expect(await db.waitlistInvite.findUnique({ where: { id: invite.id } })).toMatchObject({ joinedUserId: userId, status: 'JOINED' })
      expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).plan).toBe('FREE')
      expect(await db.uptimeMonitor.findUnique({ where: { projectId } })).toBeNull()
    } finally { await invited.close() }
    await test.info().attach('ordinary-signup-claim', { contentType: 'application/json', body: Buffer.from(JSON.stringify({
      scope: 'Disposable local database, standalone web app, queue, worker and Chromium with controlled website, storage and email transports.',
      signupVerified: true, noSessionBeforeVerification: true, verificationEmailRetried: true, archiveOutageRecovered: outage,
      originalAuditId, originalSiteId: siteId, canonicalProjectId: claimed.site.projectId,
      sameAuditOwned: true, publicPreviewRendered: true, historyAndTrendRetained: true, originalCaptureReadableAfterClaim: true,
      claimLeavesMonitoringOff: true, submittedPageReadyToSelect: true,
      strangerSiteAndCaptureDenied: true,
      completeRepairDownloaded: true, nativeClipboardReadback: true, copyReceiptRecorded: true,
    })) })
  } finally { await db.$disconnect() }
})
