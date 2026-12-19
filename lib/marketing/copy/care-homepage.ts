import { PLANNED_PAID_PRICING } from '@/lib/billing/beta-policy'
import { isPaidOpenClient } from '@/lib/billing/paid-open'
import { CARD_CATALOG } from '@/lib/sites/card-areas'
import { HOMEPAGE_CHECK_COVERAGE } from './check-coverage'
import { PRODUCT_STORY } from './product-story'

/** Homepage examples are illustrative. Captures and illustrations are distinguished in context. */
const EXAMPLE_HOST = 'Everyday Goods'
export const SAMPLE_DOMAIN = 'everydaygoods.example'
export const SAMPLE_CHECKED_AT = '2026-09-14T09:00:00.000Z'
// Server and browser locale data disagree on the abbreviation for September.
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const weeklyReviews = Array.from({ length: 5 }, (_, index) => {
  const checked = new Date(SAMPLE_CHECKED_AT)
  checked.setUTCDate(checked.getUTCDate() - index * 7)
  const dateTime = checked.toISOString()
  const label = `${checked.getUTCDate()} ${months[checked.getUTCMonth()]}`
  return { id: dateTime, dateTime, label, time: `${label} · 09:00`, title: 'Check completed' }
})
const CART_EXAMPLE = {
  title: 'Add to cart didn’t add the product',
  observed: 'The Add to cart button responds, but the selected product does not appear in the cart.',
  expected: 'The product appears in the cart and checkout can be opened.',
  fix: 'Fix the cart update, then verify the selected product and quantity and confirm checkout can be opened.',
  prompt: 'Sample Flag: the Add to cart button responds, but the selected product does not appear in the cart. Fix the cart update, verify the product and quantity, then confirm checkout can be opened. Stop before submitting payment or placing an order.',
} as const

