/** Shared public promise for the homepage, metadata, and social artwork. */
export const PRODUCT_STORY = {
  category: 'Website checks',
  headline: ['Know what broke.', 'Know how to fix it.'],
  description: 'Check your website for free. Find broken links, get fix instructions and verify the repair. Pro adds scheduled checks and email alerts.',
  lede: 'Find broken links, slow pages and SEO issues. See what to fix and verify it on your live site.',
  summary: 'Website checks with clear fixes.',
  action: 'Check my website free',
  setup: 'No installation. No credit card.',
  /** The one product loop. Every surface that names its steps uses these words in this order. */
  loop: ['Check', 'Flag', 'Fix', 'Verify'],
} as const
