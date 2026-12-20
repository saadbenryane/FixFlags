import { OPEN_BETA_ACCESS, PLANNED_PAID_PRICING } from '@/lib/billing/beta-policy'
import { PRICING_TIERS, websitesLabel } from './pricing-page'
import { PRO_FEATURES, PRO_MONITORING } from './pro-monitoring'
import { PUBLIC_OFFER } from './public-offer'

const pro = PRICING_TIERS[1]
const tier = (id: (typeof PRICING_TIERS)[number]['id']) => PRICING_TIERS.find(entry => entry.id === id)!
function paidPlan(id: 'pro' | 'team', plan: 'BUILDER' | 'TEAM', persona: string) {
  const source = tier(id)
  return {
    name: source.name, plan, price: source.price, period: source.period, persona,
    audits: `${websitesLabel(source.websites)} included`, products: websitesLabel(source.websites),
    features: source.features.slice(0, 3).map(feature => feature.label),
    cta: source.cta.label, href: source.cta.href, highlight: false, priceLabel: source.available ? 'Monthly subscription' : 'Planned price',
  }
}

export const PLANS = [
  {
    name: 'Free', plan: 'FREE' as const, price: '$0', period: '',
    persona: 'Check one website on demand',
    audits: 'No monthly check quota during beta', products: '1 website',
    features: ['1 website', 'Manual website checks', 'Fix instructions and rechecks', 'No monthly check quota during beta'],
    cta: 'Start free', href: '/sign-up', highlight: true, priceLabel: 'During open beta',
  },
  paidPlan('pro', 'BUILDER', 'Catch problems after you publish'),
  // Internal plan TEAM (formerly Studio) displays as Team.
  paidPlan('team', 'TEAM', 'A few websites that change often'),
] as const

export const PRICING = {
  // The homepage owns the promise; pricing leads with the offer.
  plansTitle: 'Plans', label: 'Open beta', headline: 'Check for free. Catch what changes.',
  paidOptionsTitle: 'Managing more than one website?',
  plannedPricingTitle: 'Compare all planned options and add-ons',
  plannedPricingBody: 'Join the waitlist for one important website or for the client sites you manage. Paid access opens separately.',
  headlineLead: 'Check for free.', headlineAccent: 'Catch what changes.',
  subhead: 'Check one website for free. Pro adds automatic checks after deployments and emails you when something breaks.',
  signupNote: 'No credit card. No automatic charge.',
  trustBadge: 'Manual checks on one website',
  assurances: ['No credit card.', 'No automatic charge.', 'We’ll tell you before the beta offer changes.'] as const,
  sharedTitle: 'Included in every check',
  sharedFeatures: ['Website checks', 'Problems explained clearly', 'Copy-and-paste fix instructions', 'Checks to confirm fixes', 'Your check history'] as const,
  sharedNote: 'See what needs attention, how to fix it, and whether the fix worked.',
  compareTitle: 'Compare plans', compareLabel: 'Available now and coming soon',
  compareBody: pro.available ? 'Choose manual checks or weekly monitoring for one website.' : 'Start free on one website. Paid monitoring is coming soon.',
  compareNote: 'Check one website manually for free. Monitoring and uptime alerts require a paid plan.',
  coverageLink: 'See what gets checked', connectionsLink: 'See optional connections', faqTitle: 'Pricing questions', faqLines: ['Pricing questions.', 'Straight answers.'] as const,
  upgradeSteps: 'Join the waitlist. No subscription or charge.', upgradeStepsLoggedIn: 'Join the waitlist. No subscription or charge.', checkoutRedirecting: 'Opening waitlist…',
  allPlansInclude: 'Free includes manual checks and fixes.',
  pickerEyebrow: 'Open beta', pickerTitle: 'Start free on one website',
  pickerSubtitle: pro.available ? 'Check on demand or let Pro check after you publish.' : 'Start with one website. Get early access to checks after you publish.',
  pickerBody: pro.available ? 'Pro checks your website weekly and checks uptime every 10 minutes.' : 'Start free. Choose Pro for automatic checks or Team for more websites.',
  pickerBodyWithReport: 'Create a free account and your first check starts right away.',
  pickerCreditNote: 'One website. Manual checks and fixes. No monthly check quota during open beta.',
  pickerReportNote: 'Choosing Free returns you to your Site.', pickerFootnote: 'Need more detail?', pickerCompareLink: 'See pricing.',
  // Keys named Studio follow internal plan TEAM, which displays as Team.
  pickerCurrentPlan: 'Current plan', pickerFreeCta: 'Start free', pickerProCta: pro.cta.label, pickerStudioCta: 'Join Team waitlist', pickerRecommended: 'Available now', pickerBusy: 'Working…',
} as const

