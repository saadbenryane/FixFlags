import { PUBLIC_OFFER } from './public-offer'
import type { FaqEntry } from './faq'

export type AcquisitionPage = {
  label: string
  title: string
  description: string
  searchTitle: string
  fieldHint: string
  evidence: {
    page: string
    finding: string
    observed: string
    impact: string
    next: string
    screenshot?: { src: string; alt: string; width: number; height: number }
  }
  checks: readonly { title: string; body: string }[]
  questions: readonly FaqEntry[]
  related: readonly { href: string; label: string }[]
}

const coverage = { href: '/coverage', label: 'See everything FixFlags checks' }
const sample = { href: '/how-it-works#sample', label: 'Try the interactive sample' }
const care = { href: '/product/website-monitoring', label: 'Explore website monitoring' }
const reach = { href: '/product/search-readiness', label: 'Explore search readiness' }
const conversion = { href: '/product/conversion', label: 'Explore customer journey checks' }
const signupLimits = 'FixFlags can inspect public pages and reachable steps. Completion requires a supported, authorized test setup.'

const searchEvidence = {
  page: '/services',
  finding: 'Search engines are asked to leave out your services page',
  observed: 'The page returns a robots meta tag with a noindex directive.',
  impact: 'Customers may be unable to find this page in search results, even though it opens normally.',
  next: 'If the page should appear in search, remove the directive and check the live page again. Check indexing separately in Google Search Console.',
}

const cartEvidence = {
  page: '/products/canvas-tote',
  finding: 'The shopper can’t add the product to their cart',
  observed: 'The Add to cart button responds, but the selected product never appears in the cart.',
  impact: 'The shopper has no way to continue with this purchase.',
  next: 'Fix the cart update. Then recheck the product and quantity in the cart and confirm checkout opens.',
  screenshot: { src: '/marketing/evidence/purchase-broken.png', alt: 'Demo shop cart remains empty after adding the canvas tote', width: 780, height: 1520 },
}

const availabilityEvidence = {
  page: '/pricing',
  finding: 'Visitors can’t open the pricing page',
  observed: 'The page returned HTTP 503 Service Unavailable.',
  impact: 'Visitors looking for a price can’t compare plans or take the next step from this page.',
  next: 'Restore the page, then recheck that the requested URL returns the expected content.',
}

const landingEvidence = {
  ...availabilityEvidence,
  page: '/spring-offer',
  finding: 'The ad lands on an unavailable page',
  impact: 'A visitor can click the ad and still miss the offer.',
  next: 'Restore the destination and recheck the same URL before sending more traffic.',
}

const contactEvidence = {
  page: '/contact',
  finding: 'The contact button leads to a missing page',
  observed: 'The button opens a destination that returns HTTP 404.',
  impact: 'Visitors following that button can’t reach the enquiry form.',
  next: 'Point the button at the current contact page and check the public path again.',
}

const bookingEvidence = {
  page: '/appointments',
  finding: 'The booking link no longer opens',
  observed: 'The Book an appointment link leads to a page that returns HTTP 404.',
  impact: 'Customers following the link never reach available appointments.',
  next: 'Update the link to the live booking page and check that it opens. Confirm booking separately in an authorized test setup.',
}

const signupEvidence = {
  page: '/pricing',
  finding: 'The selected plan doesn’t reach signup',
  observed: 'The Start trial button leads to an unavailable signup page.',
  impact: 'A visitor who has chosen a plan can’t start a trial from this page.',
  next: 'Restore the signup destination. Recheck the pricing button and confirm it opens the intended signup page.',
}

