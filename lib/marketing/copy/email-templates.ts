import { BRAND, SITE_URL } from './brand'
import { NOTIFICATIONS_COPY } from './notifications'
import { brandLight } from '@/lib/design/brand-spec'
import { emailLayout as layout, emailButtonStyle as ctaStyle, escapeEmailHtml } from '@/lib/email/layout'

const p = brandLight

export const NURTURE_EMAILS = {
  welcome: {
    subject: `Welcome to ${BRAND.name}`,
    html: (name: string) =>
      layout(`
  <p>Hi${name ? ` ${escapeEmailHtml(name)}` : ''},</p>
  <p>Start with the page your customers rely on. Your free account includes manual checks and rechecks on one website.</p>
  <p>Open a Flag to see the evidence. Copy the fix instructions for your developer or AI builder. After publishing, verify the change in FixFlags.</p>
  <p><a href="${SITE_URL}/dashboard" style="${ctaStyle}">Open my websites</a></p>
  <p style="font-size: 13px; color: ${p.mutedForeground};">Your free checks run when you request them. Automatic checks require a paid plan and separate setup.</p>
`),
  },
  firstAuditNudge: {
    subject: `Your first Site check is waiting`,
    html: (name: string, unsubscribeUrl?: string) =>
      layout(`
  <p>Hi${name ? ` ${escapeEmailHtml(name)}` : ''},</p>
  <p>You signed up for ${BRAND.name} yesterday. Add a website to run a free check.</p>
  <p>Paste your website address. We’ll show you any problems we find, with details and steps to help you fix them.</p>
  <p><a href="${SITE_URL}" style="${ctaStyle}">Paste a URL</a></p>
`, { preferencesUrl: unsubscribeUrl, preferencesLabel: NOTIFICATIONS_COPY.unsubscribe.action }),
  },
  monitoring: {
    subject: `Check that your fixes worked`,
    html: (name: string, unsubscribeUrl?: string) =>
      layout(`
  <p>Hi${name ? ` ${escapeEmailHtml(name)}` : ''},</p>
  <p>Made changes since your last website check? Open a Flag and select Recheck.</p>
  <p>We’ll show whether the fix worked, still needs attention, or needs another check.</p>
  <p><a href="${SITE_URL}/dashboard" style="${ctaStyle}">Open your Sites</a></p>
`, { preferencesUrl: unsubscribeUrl, preferencesLabel: NOTIFICATIONS_COPY.unsubscribe.action }),
  },
  launchChecklist: {
    subject: `5 things to confirm before you share the link`,
    html: (name: string, unsubscribeUrl?: string) =>
      layout(`
  <p>Hi${name ? ` ${escapeEmailHtml(name)}` : ''},</p>
  <p>Before your next launch post, run through this:</p>
  <ul>
    <li>The main button is easy to find on a phone</li>
    <li>The shared-link title and image match the page you intend to share</li>
    <li>The main content loads quickly on a phone</li>
    <li>Any proof you show is accurate and supports its claim</li>
    <li>The opening copy explains what the page is for</li>
  </ul>
  <p>${BRAND.name} checks your website and keeps evidence with each Flag. Confirm important results before you share the link.</p>
  <p><a href="${SITE_URL}" style="${ctaStyle}">Review before you publish</a></p>
`, { preferencesUrl: unsubscribeUrl, preferencesLabel: NOTIFICATIONS_COPY.unsubscribe.action }),
  },
} as const

export const BILLING_EMAILS = {
  paymentFailed: {
    subject: `Action needed: update your ${BRAND.name} payment method`,
    html: (name: string) =>
      layout(`
  <p>Hi${name ? ` ${escapeEmailHtml(name)}` : ''},</p>
  <p>We could not process your latest subscription payment. Paid features are paused until the payment succeeds.</p>
  <p>Update your card in Billing. Your saved Sites and evidence remain available.</p>
  <p><a href="${SITE_URL}/billing" style="${ctaStyle}">Update payment method</a></p>
  <p style="font-size: 13px; color: ${p.mutedForeground};">Need a walkthrough? <a href="${SITE_URL}/help/account-and-billing/manage-an-existing-subscription" style="color: ${p.link};">Billing help</a> or reply to this email.</p>
`),
  },
} as const

export const WAITLIST_EMAILS = {
  joined: (planLabel: string) => ({
    subject: `You're on the ${planLabel} waitlist`,
    html: () =>
      layout(`
  <p>You're on the ${escapeEmailHtml(planLabel)} waitlist.</p>
  <p>We’ll email you when your plan opens. You’ll see your price before subscribing. There’s no charge today.</p>
  <p>While you wait, check a page for free, copy instructions for any Flag and recheck after you publish.</p>
  <p><a href="${SITE_URL}/new" style="${ctaStyle}">Check my website free</a></p>
`),
  }),
  invited: (planLabel: string) => ({
    subject: `${planLabel} checkout is open for you`,
    html: (name: string) =>
      layout(`
  <p>Hi${name ? ` ${escapeEmailHtml(name)}` : ''},</p>
  <p><strong>${planLabel} checkout is open.</strong> Sign in with your invited account to review the offer.</p>
  <p>Review the price in Billing before subscribing. Any eligible launch discount ends twelve months after the plan launches. You choose when to turn on automatic checks.</p>
  <p><a href="${SITE_URL}/billing" style="${ctaStyle}">Review my plan</a></p>
`),
  }),
} as const

export const NEWSLETTER_EMAIL = {
  subject: 'You\u2019re on the FixFlags list',
  html: () =>
    layout(`
  <p>Thanks for subscribing.</p>
  <p>We send product updates and practical shipping tips. No spam.</p>
  <p><a href="${SITE_URL}/changelog" style="${ctaStyle}">See what's new recently</a></p>
`),
} as const

export const DEMO_EMAILS = {
  confirm: {
    subject: 'We received your FixFlags demo request',
    html: (name: string, planLabel: string) =>
      layout(`
  <p>Hi${name ? ` ${escapeEmailHtml(name)}` : ''},</p>
  <p>Thanks for requesting a ${planLabel} demo. We will email you to set a time. We are not charging yet.</p>
  <p>We’ll discuss the websites you want to monitor and the next steps.</p>
  <p><a href="${SITE_URL}/pricing" style="${ctaStyle}">Back to pricing</a></p>
`),
  },
  notify: {
    subject: (planLabel: string) => `[${BRAND.name}] Demo request: ${planLabel}`,
    html: (input: {
      name: string
      email: string
      website: string
      planLabel: string
      siteCount?: number | null
      note?: string | null
    }) =>
      layout(`
  <p>New demo request for <strong>${input.planLabel}</strong>.</p>
  <p>Name: ${escapeEmailHtml(input.name)}<br />Email: ${escapeEmailHtml(input.email)}<br />Website: ${escapeEmailHtml(input.website)}${
        input.siteCount != null ? `<br />Websites: ${input.siteCount}` : ''
      }</p>
  ${input.note ? `<p>Note: ${escapeEmailHtml(input.note)}</p>` : ''}
`),
  },
} as const

export const KEEP_REPORT_EMAIL = {
  subject: 'Your FixFlags Site',
  html: (reportUrl: string) =>
    layout(`
  <p>Here is the Site board you asked us to email.</p>
  <p><a href="${escapeEmailHtml(reportUrl)}" style="${ctaStyle}">Open your Site</a></p>
`),
} as const

export type NurtureEmailType = keyof typeof NURTURE_EMAILS