function waitlistPlan(id: 'pro' | 'team' | 'agency') {
  const source = tier(id)
  return {
    label: source.name,
    detail: source.summary,
    priceLine: id === 'pro' ? PRO_MONITORING.priceLine : `${source.name} · ${source.price} USD/month planned`,
    available: source.available,
    href: source.cta.href,
    features: id === 'pro' ? PRO_FEATURES : [websitesLabel(source.websites)],
    submit: source.cta.label,
  }
}

export const WAITLIST_PAGE = {
  invitation: {
    eyebrow: 'Private invitation',
    title: (plan: string) => `Your ${plan} invitation`,
    description: 'Accept with the verified account that received the invitation. This won’t charge you or turn on monitoring.',
    invalid: 'This invitation link is incomplete or for a different plan. Open the original link or request a new one.',
    signIn: 'Sign in to review invitation',
    accept: 'Accept invitation',
    submitting: 'Accepting invitation…',
    loading: 'Checking your account…',
    retry: 'Try again',
    failed: 'We couldn’t confirm this invitation. Check your account and try again.',
    success: 'Invitation accepted. You can review plan availability in billing.',
    billing: 'Go to billing',
    back: 'See plans',
  },
  eyebrow: 'Early access',
  headline: 'Choose your plan.',
  proHeadline: 'Catch problems after you publish.',
  confirmation: 'You’re on the list.',
  subhead: 'We’ll email you when you can subscribe. No card or commitment.',
  emailLabel: 'Email address',
  contactNote: 'Use the email you’ll sign in with.',
  planLabel: 'Plan',
  /** One entry per waitlist address: /waitlist/pro, /waitlist/team, /waitlist/agency. */
  plans: {
    pro: waitlistPlan('pro'),
    team: waitlistPlan('team'),
    agency: waitlistPlan('agency'),
  },
  emailPlaceholder: 'you@example.com',
  tryFree: 'Check your website for free',
  success: 'We’ll send your invitation by email when this plan opens.',
  linkAccount: 'Already have an account? Review early access',
  startNow: 'Start with a free check',
  nowBody: 'Try your signup page now. See where broken links lead and how to fix them.',
  chooseLater: 'No charge today. You decide whether to subscribe.',
} as const

export const BILLING_ACTION_COPY = {
  checkout: {
    redirecting: 'Redirecting to checkout…',
    unavailableTitle: 'Checkout is not configured yet.',
    unavailableBody: 'Manage billing from your dashboard or try again later.',
    failed: 'Could not start checkout. Try again.',
    missingDestination: 'Checkout did not return a destination.',
    existingTitle: 'You already have a subscription',
    existingBody: 'Opening the billing portal to change plans.',
  },
  beta: {
    submitPro: 'Join waitlist',
    submitStudio: 'Join waitlist',
    submitting: 'Opening waitlist…',
    failed: 'Could not open the waitlist. Try again.',
    success: 'You’re on the list. We’ll email you when you can subscribe.',
    description:
      'Manual checks and fixes are free on one website. Monitoring requires a paid plan.',
    gatedProCta: 'Join waitlist',
    gatedStudioCta: 'Join waitlist',
    gatedHint: 'Join the waitlist for monitoring or more websites. Joining does not add a website or charge you.',
  },
  waitlist: {
    submitPro: tier('pro').cta.label,
    // Internal plan TEAM (formerly Studio) displays as Team.
    submitStudio: tier('team').cta.label,
    submitting: 'Joining waitlist…',
    failed: 'Could not join the waitlist. Try again.',
    success: 'You’re on the list. We’ll email you when you can subscribe.',
    description: `${PUBLIC_OFFER.paid} Joining does not start a subscription or charge you.`,
  },
  tierOffers: {
    name: 'Launch discount tiers',
    tier1Label: 'First 500: 25% off',
    tier2Label: 'Next 500: 15% off',
    duration: '12 months from launch',
  },
} as const