export const CARE_HOME = {
  signIn: 'Sign in',
  hero: {
    category: PRODUCT_STORY.category,
    headline: PRODUCT_STORY.headline,
    example: {
      label: 'Example website check',
      site: 'summit.example/pricing',
      name: 'Summit',
      button: 'Get started',
      sample: 'Example',
      date: '14 Sep · UTC',
      timeline: 'Explore the example timeline',
      events: [
        { id: 'passed', label: 'Working', time: '09:15' },
        { id: 'release', label: 'Deployed', time: '10:22' },
        { id: 'failed', label: 'Flagged', time: '10:30' },
        { id: 'verified', label: 'Verified', time: '10:47' },
      ],
      passed: {
        badge: '200 · Page opened', title: 'The signup link worked',
        body: '“Get started” opened /signup at the last successful check.',
        next: 'See change',
      },
      release: {
        badge: 'GitHub · 7ad2c9e', title: 'GitHub reported a deployment',
        body: 'Deployed 8 minutes before the failed check. The cause is still unknown.',
        next: 'See issue',
      },
      failed: {
        badge: '404 · Page not found', title: 'The signup link is broken',
        body: '“Get started” led to /signup. Visitors couldn’t reach the signup page.',
        next: 'See the fix',
      },
      fix: {
        badge: '/signup → /register', title: 'Update the signup link',
        body: 'Point “Get started” to /register, then publish and recheck.',
        next: 'See recheck',
      },
      verified: {
        badge: '200 · Page opened', title: 'The link works again',
        body: 'The link now opens /register. Signup itself wasn’t tested.',
        next: 'Replay',
      },
    },
    body: PRODUCT_STORY.lede,
    setup: PRODUCT_STORY.setup,
    cta: PRODUCT_STORY.action,
    sampleAction: 'Explore the dashboard',
    sampleHref: '/how-it-works#sample',
    placeholder: 'Enter your website URL',
  },
  outcomes: [
    { id: 'search', title: 'Search visibility', example: 'A page is hidden from Google', href: '/product/search-readiness' },
    { id: 'cart', title: 'Sales and signups', example: 'A product never reaches the cart', href: '/product/conversion' },
    { id: 'availability', title: 'Website monitoring', example: 'A pricing page stops loading', href: '/product/website-monitoring' },
  ],
  business: { heading: ['What matters most', 'on your website?'], action: 'See checks for your type of website' },
  questions: {
    title: 'Before you check',
    items: [
      { question: 'What happens when I enter my website?', answer: 'FixFlags opens the public page you enter and shows what it can confirm, with steps you can take. Create a free account to save the check and open the detailed results.' },
      { question: 'Can I tell if a recent release broke my website?', answer: 'Compare the last successful check with the first failed check. If GitHub reported a deployment in between, it’s a good place to start investigating. A code push alone doesn’t tell you what went live or what caused the problem.' },
      { question: 'Will FixFlags change my website?', answer: 'You decide what to change and when to publish it. Public checks stop before sensitive actions such as payments or reservations. Active tests require a supported, authorized setup.' },
      { question: 'Do I need to install anything or write code?', answer: 'Enter a public URL to start. FixFlags explains what it finds in plain language. You can share the evidence and instructions with whoever looks after your website.' },
      { question: 'Can FixFlags help people find my business?', answer: 'It can show technical issues that may make your pages harder to find, such as an indexing exclusion. Search rankings and appearances in AI answers depend on factors outside the check.' },
      { question: 'Is this a one-time check?', answer: 'The first check shows what we observed at that moment. Save your website to keep the results. Scheduled checks and email alerts require a paid plan.' },
      { question: 'What does it cost?', answer: `Manual checks and rechecks are free on one website during beta. Pro is ${PLANNED_PAID_PRICING.BUILDER.price} USD per month for one website${isPaidOpenClient() ? ', plus applicable tax. Subscribe in Billing, then turn on monitoring.' : ' at launch. Join the waitlist on the pricing page.'}` },
      { question: 'Who can see my check?', answer: 'New checks are private to the browser that started them until saved to an account. Read how FixFlags handles evidence and your data.' },
    ],
    help: 'More answers in the Help Center',
    privacy: 'Privacy and security',
  },
  boardLabel: SAMPLE_DOMAIN,
  boardAria: `${EXAMPLE_HOST} board`,
  monitoring: {
    history: weeklyReviews.map(({ label }, index) => ({ label, flagCount: index === 0 ? 3 : 0 })).reverse(),
    timeline: [
      { ...weeklyReviews[0], state: 'attention', flagCount: 3, flags: [
        { id: 'availability', title: 'Pricing page is not loading' },
        { id: 'contact', title: 'Contact page loads too slowly' },
        { id: 'checkout', title: CART_EXAMPLE.title },
      ] },
      ...weeklyReviews.slice(1).map(review => ({ ...review, state: 'healthy' as const, flagCount: 0 })),
    ],
  },
  checks: HOMEPAGE_CHECK_COVERAGE,
  fixHandoff: {
    label: 'Fix and verify',
    titleLines: ['A fix you can', 'hand off.'] as const,
    body: 'Copy the instructions for your developer or AI builder.',
    cardLabel: 'Fix instructions',
    sampleLabel: 'Sample',
    copy: 'Copy fix instructions',
    ways: [
      { id: 'share', title: 'Share the fix', body: 'Send the steps with the page and the screenshot.' },
      { id: 'verify', title: 'Check the change', body: 'After publishing, run the same check to confirm the fix.' },
    ],
  },
  workflow: {
    instructions: CART_EXAMPLE.prompt,
  },
  notifications: {
    label: 'Paid monitoring',
    titleLines: ['Get an email when', 'something breaks.'] as const,
    body: 'FixFlags reviews your site weekly and checks uptime every 10 minutes.',
    actionLabel: 'See how monitoring works',
    watch: {
      schedule: 'Weekly reviews',
      from: '15 Jun',
      to: weeklyReviews[0].label,
      checks: ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'flag'] as const,
      events: [
        { kind: 'passed', when: weeklyReviews[1].label, text: 'Pricing page opened' },
        { kind: 'flag', when: weeklyReviews[0].label, text: 'Pricing page returned 404' },
      ] as const,
    },
    offer: `Pro · ${PLANNED_PAID_PRICING.BUILDER.price} USD/month${isPaidOpenClient() ? '' : ' at launch'}`,
    detailTitle: 'What triggers an email?',
    detailBody: 'Choose alerts for new or returning problems in Settings. You can also get a recovery email when a new check confirms the fix.',
    sampleLabel: 'Example alert',
    sender: 'FixFlags',
    host: SAMPLE_DOMAIN,
    flag: 'Pricing page is not loading',
    action: 'View the issue',
  },
  close: { titleLines: ['What will we', 'find on your site?'] as const, title: 'What will we find on your site?', body: 'Start with a free check of any public page.', pricing: 'See what’s included in open beta' },
} as const

