/** Shared public promise for the homepage, metadata, and social artwork. */
export const PRODUCT_STORY = {
  category: 'Website monitoring',
  headline: ['Know what broke.', 'Know how to fix it.'],
  description: 'Check your website for free. See what failed, get fix instructions and verify the repair. Paid monitoring adds scheduled checks and email alerts.',
  lede: 'FixFlags checks your website for broken links, downtime and SEO issues. See the evidence, fix the problem and verify the result.',
  summary: 'Website monitoring with clear fixes.',
  action: 'Check my website free',
  setup: 'No installation. No credit card.',
  /** The one product loop. Every surface that names its steps uses these words in this order. */
  loop: ['Check', 'Flag', 'Fix', 'Verify'],
} as const
