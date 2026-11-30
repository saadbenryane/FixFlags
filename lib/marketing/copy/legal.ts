import { PUBLIC_OFFER } from './public-offer'

/**
 * Public legal page copy. Customer-facing terms and privacy sections.
 */

export const LEGAL_PAGE_META = {
  termsUpdated: 'November 11, 2026',
  privacyUpdated: 'November 2026',
} as const

export const ANALYTICS_CONSENT_COPY = {
  title: 'Choose your analytics settings',
  compactTitle: 'Analytics is on by default',
  body:
    'FixFlags uses Google Analytics cookies and events by default to see how people use FixFlags. Turn off analytics to stop measurement on this browser. Advertising scripts and additional attribution are enabled only when you choose Allow analytics and ads. Necessary cookies keep the product working.',
  allow: 'Allow analytics and ads',
  necessaryOnly: 'Turn off analytics',
} as const

/** Terms of Service sections, rendered in this order. A lawyer should review changes. */
export const TERMS_SECTIONS = {
  service: {
    title: 'Service',
    body:
      'FixFlags checks a public website URL you submit. Our browser opens the live pages, records what it sees, and raises Flags when something important enough to act on is wrong. GitHub authorization is available. Other integrations are coming soon. FixFlags does not change your website. Flags and fix instructions are suggestions, and you decide whether to apply them. Results are guidance for your own operations, not a guarantee that every visitor can complete every action.',
  },
  accountsAndBilling: {
    title: 'Accounts, pricing and billing',
    body:
      `You can check a public URL and see a limited preview without an account. Sign in to save the Site, access the full results, recheck fixes, and keep watch. ${PUBLIC_OFFER.free} ${PUBLIC_OFFER.model} ${PUBLIC_OFFER.paid} ${PUBLIC_OFFER.availability} ${PUBLIC_OFFER.noCharge} ${PUBLIC_OFFER.usage} Existing subscribers can manage their subscription in the Stripe portal and keep their existing billing terms.`,
  },
  discountTiers: {
    title: 'Launch discount tiers',
    body:
      'From time to time we offer launch discounts on paid plan subscriptions. The first 500 waitlisters per plan receive 25% off for twelve months from plan release. The next 500 waitlisters per plan receive 15% off for twelve months from plan release. Discounts are limited, non-transferable, tied to the waitlist position recorded at join time, and expire twelve months after plan release even if you subscribe later. After the discount period, subscriptions renew at the standard list price unless you cancel.',
  },
  waitlist: {
    title: 'Waitlist',
    body:
      'If paid checkout is not yet open, you may join a Pro, Team or Agency waitlist by entering your email address. We record the email you enter at join time and use it to notify you when checkout opens. Joining the waitlist does not start a subscription or charge you, and it does not guarantee a specific opening date or discount eligibility beyond the published terms. Discount tiers are assigned by join order: the first 500 waitlisters per plan receive 25% off and the next 500 receive 15% off, each for twelve months from plan release.',
  },
  refunds: {
    title: 'Refunds and cancellation',
    body:
      'You may cancel anytime via the Stripe billing portal and keep access through the end of the paid period. We do not provide cash refunds for unused subscription time. Chargebacks or payment disputes may result in immediate suspension of paid usage allowances.',
  },
  acceptableUse: {
    title: 'Acceptable use',
    body:
      'Only check websites you own or are authorized to check. Do not use FixFlags to test websites without permission, to overload or disrupt a website, to get around access controls, to abuse rate limits, or to reverse-engineer the service. We may stop checks or suspend an account that breaks these rules.',
  },
  responsibility: {
    title: 'Your responsibility',
    body:
      'You are responsible for how you use FixFlags and for every change you make to your website. That includes changes you make by applying Flags, fix instructions, or other suggestions yourself, with an AI tool or website builder, or through someone who works for you. Review and test a change before you publish it, and keep backups. FixFlags uses automated browsers and AI-assisted analysis, so a check can be incomplete or wrong. FixFlags does not routinely submit purchases, payments, lead forms, or account registrations. Verify is a fresh independent check, not a warranty or certification.',
  },
  liability: {
    title: 'No warranty and limitation of liability',
    body:
      'FixFlags is provided as is and as available. We do not promise that a check finds every problem, that its results are accurate, or that a suggested fix will work. FixFlags is not responsible for how you or anyone else uses the service, or for the results of applying its Flags, fix instructions, or other suggestions, including lost sales, lost data, downtime, or damage to a website. FixFlags is not liable for indirect or consequential losses. Our total liability for any claim relating to the service is limited to the amount you paid FixFlags in the 12 months before the claim. Some places do not allow these limits, so they apply only as far as the law allows.',
  },
} as const

