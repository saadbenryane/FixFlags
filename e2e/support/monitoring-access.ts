import { expect, type Frame, type Page } from '@playwright/test'
import type { PrismaClient } from '@prisma/client'
import { getStripe } from '../../lib/stripe'
import { BILLING_PAGE_COPY } from '../../lib/marketing/copy/plans'
import { PLANNED_PAID_PRICING } from '../../lib/billing/beta-policy'

function requireLocalJourney(baseURL: string) {
  const database = new URL(process.env.DATABASE_URL!)
  if (process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1' || new URL(baseURL).hostname !== '127.0.0.1' ||
      !['localhost', '127.0.0.1'].includes(database.hostname) || !/^\/fixflags_category_journey_[a-f0-9]{32}$/.test(database.pathname))
    throw new Error('Disposable local customer journey required')
}

function requireSandbox(baseURL: string) {
  if (!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_') || !process.env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_') ||
      process.env.STRIPE_ENROLLMENT !== 'invite' || process.env.NEXT_PUBLIC_APP_URL !== new URL(baseURL).origin) {
    throw new Error('Stripe test key, local listener and invite-only loopback configuration required')
  }
}

export async function retireSandboxCustomer({ db, email, baseURL }: {
  db: PrismaClient; email: string; baseURL: string
}) {
  if (process.env.FIXFLAGS_LOCAL_STRIPE_BUYER !== '1') return
  requireLocalJourney(baseURL)
  requireSandbox(baseURL)
  if (!/^reliability-[a-f0-9]{16}@fixflags\.local$/.test(email)) throw new Error('Expected a disposable buyer')
  const owner = await db.user.findUnique({ where: { email }, select: { id: true, stripeCustomerId: true } })
  if (!owner?.stripeCustomerId) return
  const stripe = getStripe()
  const customer = await stripe.customers.retrieve(owner.stripeCustomerId)
  if (customer.deleted) return
  if (customer.livemode || customer.email !== email || customer.metadata.userId !== owner.id)
    throw new Error('Refusing to remove an unrelated Stripe customer')
  await stripe.customers.del(customer.id)
}

/** The local journey always starts free. Only an explicit sandbox run may
 * open Stripe. A local entitlement fixture cannot count as payment evidence. */
export async function establishMonitoringAccess({ db, userId, page, baseURL }: {
  db: PrismaClient; userId: string; page: Page; baseURL: string
}) {
  requireLocalJourney(baseURL)
  if (process.env.FIXFLAGS_LOCAL_STRIPE_BUYER !== '1') {
    await db.user.update({ where: { id: userId }, data: { plan: 'BUILDER', subscriptionStatus: 'ACTIVE', accountPricedSubscription: true } })
    return { source: 'local entitlement fixture', providerPayment: false }
  }

  requireSandbox(baseURL)
  await db.paidPlanWaitlistEntry.create({ data: { userId, plan: 'BUILDER', accessGrantedAt: new Date() } })
  await page.goto('/billing')
  await page.getByRole('button', { name: BILLING_PAGE_COPY.checkout, exact: true }).click()
  await page.waitForURL(url => url.origin === 'https://checkout.stripe.com' && /^\/[cg]\/pay\/cs_test_/.test(url.pathname))
  // Checkout hosts its secure fields in a Stripe-owned frame. The SDK may
  // add tracking or wallet frames, so find the form by its visible control.
  let form: Frame | undefined
  await expect.poll(async () => {
    for (const candidate of page.frames()) {
      if (candidate.url().startsWith('https://js.stripe.com/') && await candidate.locator('select[name=country]').isVisible()) {
        form = candidate
        return true
      }
    }
    return false
  }, { timeout: 30_000 }).toBe(true)
  if (!form) throw new Error('Hosted test checkout form missing')
  if (!await form.locator('input[name=number]').isVisible()) await form.getByText('Card', { exact: true }).first().click()
  await form.locator('select[name=country]').selectOption('US')
  for (const [name, value] of Object.entries({ name: 'FixFlags QA', addressLine1: '123 Main St', locality: 'San Francisco',
    postalCode: '94105', number: '4242424242424242', expiry: '1234', cvc: '123' })) {
    await form.locator(`input[name=${name}]`).fill(value)
  }
  await form.locator('select[name=administrativeArea]').selectOption('CA')
  const optIn = form.locator('input[name=linkOptIn]')
  if (await optIn.isVisible()) await optIn.uncheck()
  await form.getByRole('button', { name: 'Subscribe', exact: true }).click()
  await page.waitForURL(url => url.origin === new URL(baseURL).origin, { timeout: 90_000 })
  await expect.poll(async () => db.user.findUniqueOrThrow({ where: { id: userId },
    select: { plan: true, subscriptionStatus: true, accountPricedSubscription: true } }), { timeout: 60_000 })
    .toEqual({ plan: 'BUILDER', subscriptionStatus: 'ACTIVE', accountPricedSubscription: true })
  const payments = () => db.billingLedgerEntry.findMany({ where: { userId, kind: 'INVOICE_PAYMENT', status: 'SUCCEEDED' },
    select: { amountMinor: true, currency: true } })
  await expect.poll(payments, { timeout: 60_000 }).toHaveLength(1)
  const [receipt] = await payments()
  expect(receipt.amountMinor).toBeGreaterThanOrEqual(PLANNED_PAID_PRICING.BUILDER.amountMinor)
  expect(receipt.currency?.toLowerCase()).toBe('usd')
  return { source: 'Stripe sandbox and local signed webhook', providerPayment: true, ...receipt }
}
