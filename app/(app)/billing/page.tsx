import { deployUsage } from '@/lib/billing/deploy-allowance'
import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { Button } from '@/components/ui/button'
import { PLAN_DEFINITIONS } from '@/lib/billing/plans'
import { ManageSubscriptionButton } from '@/components/billing/ManageSubscriptionButton'
import { ProCheckoutButton } from '@/components/billing/ProCheckoutButton'
import { LinkEarlyAccess } from '@/components/billing/LinkEarlyAccess'
import { hasPlanAccessGranted, pendingProAccess } from '@/lib/billing/waitlist'
import { Heading, Muted, SectionTitle } from '@/components/ui/typography'
import { Callout } from '@/components/ui/callout'
import { Card } from '@/components/ui/card'
import { Container } from '@/components/ui/container'
import { PageHeader } from '@/components/layout/PageHeader'
import { BILLING_PAGE_COPY, HELP_CENTER, MONITORING_COPY } from '@/lib/marketing/copy-barrel'
import { billingAccountState } from '@/lib/billing/account-state'
import { formatMoneyMinor } from '@/lib/billing/ledger'
import { tierCheckoutDiscounts, TIER_PERCENT } from '@/lib/billing/discount-tiers'
import { isPaidOpenServer } from '@/lib/billing/paid-open'
import { helpHrefForSlug, helpHrefForSurface } from '@/lib/help/contextual'
import { TextLink } from '@/components/ui/text-link'
import { hasOpenBetaAccess } from '@/lib/billing/beta-policy'
import { loadSiteCapacity } from '@/lib/billing/product-capacity'