/** Illustrative analysis snapshot, not a customer assessment or live schedule. */
export type SampleCategory = {
  id: import('@/lib/sites/card-areas').SiteCardArea
  name: string
  state: import('@/lib/sites/card-areas').CardHealthState
  answer: string
  context: string
  status: string
  flagCount: number
  scope: string
  checkedAt: string | null
  results: readonly { label: string; status: string; detail: string; flag?: SampleFlagId; capture?: { src: string; alt: string } }[]
  flag?: 'availability' | 'checkout'
  flags?: readonly SampleFlagId[]
  connection?: { label: string; body: string; href: string }
}

export type SampleFlagId = 'availability' | 'contact' | 'checkout'

export function sampleFlagsForCategory(card: SampleCategory): SampleFlagId[] {
  return [...(card.flags ?? (card.flag ? [card.flag] : []))]
}

/** Sample result labels for checks the sample did not run or could not finish. */
const COULD_NOT_VERIFY = 'Couldn’t verify'
const NOT_CHECKED = 'Not checked'

export const HOMEPAGE_SAMPLE = {
  sampleLabel: 'Interactive dashboard · Sample data',
  loadingEvidence: 'Opening the sample…',
  identityAlt: 'Everyday Goods sample homepage, shown for website identity',
  title: 'See what needs attention.',
  subtitle: 'Try the sample. Open a problem and copy the fix instructions.',
  freshness: '15 minutes ago',
  summaryLabel: 'Sample website status',
  navigationLabel: 'Sample navigation',
  navigation: { site: 'Overview', timeline: 'Timeline', integrations: 'Integrations', settings: 'Settings' },
  summaryItems: [
    { value: 3, label: 'Flags', state: 'attention' },
    { id: 'pages', value: 12, label: 'Pages checked', detail: '3 need attention', state: 'attention' },
  ],
  technologies: [
    { name: 'Shopify', status: 'Detected', state: 'healthy' },
    { name: 'Next.js', status: 'Detected', state: 'healthy' },
    { name: 'Google Analytics', status: 'Detected', state: 'healthy' },
    { name: 'Stripe', status: 'Detected', state: 'healthy' },
  ],
  guidanceAction: 'How to use the instructions',
  observedLabel: 'What happened',
  expectedLabel: 'What should happen',
  availabilityTitle: 'Pricing page is not loading',
  availabilityObserved: 'The pricing page returned 404.',
  availabilityExpected: 'The pricing page opens.',
  availabilityFix: 'Restore the /pricing route and its content, then verify that the same URL responds successfully.',
  availabilityPrompt: 'FixFlags sample Flag: /pricing returns HTTP 404. Restore the route and pricing content. After publishing, request a fresh independent check of /pricing and confirm a successful response. Copying this prompt does not resolve a Flag.',
  availabilityAlt: 'Pricing page showing a 404 response',
  guidanceCopied: 'Fix instructions copied.',
  copyFailed: 'Couldn’t copy automatically. Select and copy the instructions below.',
  sampleCopy: 'Copy fix instructions',
  nextStep: 'How to fix it',
  alert: 'example email',
  sampleScope: (scope: string) => `Example · ${scope}`,
  connections: 'Connections add information. A new website check confirms whether a fix worked.',
  guidanceLabel: 'Fix instructions',
  availabilityScope: '/pricing · public page response',
  couldNotVerify: COULD_NOT_VERIFY,
  notChecked: NOT_CHECKED,
  categories: [
    { id: 'site', name: CARD_CATALOG.site.name, state: 'problem', answer: '2 pages need attention', context: '12 pages scanned', status: '2 Flags', flagCount: 2, flag: 'availability', flags: ['availability', 'contact'],
      scope: '12 public pages, including the homepage, product pages, and pricing.', checkedAt: SAMPLE_CHECKED_AT,
      results: [ { label: '/pricing', status: 'Flag', flag: 'availability', detail: 'The pricing page returned a 404 (page not found) error.', capture: { src: '/marketing/evidence/pricing-unavailable.png', alt: 'Pricing page showing a 404 response' } }, { label: '/contact', status: 'Flag', flag: 'contact', detail: 'The contact page took 4.2 seconds to show its main content on mobile.' }, { label: '10 other pages', status: 'Checked', detail: 'The other public pages opened successfully.' } ] },
    { id: 'conversion', name: CARD_CATALOG.conversion.name, state: 'problem', answer: CART_EXAMPLE.title, context: 'Add to cart · 0 items in the cart', status: '1 Flag', flagCount: 1, flag: 'checkout',
      scope: 'Product → Add to cart → cart → checkout entry. No payment or real order.', checkedAt: SAMPLE_CHECKED_AT,
      results: [ { label: 'Add to cart', status: 'Flag', detail: CART_EXAMPLE.observed }, { label: 'Signup', status: COULD_NOT_VERIFY, detail: 'Signup needs a test account you set up before we can check it.' } ],
      connection: { label: 'Shopify', body: 'The Shopify connection is coming soon. This check works without it.', href: '/docs/integrations/shopify' } },
    { id: 'security', name: CARD_CATALOG.security.name, state: 'healthy', answer: 'Pages use HTTPS', context: 'Public protections', status: '0 Flags', flagCount: 0,
      scope: 'Sample HTTPS check on public pages. This is not a full security test.', checkedAt: SAMPLE_CHECKED_AT,
      results: [ { label: 'HTTPS', status: 'Checked', detail: 'The sample pages load over a secure HTTPS connection.' }, { label: 'Server security', status: NOT_CHECKED, detail: 'A browser visit can’t see how your server is secured.' } ] },
    { id: 'search', name: CARD_CATALOG.search.name, state: 'healthy', answer: 'Search engines can access checked pages', context: 'Homepage and product page', status: '0 Flags', flagCount: 0,
      scope: 'Sample page titles and search access for the homepage and product page. Rankings aren’t checked.', checkedAt: SAMPLE_CHECKED_AT,
      results: [ { label: 'Page titles', status: 'Checked', detail: 'Both sample pages have descriptive titles.' }, { label: 'Search access', status: 'Checked', detail: 'Search engines are allowed to read the sample pages.' }, { label: 'Search rankings', status: NOT_CHECKED, detail: 'A page search engines can read may still rank low.' } ],
      connection: { label: 'Google Search Console', body: 'The Search Console connection is coming soon. Search checks work without it.', href: '/docs/integrations/google-search-console' } },
    { id: 'performance', name: CARD_CATALOG.performance.name, state: 'healthy', answer: 'Main content loads in 1.8s', context: 'Mobile and desktop', status: '0 Flags', flagCount: 0,
      scope: 'Sample loading times for the homepage and product page on mobile and desktop.', checkedAt: SAMPLE_CHECKED_AT,
      results: [ { label: 'Mobile', status: 'Checked', detail: 'Main content loaded in 1.8 seconds.' }, { label: 'Desktop', status: 'Checked', detail: 'Main content loaded in 1.1 seconds.' } ] },
    { id: 'tracking', name: CARD_CATALOG.tracking.name, state: 'healthy', answer: 'Product view event observed', context: 'Public browser event', status: '0 Flags', flagCount: 0,
      scope: 'Sample product-view event seen in the browser. Whether it reached your analytics account isn’t checked.', checkedAt: SAMPLE_CHECKED_AT,
      results: [ { label: 'Product view', status: 'Checked', detail: 'The sample product page sent a view event.' }, { label: 'Analytics delivery', status: NOT_CHECKED, detail: 'Seeing an event in the browser does not prove it reached an analytics account.' } ],
      connection: { label: 'Google Analytics', body: 'The Analytics connection is coming soon. Visit counts can’t confirm that a button works.', href: '/docs/integrations/google-analytics' } },
    { id: 'accessibility', name: CARD_CATALOG.accessibility.name, state: 'healthy', answer: 'Buttons and fields are labeled', context: 'Automated checks · 2 pages', status: '0 Flags', flagCount: 0,
      scope: 'Sample automated checks on the homepage and product page. A person still needs to review accessibility.', checkedAt: SAMPLE_CHECKED_AT,
      results: [ { label: 'Button and field labels', status: 'Checked', detail: 'Screen readers can announce the buttons and fields on the sample pages.' }, { label: 'Human review', status: NOT_CHECKED, detail: 'Automated checks can’t confirm a page is fully accessible.' } ] },
    { id: 'uptime', name: CARD_CATALOG.uptime.name, state: 'healthy', answer: 'Website is reachable', context: 'Scheduled reachability checks', status: '0 Flags', flagCount: 0,
      scope: 'Sample results from five scheduled checks.', checkedAt: SAMPLE_CHECKED_AT,
      results: [{ label: 'Public website', status: 'Checked', detail: 'The website responded in each of the five sample checks.' }] },
  ] as readonly SampleCategory[],
} as const

