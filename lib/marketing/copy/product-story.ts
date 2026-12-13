/** Shared public promise for the homepage, metadata, and social artwork. */
export const PRODUCT_STORY = {
  category: 'Website monitoring',
  headline: ['Catch website issues', 'before they cost you customers.'],
  description: 'Check your website for free. Find broken links, downtime and SEO issues. Verify your fixes for free. Paid monitoring adds scheduled checks and email alerts.',
  lede: 'Find broken links, downtime and SEO issues. Get clear fixes and check that they work.',
  summary: 'Website monitoring with clear fixes.',
  action: 'Check my website free',
  setup: 'No installation. No credit card.',
  /** The one product loop. Every surface that names its steps uses these words in this order. */
  loop: ['Check', 'Flag', 'Fix', 'Verify'],
} as const