export const PRIVACY_SECTIONS = {
  research: {
    title: 'Optional website quality research',
    body:
      'Site owners can separately allow new check findings and independently verified fix outcomes to contribute to anonymized, aggregated public research. This is off by default, applies only to observations collected after the owner opts in, and does not affect monitoring. Domains, URLs, screenshots, page content, prompts, account details, and connected analytics or search data are excluded. Research requires review and at least 20 distinct websites. Owners can withdraw in Site settings. FixFlags then stops using that Site in research and withholds affected public research until it is reviewed again. Permission records remain in private Site history. Copies of already published aggregate research held by others cannot be recalled.',
  },
  collect: {
    title: 'What we collect',
    body:
      'When you check a URL, we store that URL, the public pages our browser opened, screenshots and browser evidence from that session, and the Flags we raise. If you create an account, we store your email and the Sites you claim. Shopify is optional: if you connect it, we store the shop identity, authorization needed for background work, and purchase-path evidence. Shopify privacy-request records keep the request identity and processing result rather than unnecessary customer data. Authorized Google connections can store matching page-traffic and search reports. If you join a waitlist, we store the plan and email to notify.',
  },
  use: {
    title: 'How we use it',
    body:
      'We use this data to check the live website, raise Flags, verify fixes, watch scheduled Sites, answer Site-scoped Agent questions, provide support, operate waitlists, measure reliability and cost, and improve the product. AI providers receive bounded context needed for the requested check or answer, not an unrestricted copy of your account. We do not sell your personal data.',
  },
  reportAccess: {
    title: 'Access and sharing',
    body:
      'Owned Sites, Flags, verification attempts, Agent threads, support context and connections are private to their owner. New anonymous analyses are private to their creator, and signup preserves the same evidence in their account. Historical public reports retain their access policy. A copied link does not grant private access. Public Flag sharing is unavailable.',
  },
  email: {
    title: 'Email preferences and delivery',
    body:
      'Account settings control your website summaries and optional product tips. Website settings control alerts for each Site. Product tips are off by default, and their unsubscribe link does not change website alerts or account messages. We record email sending and delivery results, including delivery failures and spam reports, to operate these updates. We keep a limited block record for addresses that reject mail or report spam. FixFlags does not collect email open or click events.',
  },
  thirdParties: {
    title: 'Third parties',
    body:
      'We use service providers for hosting, queues, email, evidence storage, payments, and bounded AI processing. Shopify provides shop identity and store access under your authorization. Google Analytics cookies and events measure public visits by default. You can turn off analytics from the notice or Cookie settings in the footer. That choice stops Google Analytics measurement on this browser and is remembered for one year. Advertising scripts and additional attribution require an explicit choice to allow them. Private reports, Site pages, and account authorization links are excluded from browser analytics. These providers process data under their own terms.',
  },
  retentionAndDeletion: {
    title: 'Retention and deletion',
    body:
      'We retain Site history and evidence while it provides the service, subject to operational, security, billing, and legal retention needs. Deleting a Site stops its schedule and removes it from your account. Account deletion removes or schedules deletion of owned product data. Uninstalling Shopify revokes that connection; Shopify privacy requests are verified and processed separately.',
  },
  safeBrowsing: {
    title: 'What the browser does not do',
    body:
      'FixFlags normally observes public pages and safe customer journeys. Purchase-path checks stop before payment. It does not routinely submit lead forms, create customer accounts, or send messages through the website being checked. Signup verification requires an authorized, reversible test setup with reset and cleanup.',
  },
} as const