export const PRODUCT_PAGES = {
  'search-readiness': {
    label: 'Get found.',
    title: 'Make it easier for customers to find you.',
    description: 'See whether search engines can reach your important pages, understand what they’re about and follow the links that lead to them.',
    searchTitle: 'Website search and AI discovery readiness | FixFlags',
    fieldHint: 'Start with your homepage or a page you want customers to find.',
    evidence: searchEvidence,
    checks: [
      { title: 'Make pages reachable', body: 'Look at observed redirects, crawler directives, sitemap information and important links to find pages that are hard to discover.' },
      { title: 'Make pages understandable', body: 'Review titles, descriptions, canonical URLs and structured data. Automated accessibility checks can surface some barriers to reading the content.' },
      { title: 'Know where readiness ends', body: 'FixFlags can inspect technical signals on the pages it reaches. Rankings, impressions and appearances in AI responses require separate measurement. Google Search Console connection is listed with its current status in the integration guides.' },
    ],
    questions: [
      { question: 'Can FixFlags tell me whether Google has indexed my page?', answer: 'It can show directives and other public signals that affect eligibility. Check Google Search Console for Google’s indexing status.' },
      { question: 'Does this tell me if AI tools recommend my business?', answer: 'The check looks at observable website signals that support discovery. It does not measure mentions, citations or recommendations.' },
    ],
    related: [coverage, { href: '/guides/website-ai-search-readiness', label: 'Guide to AI search readiness' }, { href: '/docs/integrations/google-search-console', label: 'Google Search Console availability' }],
  },
  conversion: {
    label: 'Sell more.',
    title: 'Turn more visits into opportunities.',
    description: 'Find the broken pages, slow loads and blocked steps that can get in the way when someone is ready to buy, book, sign up or get in touch.',
    searchTitle: 'Website conversion and customer journey checks | FixFlags',
    fieldHint: 'Enter your homepage, a product page or a landing page.',
    evidence: cartEvidence,
    checks: [
      { title: 'See what visitors run into', body: 'Look for mobile layout problems, slow loading and broken links or buttons on the pages checked.' },
      { title: 'Follow the action that matters', body: 'Saved Sites can prioritize supported public journeys such as reaching contact, pricing or signup. Supported shop checks can look at cart behavior or whether checkout opens.' },
      { title: 'Separate evidence from ideas', body: 'A Flag points to an observed problem. An improvement suggestion is worth considering. Use your own analytics and experiments to measure changes in conversion.' },
    ],
    questions: [
      { question: 'Can FixFlags complete a purchase or reservation?', answer: 'Public checks stop before payment, placing an order or making a reservation. Some completion checks require a supported, authorized setup.' },
      { question: 'Can I tell whether a fix worked?', answer: 'After you publish a fix, request an independent recheck. FixFlags records the result it can observe on the relevant page or action.' },
    ],
    related: [{ href: '/solutions/ecommerce', label: 'For online shops' }, { href: '/solutions/paid-traffic', label: 'For businesses running ads' }, coverage],
  },
  'website-monitoring': {
    label: 'Stay protected.',
    title: 'Your website matters. Keep it working.',
    description: 'Choose a schedule and let FixFlags check your website. See when something needs attention, what changed and what a fresh check confirms.',
    searchTitle: 'Website monitoring and ongoing website care | FixFlags',
    fieldHint: PUBLIC_OFFER.manual,
    evidence: availabilityEvidence,
    checks: [
      { title: 'Watch what matters', body: 'Availability probes and scheduled website checks measure different things. A page may respond while a customer action is still blocked. Keep supported journeys in scope with a scheduled Site check.' },
      { title: 'Know when the evidence changes', body: 'See check history and choose supported email alerts for new problems, confirmed fixes and issues that return. Results show when they were observed.' },
      { title: 'Stay in control', body: 'Choose an available schedule, change notifications or pause checks in Site settings. Public browser protections such as HTTPS are checked alongside website behavior.' },
    ],
    questions: [
      { question: 'Does continuous care mean my site is checked every moment?', answer: 'Checks run on supported schedules and have gaps between observations. Results distinguish confirmed issues from blocked or incomplete checks.' },
      { question: 'Does this prevent attacks or remove malware?', answer: 'FixFlags checks availability, website behavior and observable browser protections. Cybersecurity response and malware removal need separate services.' },
    ],
    related: [{ href: '/docs/site-care', label: 'Monitoring setup and schedules' }, { href: '/security', label: 'Privacy and security' }, { href: '/pricing', label: 'Beta access and pricing' }],
  },
} as const satisfies Record<string, AcquisitionPage>