export const BILLING_PAGE_COPY = {
  title: 'Billing',
  description: 'Manage your plan and subscription',
  betaOffer: 'Manual checks and fixes during open beta. No monthly check quota on one website.',
  proTitle: `Pro · ${PLANNED_PAID_PRICING.BUILDER.price} USD/month`,
  proBody: `${PRO_MONITORING.summary} ${PRO_MONITORING.deploys}. ${PRO_MONITORING.weekly}. ${PRO_MONITORING.uptime}.`,
  lastInvoice: (amount: string) => `Last paid invoice ${amount}`,
  standardPrice: (price: string) => `Standard price ${price}`,
  launchDiscount: (percent: number, invoices: number) => {
    const price = PLANNED_PAID_PRICING.BUILDER
    const amount = (price.amountMinor * (100 - percent) / 10000).toFixed(2)
    return `Your ${percent}% launch discount brings Pro to $${amount} for ${invoices === 1 ? 'your first month' : `each of your first ${invoices} months`}. Then ${price.price} per month. Applicable tax is added at checkout.`
  },
  offerChanged: 'Your offer changed. Refresh Billing to review the current price before continuing.',
  discountPending: 'Your launch discount is reserved. Checkout will open once we can apply it.',
  proTerms: 'Renews monthly until canceled. Applicable tax is shown before payment.',
  proCapacity: 'Pro covers one website. Contact support about monitoring multiple websites.',
  releaseChecks: 'Deploy and integration checks',
  releaseUsage: (used: number, limit: number, remaining: number, date: string) =>
    `${used} of ${limit} used. ${remaining} remaining. Next reset on ${date} (UTC).`,
  pendingPeriod: 'Waiting for confirmation of your billing period.',
  releaseLimit: 'Automatic release checks are paused until the reset. You can still verify a fix manually. Scheduled checks continue if enabled.',
  proActive: 'Weekly checks and 10-minute uptime available',
  proSetup: 'Manage website monitoring',
  checkout: 'Continue to Stripe',
  checkoutBusy: 'Opening Stripe…',
  checkoutFailed: 'Checkout is unavailable. Refresh Billing and try again.',
  betaCadence: 'Paid plan required',
  cadenceLabel: 'Monitoring',
websitesLabel: 'Websites',
statusLabel: 'Billing status',
  pastDueTitle: OPEN_BETA_ACCESS ? 'Payment past due' : 'Payment past due: features paused',
  pastDueBody:
    OPEN_BETA_ACCESS ? 'Your subscription payment is past due. You can update your card in the billing portal. Monitoring stops without paid access. You can still check your website manually.' : "Update your card to restore paid monitoring. We'll retry automatically. Monitoring resumes when payment succeeds.",
  planName: (name: string) => `${name} plan`,
  pastDuePlanName: (name: string) => `${name} (${OPEN_BETA_ACCESS ? 'payment past due' : 'payment past due: features paused'})`,
  paidFeaturesPaused: OPEN_BETA_ACCESS ? ' (open beta access available)' : ' (paid features paused)',
  upgradeCta: PRO_MONITORING.pricingAction,
  linkBody: 'We found a Pro early access request for your verified email. Link it to keep your original signup date. Your plan won’t change.',
  link: 'Link early access',
  linking: 'Linking early access…',
  linked: 'Early access linked.',
  linkError: 'We couldn’t confirm the link. Refresh Billing to check your status.',
  alreadyJoined: 'Early access requested. We’ll email you when Pro opens. Your current plan stays the same.',
  changePlanCta: 'Change plan',
  activating: 'Activating subscription…',
  activatingHint: 'This usually takes a few seconds after checkout.',
  periodEnds: (date: string) => `Current period ends ${date}`,
  cancellationTitle: 'Subscription canceled',
  ending: (date: string) => `Your plan will not renew. Monitoring access ends ${date}.`,
  paymentIssueTitle: 'Payment issue',
  canceledBody: OPEN_BETA_ACCESS ? 'Your subscription has been canceled. Monitoring stops without paid access. You can still check your website manually.' : 'Your subscription has been canceled. Features may be downgraded.',
  unpaidBody: 'Your subscription is unpaid. Check your payment method.',
  plansTitle: 'Plans',
  plansDescription: 'Check one website manually during open beta. Join the waitlist for monitoring or more websites.',
  currentPlanBadge: 'Current',
  historyTitle: 'Billing history',
  historyDescription: 'Subscription invoices and receipts for this account.',
  historyEmpty: 'No subscription invoices yet.',
  historyInvoicesHint:
    'Subscription invoices and PDF receipts live in the Stripe customer portal.',
  historyViewInvoices: 'Open invoices',
  historyHelpCta: 'How invoices work',
  state: {
    free: 'Free',
    waitlisted: 'Early access requested',
    checkout_available: 'Checkout available',
    pending_activation: 'Pending activation',
    active: 'Active',
    past_due: 'Past due',
    canceled: 'Canceled',
  },
} as const
