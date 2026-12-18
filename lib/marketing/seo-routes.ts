import { WEBSITE_GOALS } from './copy/website-goals'
import { SOLUTIONS } from './copy/acquisition'
import { WEBSITE_GUIDES } from './copy/guides'
import { AI_BUILDER_TOOLS } from './copy/ai-builders'
import { SEO } from './copy'
import { PUBLIC_OFFER } from './copy/public-offer'
import { PUBLIC_RESEARCH_COPY } from './copy/research'
import { PRODUCT_STORY } from './copy/product-story'

export type SeoPageKey = keyof typeof SEO

export type IndexableRoute = {
  path: string
  seoKey: SeoPageKey
  priority: number
  changeFrequency: 'weekly' | 'monthly' | 'yearly'
}

/** Single registry for sitemap, llms.txt, and SEO guard checks. */
export const INDEXABLE_ROUTES: readonly IndexableRoute[] = [
  { path: '/', seoKey: 'home', priority: 1.0, changeFrequency: 'weekly' },
  { path: '/new', seoKey: 'websiteChecker', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/solutions', seoKey: 'solutions', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/resources', seoKey: 'resources', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/product/search-readiness', seoKey: 'searchReadiness', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/product/conversion', seoKey: 'websiteConversion', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/product/website-monitoring', seoKey: 'websiteMonitoring', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/solutions/paid-traffic', seoKey: 'paidTraffic', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/solutions/ecommerce', seoKey: 'ecommerce', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/solutions/services', seoKey: 'services', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/solutions/bookings', seoKey: 'bookings', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/solutions/saas', seoKey: 'saas', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/connect-ai', seoKey: 'connectAi', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/waitlist', seoKey: 'waitlist', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/coverage', seoKey: 'coverage', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/security', seoKey: 'security', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/how-it-works', seoKey: 'howItWorks', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/ai-builders', seoKey: 'aiBuilders', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/for-agencies', seoKey: 'agencies', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/compare', seoKey: 'compare', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/pricing', seoKey: 'pricing', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/help', seoKey: 'help', priority: 0.8, changeFrequency: 'weekly' },
  { path: '/docs', seoKey: 'docs', priority: 0.9, changeFrequency: 'weekly' },
  { path: '/docs/getting-started', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/docs/site-care', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/docs/fix-with-ai', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/docs/mcp', seoKey: 'docs', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/docs/troubleshooting', seoKey: 'docs', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/docs/integrations/github', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/docs/integrations', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/docs/integrations/shopify', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/docs/integrations/google-analytics', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/docs/integrations/google-search-console', seoKey: 'docs', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/changelog', seoKey: 'changelog', priority: 0.5, changeFrequency: 'weekly' },
  { path: '/blog', seoKey: 'blog', priority: 0.6, changeFrequency: 'weekly' },
  { path: '/guides', seoKey: 'guides', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/privacy', seoKey: 'privacy', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/terms', seoKey: 'terms', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/tools', seoKey: 'freeTools', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/tools/meta-preview', seoKey: 'metaPreview', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/tools/placeholder-detector', seoKey: 'placeholderDetector', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/tools/broken-link-checker', seoKey: 'brokenLinks', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/issues', seoKey: 'issues', priority: 0.6, changeFrequency: 'weekly' },

] as const

export const LLMS_TXT_PATH = '/llms.txt'

export type LlmsSection = {
  title: string
  links: ReadonlyArray<{ path: string; label: string; note?: string }>
  optional?: boolean
  requiresReviewedResearch?: boolean
}

export const LLMS_SECTIONS: readonly LlmsSection[] = [
  {
    title: 'Product',
    links: [
      { path: '/', label: 'Home', note: PRODUCT_STORY.description },
      { path: '/solutions', label: 'Solutions', note: 'Website checks for the actions that matter to different businesses' },
      { path: '/product/search-readiness', label: 'Get found', note: 'Technical readiness for search and AI discovery' },
      { path: '/product/conversion', label: 'Sell more', note: 'Observed friction in customer journeys' },
      { path: '/product/website-monitoring', label: 'Stay protected', note: 'Scheduled website checks, availability and notifications' },
      { path: '/compare', label: 'Compare', note: 'Compare website care, SEO diagnostics, uptime, scripted tests and experience analytics' },
      { path: '/coverage', label: 'What FixFlags checks', note: 'Coverage, setup, and evidence limits' },
      { path: '/security', label: 'Privacy and security', note: 'Evidence access, AI processing, and control' },
      { path: '/how-it-works', label: 'Product', note: 'URL in, Site board, Flags, Verify, Watch, and the interactive sample' },
      { path: '/pricing', label: 'Pricing', note: PUBLIC_OFFER.free },
      { path: '/docs', label: 'Documentation', note: 'Site checks, Flags, Verify, and Watch' },
      {
        path: '/docs/getting-started',
        label: 'Getting started',
        note: 'Enter a URL and open the Site board',
      },
      { path: '/docs/site-care', label: 'Site care', note: 'Coverage, evidence, Verify, and Watch' },
      { path: '/docs/fix-with-ai', label: 'Fix with your AI', note: 'Use fix instructions with your AI tool' },
      { path: '/docs/mcp', label: 'MCP for coding agents', note: 'Connect a coding agent to read Flag evidence and request independent verification' },
      { path: '/docs/integrations', label: 'Integration guides', note: 'GitHub authorization available; every other connection coming soon' },
      { path: '/docs/integrations/github', label: 'GitHub', note: 'Account authorization and independent website verification' },
      { path: '/docs/integrations/shopify', label: 'Shopify', note: 'Coming soon: store and selected product-path context' },
      { path: '/docs/integrations/google-analytics', label: 'Google Analytics', note: 'Coming soon: page-session context' },
      { path: '/docs/integrations/google-search-console', label: 'Google Search Console', note: 'Coming soon: query, impression, and click context' },
      { path: '/docs/troubleshooting', label: 'Troubleshooting', note: 'Blocked pages and incomplete coverage' },
      { path: '/help', label: 'Help Center', note: 'URL checks, Sites, and contact' },
      { path: '/help/getting-started/analyze-a-website', label: 'Analyze a website' },
      { path: '/help/account-and-billing/free-and-pro', label: 'Free vs Pro' },
      { path: '/help/troubleshooting/check-failed-or-stuck', label: 'A check failed or is stuck' },
      { path: '/help/troubleshooting/contact-support', label: 'Contact support' },
    ],
  },
  {
    title: 'Solutions',
    links: SOLUTIONS.filter(solution => solution.href !== '/ai-builders').map(solution => ({
      path: solution.href, label: solution.title,
      note: [WEBSITE_GOALS.find(goal => goal.href === solution.href)?.question, solution.description].filter(Boolean).join(' '),
    })),
  },
  {
    title: 'For AI builders',
    links: [
      { path: '/ai-builders', label: 'For AI builders', note: 'Check your published website and verify changes after you publish' },
      ...AI_BUILDER_TOOLS.map(tool => ({ path: `/ai-builders/${tool.slug}`, label: `FixFlags for ${tool.name}`, note: tool.summary })),
      { path: '/connect-ai', label: 'FixFlags and your AI', note: 'Connect your coding agent over MCP, or copy and paste focused fix instructions' },
    ],
  },
  {
    title: 'Support',
    links: [
      { path: '/help', label: 'Help Center', note: 'Searchable guides, FAQ, and chat' },
      { path: '/privacy', label: 'Privacy' },
      { path: '/terms', label: 'Terms' },
    ],
  },
  {
    title: 'Free Tools',
    links: [
      { path: '/new', label: 'Free website checker', note: 'Check a public page and see a useful private preview before signup' },
      { path: '/tools', label: 'Free tools', note: 'All single-page checks in one place' },
      { path: '/tools/meta-preview', label: 'Meta Preview Tool', note: 'Check social preview tags on any URL' },
      { path: '/tools/placeholder-detector', label: 'Placeholder Copy Detector', note: 'Find lorem ipsum, TODOs, AI template artifacts' },
      { path: '/tools/broken-link-checker', label: 'Broken link checker', note: 'Find same-site links that return errors or do not respond' },
    ],
  },
  {
    title: 'Flag Library',
    requiresReviewedResearch: true,
    links: [
      { path: '/issues', label: 'Issues we detect', note: PUBLIC_RESEARCH_COPY.llmsLibraryNote },
    ],
  },
  {
    title: 'Website guides',
    links: [
      { path: '/resources', label: 'Resources', note: 'Website guides, comparisons, product help and updates' },
      { path: '/guides', label: 'Website guides', note: 'Practical checks, monitoring decisions, and source-backed comparisons' },
      ...WEBSITE_GUIDES.map(guide => ({ path: `/guides/${guide.slug}`, label: guide.title, note: guide.description })),
    ],
  },
  {
    title: 'Updates',
    links: [
      { path: '/blog', label: 'Blog' },
      { path: '/changelog', label: 'Changelog' },
    ],
  },
] as const