export const SOLUTION_PAGES = {
  'paid-traffic': {
    label: 'Businesses running ads',
    title: "Check your landing page before you spend on ads.",
    description: 'Check the exact page your ads send people to. Find problems in the landing page and the next step before you send more traffic.',
    searchTitle: 'Landing page checks for paid traffic | FixFlags',
    fieldHint: 'Enter the destination page used in your ad.',
    evidence: landingEvidence,
    checks: [
      { title: 'Check where the ad lands', body: 'Use the published destination URL. Look for unavailable pages, redirects and mobile loading problems on the page checked.' },
      { title: 'Follow the next step', body: 'Check whether visitors can reach the lead form, product or booking page from the landing page. Completion checks depend on the journey and setup.' },
      { title: 'Check tracking signals separately', body: 'FixFlags can observe supported tracking tags and browser event attempts on the pages checked. An attempt is evidence that the site tried to send an event. Use your analytics and ad accounts to confirm receipt and attribution.' },
    ],
    questions: [
      { question: 'Should I check my homepage or the ad destination?', answer: 'Use the actual public landing page from the ad. Different destinations can have different problems.' },
      { question: 'Will I see how much revenue an issue cost?', answer: 'You’ll see the observed problem and the step it affects. Use your own campaign data to estimate commercial impact.' },
    ],
    related: [conversion, care, { href: '/guides/check-a-paid-landing-page', label: 'Before sending paid traffic' }],
  },
  ecommerce: {
    label: 'Ecommerce',
    title: 'Check the path from product to checkout.',
    description: 'Check the path from finding a product to opening checkout. See where shoppers get stuck before the order can happen.',
    searchTitle: 'Ecommerce website and checkout readiness checks | FixFlags',
    fieldHint: 'Enter your storefront or a product page shoppers should be able to buy from.',
    evidence: cartEvidence,
    checks: [
      { title: 'Make products easy to find', body: 'Look for broken product destinations, blocked discovery and weak product-page information.' },
      { title: 'Check the path to checkout', body: 'On supported public journeys, check whether the selected product appears in the cart and whether checkout opens.' },
      { title: 'Use FixFlags with Shopify', body: 'You can check a public Shopify storefront through its URL. See the Shopify guide for separate account connection availability and what store context it can add.' },
    ],
    questions: [
      { question: 'Does FixFlags place an order to test checkout?', answer: 'Public shopping checks stop before payment or order submission. They can confirm observed steps such as a product appearing in the cart or checkout opening when supported.' },
      { question: 'Do I have to install a Shopify app first?', answer: 'Enter your public storefront or product URL to start. The Shopify connection has its own setup and availability.' },
    ],
    related: [conversion, { href: '/docs/integrations/shopify', label: 'Shopify integration guide' }, sample],
  },
  services: {
    label: 'Service businesses',
    title: "Make sure visitors can ask for a quote.",
    description: 'Check whether a quote link opens your contact page. Find missing pages and mobile layout issues before sending a prospect there.',
    searchTitle: 'Website checks for service businesses and enquiry paths | FixFlags',
    fieldHint: 'Enter your contact page or the service page customers visit most.',
    evidence: contactEvidence,
    checks: [
      { title: 'Get your services found', body: 'Review whether public service pages are reachable, linked and clear enough for search engines to understand.' },
      { title: 'Keep contact within reach', body: 'Check the destinations of enquiry buttons, find broken pages and look for mobile problems at the point where a customer needs to act.' },
      { title: 'Verify changes after publishing', body: 'Give your developer the page and observed result. Request a fresh check after they update the website.' },
    ],
    questions: [
      { question: 'Will FixFlags send an enquiry to test my form?', answer: 'The public check can inspect reachable contact steps. Use an authorized test setup or your own test inbox to confirm delivery.' },
    ],
    related: [reach, conversion, { href: '/tools/broken-link-checker', label: 'Check links on a page' }],
  },
  bookings: {
    label: 'Online bookings',
    title: 'Make it easier for customers to book.',
    description: 'Check whether customers can get from your website to the appointment or reservation page you want them to use.',
    searchTitle: 'Booking page and appointment link checks | FixFlags',
    fieldHint: 'Enter the page with your main booking button.',
    evidence: bookingEvidence,
    checks: [
      { title: 'Start where customers start', body: 'Use the treatment, class, venue or appointment page with the primary Book button.' },
      { title: 'Follow the handoff', body: 'Find broken destinations and unreachable steps in the scope FixFlags can observe. Third-party widgets and sign-in may limit what can be confirmed.' },
      { title: 'Watch your entry pages', body: 'A paid plan adds scheduled checks. Review fresh evidence after changing a provider, link or service page.' },
    ],
    questions: [
      { question: 'Will FixFlags reserve an appointment?', answer: 'Public checks stop before making a reservation. If a provider blocks access, the result reflects what could be reached and what remains unconfirmed.' },
    ],
    related: [conversion, care],
  },
  saas: {
    label: 'SaaS companies',
    title: 'Check your signup link after you ship.',
    description: 'Check the public journey from landing page to pricing and signup, especially after you ship changes.',
    searchTitle: 'Website and signup journey checks for SaaS | FixFlags',
    fieldHint: 'Enter the pricing page or landing page that sends people to signup.',
    evidence: signupEvidence,
    checks: [
      { title: 'Look at the handoff', body: 'Find a pricing button that points to a missing page or a signup entry that doesn’t open on the scope checked.' },
      { title: 'Inspect public loading and tracking', body: 'See mobile loading observations and available browser tracking signals. Use your own analytics to measure signup rates and event receipt.' },
      { title: 'Recheck after releases', body: 'Recheck a published fix. With paid monitoring, a supported deploy signal can request a fresh check.' },
    ],
    questions: [
      { question: 'Can FixFlags verify signup completion?', answer: signupLimits },
      { question: 'Can I check the site after each deploy?', answer: 'You can request a check from a supported deployment pipeline with paid monitoring. Monthly limits apply, so reserve automatic checks for important releases.' },
    ],
    related: [conversion, { href: '/docs/site-care#check-after-every-deploy', label: 'Set up checks after deploys' }, care],
  },
} as const satisfies Record<string, AcquisitionPage>

