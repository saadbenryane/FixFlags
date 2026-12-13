import { PLANNED_ADD_ON_PRICING as ADD_ON, PLANNED_PAID_PRICING as PAID } from '@/lib/billing/beta-policy'
import type { FaqEntry } from './faq'
import { PRODUCT_STORY } from './product-story'

/**
 * Pricing page: planned per-account pricing (owner decision 2026-11-11).
 * Open beta is free on one website. Paid plans are planned and not on sale.
 * Prices and included websites come from PLANNED_PAID_PRICING in
 * lib/billing/beta-policy.ts. The public offer, Terms, Help and in-app plans
 * derive their pricing words from PRICING_TIERS and PRICING_ADD_ONS here.
 */

/** "1 website", "5 websites". */
export function websitesLabel(count: number): string {
  return `${count} ${count === 1 ? 'website' : 'websites'}`
}

export type PlanFeature = { label: string; planned?: boolean }

export type PricingTier = {
  id: 'free' | 'pro' | 'team' | 'agency'
  name: string
  price: string
  period: string
  /** Websites included in the plan. */
  websites: number
  priceLabel: string
  status: string
  available: boolean
  summary: string
  features: readonly PlanFeature[]
  cta: { label: string; href: string }
}

export const PRICING_TIERS = [
  {
    id: 'free', name: 'Free', price: '$0', period: '', websites: 1, priceLabel: 'During open beta', status: 'Available now', available: true,
    summary: 'Check one website on demand, save the evidence and verify your fixes.',
    features: [{ label: websitesLabel(1) }, { label: 'Manual website checks' }, { label: 'Saved results' }, { label: 'Fix instructions and rechecks' }],
    cta: { label: PRODUCT_STORY.action, href: '#pricing-website-check' },
  },
  {
    id: 'pro', name: 'Pro', ...PAID.BUILDER, priceLabel: 'Planned pricing', status: 'Coming soon', available: false,
    summary: 'Get scheduled checks and downtime alerts for one website.',
    features: [{ label: websitesLabel(PAID.BUILDER.websites) }, { label: 'Scheduled website checks' }, { label: 'Uptime checks every 10 minutes' }, { label: 'Problem and recovery emails' }],
    cta: { label: 'Join Pro waitlist', href: '/waitlist/pro' },
  },
  {
    id: 'team', name: 'Team', ...PAID.TEAM, priceLabel: 'Planned pricing', status: 'Coming soon', available: false,
    summary: 'For teams that publish often across a few websites.',
    features: [{ label: websitesLabel(PAID.TEAM.websites) }, { label: 'Daily checks' }, { label: 'A check after every deploy' }, { label: 'Uptime monitoring' }, { label: 'Fix instructions and rechecks' }],
    cta: { label: 'Join Team waitlist', href: '/waitlist/team' },
  },
  {
    id: 'agency', name: 'Agency', ...PAID.AGENCY, priceLabel: 'Planned pricing', status: 'Coming soon', available: false,
    summary: 'Catch problems on client sites before your clients do.',
    features: [{ label: websitesLabel(PAID.AGENCY.websites) }, { label: 'Daily checks' }, { label: 'A check after every deploy' }, { label: 'Uptime monitoring' }, { label: 'Client reports', planned: true }],
    cta: { label: 'Join Agency waitlist', href: '/waitlist/agency' },
  },
] as const satisfies readonly PricingTier[]

export const PRICING_ADD_ONS = {
  title: 'Add-ons on every plan',
  note: 'Add-ons start when paid plans open.',
  items: [
    { id: 'sites', name: 'Extra websites', ...ADD_ON.extraWebsite },
    { id: 'checks', name: 'Extra checks and rechecks', ...ADD_ON.extraChecks },
  ],
} as const

type PlanCell = { kind: 'yes' } | { kind: 'no' } | { kind: 'planned' } | { kind: 'text'; value: string }
const yes = { kind: 'yes' } as const
const no = { kind: 'no' } as const
const planned = { kind: 'planned' } as const
const text = (value: string) => ({ kind: 'text', value }) as const