/** Crafted issues for the illustrative board, not a live customer scan. */
export const SAMPLE_FLAGS = {
  availability: { title: HOMEPAGE_SAMPLE.availabilityTitle, observed: HOMEPAGE_SAMPLE.availabilityObserved, expected: HOMEPAGE_SAMPLE.availabilityExpected, fix: HOMEPAGE_SAMPLE.availabilityFix, prompt: HOMEPAGE_SAMPLE.availabilityPrompt, page: '/pricing', lastPassedAt: weeklyReviews[1].dateTime, scope: HOMEPAGE_SAMPLE.availabilityScope, image: '/marketing/evidence/pricing-unavailable.png', imageAlt: HOMEPAGE_SAMPLE.availabilityAlt },
  contact: { title: 'Contact page loads too slowly', observed: 'Main content took 4.2 seconds to appear on mobile.', expected: 'The contact page shows its main content within 2.5 seconds.', fix: 'Reduce the resources delaying the main content on /contact, then measure it again on mobile.', prompt: 'FixFlags illustrative Flag: /contact took 4.2 seconds to render its main content on mobile. Inspect the loading waterfall and render-blocking resources, improve the page, then request a fresh mobile measurement. Target Largest Contentful Paint of 2.5 seconds or less.', page: '/contact', scope: '/contact · mobile loading time', image: null, imageAlt: null },
  checkout: { ...CART_EXAMPLE, page: '/products/canvas-tote', scope: '/products/canvas-tote · Add to cart', image: null, imageAlt: null },
} satisfies Record<SampleFlagId, { title: string; observed: string; expected: string; fix: string; prompt: string; page: string; lastPassedAt?: string; scope: string; image: string | null; imageAlt: string | null }>

/** Named pages in the illustrative twelve-page sample, never customer scan data. */
export const SAMPLE_CHECKED_PAGE_PATHS = ['/pricing', '/contact', '/', '/products/canvas-tote', '/products', '/collections', '/collections/everyday', '/about', '/shipping', '/returns', '/faq', '/privacy'] as const
