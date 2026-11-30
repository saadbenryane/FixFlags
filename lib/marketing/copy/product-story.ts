/** Shared public promise for the homepage, metadata, and social artwork. */
export const PRODUCT_STORY = {
  headline: ['Get more out of', 'your website.'],
  description: 'Check your website for free. See what could make it easier to find and use, what needs fixing, and how scheduled checks can help you spot problems.',
  lede: 'More visitors. More customers. Fewer things going wrong. FixFlags helps your website perform better, every day.',
  summary: 'More visitors. More customers. Fewer things going wrong.',
  action: 'Check for free',
  setup: 'No installation. No credit card.',
  /** The one product loop. Every surface that names its steps uses these words in this order. */
  loop: ['Check', 'Flag', 'Fix', 'Verify'],
} as const
