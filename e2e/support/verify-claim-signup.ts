import { expect, type Page } from '@playwright/test'
import type { PrismaClient } from '@prisma/client'
import { AUTH } from '../../lib/marketing/copy/auth'
import { NOTIFICATION_EMAIL_COPY } from '../../lib/marketing/copy/notification-emails'

type Message = { id: string; to: string | string[]; subject: string; text: string }

export async function verifyClaimSignup(input: {
  page: Page; db: PrismaClient; email: string; password: string; origin: string
  surface?: 'page'; hostname: string
  messages: () => Promise<Message[]>; stillAnonymous: () => Promise<void>
}) {
  const { page, db, email, password, origin } = input
  const authentication = input.surface === 'page' ? page : page.getByRole('dialog').filter({ has: page.getByLabel('Email') })
  await expect(authentication.getByLabel('Email')).toBeVisible()
  await authentication.getByLabel('Email').fill(email)
  await authentication.getByLabel('Password', { exact: true }).fill(password)
  await authentication.getByRole('button', { name: AUTH.signUp.cta, exact: true }).click()
  await expect(page.getByRole('status', { name: AUTH.emailVerification.title })).toBeVisible()
  const user = await db.user.findUniqueOrThrow({ where: { email }, select: { id: true, emailVerified: true } })
  expect(user.emailVerified).toBe(false)
  expect(await db.session.count({ where: { userId: user.id } })).toBe(0)
  await input.stillAnonymous()
  const verificationMessages = async () => (await input.messages()).filter(message =>
    message.subject === NOTIFICATION_EMAIL_COPY.verification.subject &&
    (Array.isArray(message.to) ? message.to.includes(email) : message.to === email))
  await expect.poll(async () => (await verificationMessages()).length).toBe(1)
  const [first] = await verificationMessages()
  const accepted = await db.emailDelivery.findUniqueOrThrow({ where: { providerId: first.id } })
  expect(accepted).toMatchObject({ channel: 'verification', userId: user.id, sourceId: user.id, deliveredAt: null })
  // A token issued in the same second can produce the same link and provider idempotency key.
  const firstAcceptanceSecond = Math.floor(accepted.acceptedAt.getTime() / 1000)
  await expect.poll(() => Math.floor(Date.now() / 1000)).toBeGreaterThan(firstAcceptanceSecond)
  await page.getByRole('button', { name: AUTH.emailVerification.resend, exact: true }).click()
  await expect(page.getByText(AUTH.emailVerification.resent, { exact: true })).toBeVisible()
  await expect.poll(async () => (await verificationMessages()).length).toBe(2)
  const [, resent] = await verificationMessages()
  expect(resent.id).not.toBe(first.id)
  expect(await db.emailDelivery.findUniqueOrThrow({ where: { providerId: resent.id } }))
    .toMatchObject({ channel: 'verification', userId: user.id, sourceId: user.id, deliveredAt: null })
  const link = resent.text.match(/https?:\/\/\S+/)?.[0]
  if (!link) throw new Error('Controlled verification email had no link')
  const verificationUrl = new URL(link)
  expect(verificationUrl.origin).toBe(origin)
  expect(verificationUrl.pathname).toBe('/api/auth/verify-email')
  expect(verificationUrl.searchParams.has('token')).toBe(true)
  const handoff = page.waitForURL(url => url.pathname === '/post-login')
  await page.goto(verificationUrl.href)
  await handoff
  await expect(page.getByText(AUTH.postLogin.claimPrompt(input.hostname), { exact: true })).toBeVisible()
  await page.getByRole('button', { name: AUTH.postLogin.claimAdd, exact: true }).click()
  return user.id
}
