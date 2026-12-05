import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { hashPassword } from 'better-auth/crypto'
import { randomUUID } from 'node:crypto'
import { createAnonymousClaim } from '../lib/security/anonymous-claim'
import { AUTH } from '../lib/marketing/copy/auth'

const db = new PrismaClient()
const password = 'LocalClaimQaPassword123!'

test.beforeAll(() => {
  const app = new URL(process.env.E2E_BASE_URL ?? '')
  const database = new URL(process.env.DATABASE_URL ?? '')
  if (app.hostname !== '127.0.0.1' || database.hostname !== '127.0.0.1' || !database.pathname.includes('test'))
    throw new Error('This browser QA requires a loopback app and disposable local test database')
})
test.afterAll(async () => { await db.$disconnect() })

async function seedAudit(page: Page, baseURL: string, hostname: string) {
  const audit = await db.audit.create({ data: {
    url: `https://${hostname}/`, status: 'COMPLETED', skipUsageCount: true, aiReviewAt: new Date(),
  } })
  await page.context().addCookies([{ name: 'ff_anon_report_ids', value: createAnonymousClaim(audit.id),
    url: baseURL, httpOnly: true, sameSite: 'Lax' }])
  expect((await page.context().cookies(baseURL)).some(cookie => cookie.name === 'ff_anon_report_ids')).toBe(true)
  return audit.id
}

async function signUp(page: Page, email: string) {
  await page.goto('/sign-up')
  await page.getByLabel(AUTH.signUp.emailLabel).fill(email)
  await page.getByLabel(AUTH.signUp.passwordLabel, { exact: true }).fill(password)
  await page.getByRole('button', { name: AUTH.signUp.cta, exact: true }).click()
}

async function seedAccount(email: string, withSite = false) {
  const user = await db.user.create({ data: { email, name: 'Local claim QA', emailVerified: true } })
  await db.account.create({ data: { userId: user.id, accountId: user.id, providerId: 'credential', password: await hashPassword(password) } })
  if (withSite) await db.project.create({ data: { userId: user.id, name: 'Existing Site', url: 'https://existing.example/', canonicalHost: 'existing.example' } })
  return user.id
}

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in')
  await page.getByLabel(AUTH.signIn.emailLabel).fill(email)
  await page.getByLabel(AUTH.signIn.passwordLabel, { exact: true }).fill(password)
  await page.getByRole('button', { name: AUTH.signIn.cta, exact: true }).click()
}

async function siteCount(email: string) {
  const user = await db.user.findUniqueOrThrow({ where: { email } })
  return db.project.count({ where: { userId: user.id, deletedAt: null } })
}

async function saveScreenshot(page: Page) {
  await page.screenshot({ path: test.info().outputPath('result.png'), fullPage: true })
}

test('user B signs up with user A check and chooses Not now', async ({ page, baseURL }) => {
  const email = `claim-b-skip-${randomUUID()}@example.invalid`
  const auditId = await seedAudit(page, baseURL!, 'shared-skip.example.com')
  const claimPosts: string[] = []
  page.on('request', request => { if (request.url().endsWith('/api/me/claim') && request.method() === 'POST') claimPosts.push(request.url()) })
  await signUp(page, email)
  await expect(page.getByText(AUTH.postLogin.claimPrompt('shared-skip.example.com'))).toBeVisible()
  expect(claimPosts).toHaveLength(0)
  await page.getByRole('button', { name: AUTH.postLogin.claimNotNow }).click()
  await expect(page).toHaveURL(/\/dashboard/)
  expect(await siteCount(email)).toBe(0)
  expect((await db.audit.findUniqueOrThrow({ where: { id: auditId } })).userId).toBeNull()
  expect((await page.context().cookies(baseURL!)).some(cookie => cookie.name === 'ff_anon_report_ids')).toBe(true)
  expect(claimPosts).toHaveLength(0)
  await saveScreenshot(page)
})

test('user B signs up with user A check and chooses Add', async ({ page, baseURL }) => {
  const email = `claim-b-add-${randomUUID()}@example.invalid`
  const auditId = await seedAudit(page, baseURL!, 'shared-add.example.com')
  const claimPosts: string[] = []
  page.on('request', request => { if (request.url().endsWith('/api/me/claim') && request.method() === 'POST') claimPosts.push(request.url()) })
  await signUp(page, email)
  await expect(page.getByText(AUTH.postLogin.claimPrompt('shared-add.example.com'))).toBeVisible()
  expect(claimPosts).toHaveLength(0)
  await page.getByRole('button', { name: AUTH.postLogin.claimAdd, exact: true }).click()
  await expect.poll(() => siteCount(email)).toBe(1)
  const user = await db.user.findUniqueOrThrow({ where: { email } })
  expect((await db.audit.findUniqueOrThrow({ where: { id: auditId } })).userId).toBe(user.id)
  expect(claimPosts).toHaveLength(1)
  await saveScreenshot(page)
})

test('the same user saves their own signed-out check after Add', async ({ page, baseURL }) => {
  const email = `claim-own-${randomUUID()}@example.invalid`
  const userId = await seedAccount(email)
  const auditId = await seedAudit(page, baseURL!, 'own-check.example.com')
  await signIn(page, email)
  await expect(page.getByText(AUTH.postLogin.claimPrompt('own-check.example.com'))).toBeVisible()
  await page.getByRole('button', { name: AUTH.postLogin.claimAdd, exact: true }).click()
  await expect.poll(() => siteCount(email)).toBe(1)
  expect((await db.audit.findUniqueOrThrow({ where: { id: auditId } })).userId).toBe(userId)
  await saveScreenshot(page)
})

test('no cookie means no prompt and zero sites', async ({ page }) => {
  const email = `claim-none-${randomUUID()}@example.invalid`
  await signUp(page, email)
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.getByRole('button', { name: AUTH.postLogin.claimAdd, exact: true })).toHaveCount(0)
  expect(await siteCount(email)).toBe(0)
  await saveScreenshot(page)
})

test('an account at its cap does not attach a signed-out check', async ({ page, baseURL }) => {
  const email = `claim-cap-${randomUUID()}@example.invalid`
  await seedAccount(email, true)
  const auditId = await seedAudit(page, baseURL!, 'at-cap.example.com')
  await signIn(page, email)
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.getByRole('button', { name: AUTH.postLogin.claimAdd, exact: true })).toHaveCount(0)
  expect(await siteCount(email)).toBe(1)
  expect((await db.audit.findUniqueOrThrow({ where: { id: auditId } })).userId).toBeNull()
  await saveScreenshot(page)
})

test('sign-in to an existing empty account prompts and saves after Add', async ({ page, baseURL }) => {
  const email = `claim-signin-${randomUUID()}@example.invalid`
  const userId = await seedAccount(email)
  const auditId = await seedAudit(page, baseURL!, 'signin-empty.example.com')
  await signIn(page, email)
  await expect(page.getByText(AUTH.postLogin.claimPrompt('signin-empty.example.com'))).toBeVisible()
  expect(await siteCount(email)).toBe(0)
  await page.getByRole('button', { name: AUTH.postLogin.claimAdd, exact: true }).click()
  await expect.poll(() => siteCount(email)).toBe(1)
  expect((await db.audit.findUniqueOrThrow({ where: { id: auditId } })).userId).toBe(userId)
  await saveScreenshot(page)
})