export default async function BillingPage() {
  const session = await auth.api.getSession({ headers: await headers() }).catch(() => null)
  if (!session?.user) {
    redirect('/sign-in?next=%2Fbilling')
  }
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      plan: true,
      role: true,
      accountPricedSubscription: true,
      usagePeriodStart: true, usagePeriodEnd: true,
      stripeSubscriptionId: true,
      stripeCustomerId: true,
      stripeCurrentPeriodEnd: true,
      subscriptionStatus: true,
    },
  })

  if (!user) notFound()

  const planDef = PLAN_DEFINITIONS[user.plan]
  const [{ used: siteCount, limit: siteLimit }, waitlist, pending] = await Promise.all([
    loadSiteCapacity(user.id),
    prisma.paidPlanWaitlistEntry.findFirst({
      where: { userId: user.id, plan: 'BUILDER', convertedAt: null },
      select: { id: true },
    }),
    user.plan === 'FREE' ? pendingProAccess(user.id) : null,
  ])
  const eligible = !pending && isPaidOpenServer() && await hasPlanAccessGranted(user.id, 'BUILDER')
  const accountState = billingAccountState({
    plan: user.plan,
    subscriptionStatus: user.subscriptionStatus,
    paidCheckoutOpen: eligible && siteCount <= 1,
    waitlisted: Boolean(waitlist),
  })
  // A lapsed subscription (payment failure, cancellation) only updates subscriptionStatus via
  // the Stripe webhook - plan can lag behind until a separate subscription.updated event
  // resyncs it. Billing must show the true current state, not the stale plan field.
  const isPaid = accountState === 'active'
  const pro = isPaid && user.plan === 'BUILDER' && user.accountPricedSubscription
  const allowance = pro && user.usagePeriodStart && user.usagePeriodStart <= new Date() && user.usagePeriodEnd && user.usagePeriodEnd > new Date()
    ? await deployUsage(prisma, user.id, user.usagePeriodStart) : null
  const subscription = isPaid && user.stripeSubscriptionId
    ? { userId: user.id, subscriptionId: user.stripeSubscriptionId }
    : null
  const [snapshot, invoice, discount] = await Promise.all([
    subscription && prisma.billingSubscriptionSnapshot.findFirst({
      where: subscription,
      select: { cancelAt: true, cancelAtPeriodEnd: true },
    }),
    subscription && prisma.billingLedgerEntry.findFirst({
      where: { ...subscription, kind: 'INVOICE_PAYMENT', status: 'SUCCEEDED' },
      orderBy: { occurredAt: 'desc' },
      select: { amountMinor: true, currency: true },
    }),
    eligible && !isPaid && accountState !== 'past_due'
      ? tierCheckoutDiscounts('BUILDER', user.id) : null,
  ])
  const hasStripeCustomer = Boolean(user.stripeCustomerId)
  const copy = BILLING_PAGE_COPY
  const betaAccess = hasOpenBetaAccess(user)

  const displayPlanName =
    user.subscriptionStatus === 'PAST_DUE' && user.plan !== 'FREE'
      ? copy.pastDuePlanName(planDef.name)
      : copy.planName(planDef.name)

  return (
    <Container variant="narrow" className="space-y-8 py-8">
      <PageHeader title={copy.title} description={copy.description} />

      {user.subscriptionStatus === 'PAST_DUE' && (
        <Callout variant="warning" title={copy.pastDueTitle}>
          <p>{copy.pastDueBody}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {hasStripeCustomer && <ManageSubscriptionButton />}
            <Button asChild variant="outline" size="sm">
              <Link href={helpHrefForSurface('billing_past_due')}>{HELP_CENTER.viewHelpCta}</Link>
            </Button>
          </div>
        </Callout>
      )}

      <Card variant="subtle" className="space-y-4 p-6">
        <div className="space-y-1">
          <Heading as="h2" className="text-base">
            {displayPlanName}
          </Heading>
          <Muted>
            {isPaid ? (
              <>
                {invoice && copy.lastInvoice(formatMoneyMinor(invoice.amountMinor, invoice.currency))}
                {invoice && user.accountPricedSubscription && ' · '}
                {user.accountPricedSubscription && copy.standardPrice(`${planDef.price}${planDef.period}`)}
                {!invoice && !user.accountPricedSubscription && copy.historyInvoicesHint}
              </>
            ) : (
              <>
                {betaAccess ? copy.betaOffer : `${PLAN_DEFINITIONS.FREE.price || '$0'} · ${PLAN_DEFINITIONS.FREE.auditLimitLabel}`}
                {user.plan !== 'FREE' ? copy.paidFeaturesPaused : ''}
              </>
            )}
          </Muted>
        </div>

        {(user.subscriptionStatus === 'CANCELED' || user.subscriptionStatus === 'UNPAID') && (
          <Callout variant={user.subscriptionStatus === 'CANCELED' ? 'neutral' : 'danger'}
            title={user.subscriptionStatus === 'CANCELED' ? copy.cancellationTitle : copy.paymentIssueTitle}>
            {user.subscriptionStatus === 'CANCELED' ? copy.canceledBody : copy.unpaidBody}
          </Callout>
        )}
        <dl className="grid gap-3 pt-5 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">{copy.websitesLabel}</dt><dd className="mt-1 font-medium">{siteCount}{siteLimit !== null ? ` of ${siteLimit}` : ''}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{copy.cadenceLabel}</dt><dd className="mt-1 font-medium">{isPaid ? user.accountPricedSubscription && user.plan === 'BUILDER' ? copy.proActive : MONITORING_COPY.heading('daily') : copy.betaCadence}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{copy.statusLabel}</dt><dd className="mt-1 font-medium">{copy.state[accountState]}</dd></div>
        </dl>
        {pro && <div className="rounded-card bg-muted p-4 text-sm">
          <strong>{copy.releaseChecks}</strong>
          <p>{allowance && user.usagePeriodEnd ? copy.releaseUsage(allowance.used, allowance.limit, allowance.remaining,
            user.usagePeriodEnd.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })) : copy.pendingPeriod}</p>
          {allowance?.remaining === 0 ? <Muted>{copy.releaseLimit}</Muted> : null}
        </div>}
        {user.stripeCurrentPeriodEnd && isPaid && (
          <p className="text-xs text-muted-foreground">
            {snapshot?.cancelAtPeriodEnd || snapshot?.cancelAt
              ? copy.ending((snapshot.cancelAt ?? user.stripeCurrentPeriodEnd).toLocaleDateString())
              : copy.periodEnds(user.stripeCurrentPeriodEnd.toLocaleDateString())}
          </p>
        )}
        {isPaid && <div className="flex flex-wrap gap-3">
          <Button asChild><Link href="/dashboard">{copy.proSetup}</Link></Button>
          {hasStripeCustomer && <ManageSubscriptionButton />}
        </div>}
        {user.subscriptionStatus === 'UNPAID' && hasStripeCustomer && <ManageSubscriptionButton />}
      </Card>

      {!isPaid && accountState !== 'past_due' && <Card variant="subtle" className="space-y-4 p-6">
        <SectionTitle>{copy.proTitle}</SectionTitle>
        <Muted>{siteCount > 1 ? copy.proCapacity : copy.proBody}</Muted>
        {siteCount <= 1 && (pending ? <LinkEarlyAccess /> : eligible ? <>
          {discount && <p className="text-sm font-medium">
            {discount.promotion_code ? copy.launchDiscount(TIER_PERCENT[discount.tier], discount.invoices) : copy.discountPending}
          </p>}
          <p className="text-sm">{copy.proTerms}</p>
          {(!discount || discount.promotion_code) && <ProCheckoutButton reviewedOffer={discount?.promotion_code ? { tier: discount.tier, invoices: discount.invoices } : null} />}
        </> : waitlist ? <p role="status" className="text-sm font-medium">{copy.alreadyJoined}</p> : <Button asChild variant="outline"><Link href="/waitlist/pro">{copy.upgradeCta}</Link></Button>)}
      </Card>}

      <Card variant="subtle" className="space-y-4 p-6" id="billing-history">
        <div className="space-y-1">
          <SectionTitle>{copy.historyTitle}</SectionTitle>
          <Muted className="text-sm">{copy.historyDescription}</Muted>
        </div>

        {hasStripeCustomer ? (
          <div className="space-y-2 pt-4">
            <p className="text-xs text-muted-foreground">{copy.historyInvoicesHint}</p>
            <div className="flex flex-wrap items-center gap-3">
              <ManageSubscriptionButton label={copy.historyViewInvoices} />
              <TextLink href={helpHrefForSlug('manage-an-existing-subscription')}>
                {copy.historyHelpCta}
              </TextLink>
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            <TextLink href={helpHrefForSlug('manage-an-existing-subscription')}>
              {copy.historyHelpCta}
            </TextLink>
          </p>
        )}
      </Card>
    </Container>
  )
}