export const SOLUTIONS = [
  ...Object.entries(SOLUTION_PAGES).map(([slug, page]) => ({ href: `/solutions/${slug}`, title: page.label, description: page.description })),
  { href: '/for-agencies', title: 'Agencies', description: 'Find client website problems, hand off evidence and independently verify published fixes.' },
  { href: '/ai-builders', title: 'AI website builders', description: 'Check what you published, take clear fix instructions back to your builder and verify the result.' },
]

export const SOLUTIONS_INDEX = {
  title: 'Look after the website your business depends on.',
  description: 'Shops sell. Services take enquiries. Clinics take bookings. See how FixFlags follows the customer actions that matter to your business.',
  searchTitle: 'Website checks for ads, shops, services and agencies | FixFlags',
}

export const RESOURCES_INDEX = {
  title: 'Make your website work better.',
  description: 'Practical guides, examples and product help for finding problems, making improvements and keeping your website checked.',
  searchTitle: 'Website guides, help and resources | FixFlags',
  links: [
    { href: '/guides', title: 'Website guides', description: 'Learn what to check before and after you publish, and how to follow important customer journeys.' },
    { href: '/help', title: 'Help Center', description: 'Find answers about checks, fixes, monitoring, privacy and your account.' },
    { href: '/blog', title: 'Blog', description: 'Read examples and lessons from building and looking after websites.' },
    { href: '/docs', title: 'Documentation', description: 'Set up FixFlags, understand your evidence and connect supported tools.' },
    { href: '/compare', title: 'Compare tools', description: 'See when to choose a website care service, a search toolkit or scripted monitoring.' },
    { href: '/changelog', title: 'Changelog', description: 'See what has changed in FixFlags.' },
  ],
}

export const ACQUISITION_COPY = {
  example: 'Example finding',
  demo: 'Demo website',
  observed: 'What FixFlags saw',
  impact: 'What it means for customers',
  next: 'What to do next',
  checks: 'What you can check',
  preview: 'Start with observations about the public page you enter. Save your website for broader checks and detailed evidence.',
  questions: 'Common questions',
  links: 'Explore further',
  productLabel: 'Product',
  solutionsLabel: 'Solutions',
  resourcesLabel: 'Resources',
} as const

type Campaign = {
  title: string
  description: string
  destination: AcquisitionPage
  fieldHint: string
}

export const CAMPAIGNS = {
  'losing-customers': {
    title: 'Your website could be losing customers right now.',
    description: 'See whether a broken link, slow page or blocked step is getting in the way. Start with the page where customers act.',
    destination: PRODUCT_PAGES.conversion,
    fieldHint: 'Enter a page where visitors buy, book, sign up or get in touch.',
  },
  'ai-discovery': {
    title: 'Can AI find your business?',
    description: 'Check whether a key page can be reached and understood. See what you can improve for search and AI discovery.',
    destination: PRODUCT_PAGES['search-readiness'],
    fieldHint: 'Enter a page you’d like people to discover. The check covers public readiness signals.',
  },
  'website-care': {
    title: "Who's looking after your website?",
    description: 'See what needs attention today. Paid monitoring adds scheduled checks and updates when the evidence changes.',
    destination: PRODUCT_PAGES['website-monitoring'],
    fieldHint: 'Start with your homepage or a page your business relies on.',
  },
  'website-health': {
    title: 'How good is your website, really?',
    description: 'See what opens, what could get in a visitor’s way and what you could improve next. Start with one public page.',
    destination: PRODUCT_PAGES['website-monitoring'],
    fieldHint: 'Enter the page you’d most like to understand.',
  },
  'after-launch': {
    title: 'You built a website. Now make it work for you.',
    description: 'Check the published version from a visitor’s point of view. Get evidence you can use to fix and verify the steps that matter.',
    destination: PRODUCT_PAGES.conversion,
    fieldHint: 'Enter your published website address.',
  },
  'next-customer': {
    title: 'Is your website ready for its next customer?',
    description: 'Start with the step your next customer needs to take. See where a public page or link could get in the way.',
    destination: SOLUTION_PAGES.services,
    fieldHint: 'Enter your contact page or the page customers visit most.',
  },
} as const satisfies Record<string, Campaign>