export const PRICING_PLAN_TABLE = {
  id: 'compare-plans',
  lines: ['Compare plans.', 'Priced per account.'] as const,
  caption: 'FixFlags plan comparison',
  note: 'Free covers manual checks and fixes. Scheduled checks, deploy checks and uptime alerts require a paid plan.',
  notIncluded: 'Not included',
  monitoringLink: { label: 'See how monitoring works', href: '/docs/site-care' },
  rows: [
    { feature: 'Websites', cells: [text('1'), text(String(PAID.BUILDER.websites)), text(String(PAID.TEAM.websites)), text(String(PAID.AGENCY.websites))] },
    { feature: 'Scheduled checks', cells: [no, text('Daily'), text('Daily'), text('Daily')] },
    { feature: 'Check after every deploy', cells: [no, yes, yes, yes] },
    { feature: 'Uptime monitoring', cells: [no, yes, yes, yes] },
    { feature: 'Fix instructions and rechecks', cells: [yes, yes, yes, yes] },
    { feature: 'Client reports', cells: [no, no, no, planned] },
  ],
} as const satisfies { rows: readonly { feature: string; cells: readonly PlanCell[] }[] } & Record<string, unknown>

export const PRICING_STORY = {
  title: `${PRODUCT_STORY.loop.join('. ')}.`,
  body: 'A first check shows what we can confirm about one public page. Save the website for detailed findings and independent rechecks. Paid plans add scheduled monitoring.',
  areasLabel: 'Areas FixFlags can look after',
  link: { label: 'See what gets checked', href: '/coverage' },
  compareLink: { label: 'How FixFlags compares', href: '/compare' },
} as const

export const PRICING_PAGE_FAQ: readonly FaqEntry[] = [
  { question: 'What do I get during open beta?', answer: 'Check one website on demand during beta, with no monthly check quota. Scheduled checks, uptime monitoring and checks after a deploy require a paid plan.', learnMore: { href: '/help/account-and-billing/free-and-pro', label: 'The beta offer' } },
  { question: 'Can I buy monitoring now?', answer: 'New subscriptions are on a waitlist. We’ll confirm the price, schedule and limits before you decide. Joining the list does not start monitoring or charge you.', learnMore: { href: '/waitlist/pro', label: 'Join the monitoring waitlist' } },
  { question: 'Is pricing per website?', answer: 'No. Paid plans are priced per account. The first monitoring offer is for one website. Existing subscribers keep their billing terms.', learnMore: { href: '/docs/getting-started', label: 'Getting started' } },
  { question: 'What counts as a check, and what is a recheck?', answer: 'A check tests the pages and actions in its scope. A recheck tests again after you publish a fix so you can see whether it worked.', learnMore: { href: '/coverage', label: 'What FixFlags checks' } },
  { question: 'Does uptime count as a check?', answer: 'No. Paid plans include uptime checks every 10 minutes. Turn on monitoring in Site settings to start it.', learnMore: { href: '/coverage#uptime', label: 'Uptime coverage' } },
  { question: 'Can FixFlags check my site after every deploy?', answer: 'Yes. Add one request to your deploy pipeline, from GitHub Actions, Vercel, Netlify or a shell script, and FixFlags checks your live Site after each production deploy, including its open Flags. Automatic deploy checks require a paid plan.', learnMore: { href: '/docs/site-care#check-after-every-deploy', label: 'Check after every deploy' } },
  { question: 'What counts as one website?', answer: 'Pages on the same domain count as one website. For example, yourwebsite.com and yourwebsite.com/pricing belong together. A separate subdomain, such as app.yourwebsite.com, counts as another website. Adding www does not make a separate website.', learnMore: { href: '/docs/getting-started', label: 'Getting started' } },
  { question: 'Can I stop monitoring or cancel?', answer: 'Pause checks any time in Site settings. Joining a waitlist starts no subscription. Existing subscribers can manage or cancel through Billing.', learnMore: { href: '/help/account-and-billing/manage-an-existing-subscription', label: 'Manage billing' } },
  { question: 'What happens when beta ends?', answer: 'We plan to keep manual checks free. Monitoring requires a paid plan. We’ll tell you before the beta offer changes. Paid plans require you to opt in. There is no automatic charge.', learnMore: { href: '/help/account-and-billing/free-and-pro', label: 'Free and future paid plans' } },
] as const
