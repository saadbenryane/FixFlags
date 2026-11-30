import { helpHrefForSurface } from '@/lib/help/contextual'
import { PRODUCT_STORY } from './product-story'

export const BRAND = {
  name: 'FixFlags',
  domain: 'fixflags.com',
  tagline: PRODUCT_STORY.headline.join(' '),
  footerDescription:
    PRODUCT_STORY.summary,
  trademarkNotice:
    'Third-party trademarks and logos belong to their respective owners. Their use does not imply affiliation with or endorsement of FixFlags.',
  category: 'Intelligent website optimization and protection.',
  oneLiner: PRODUCT_STORY.description,
  supportEmail: 'hello@fixflags.com',
  mcpServerKey: 'fixflags',
  exportPrefix: 'FixFlags Report',
  tribeBadge: PRODUCT_STORY.headline.join(' '),
} as const

export const SOCIAL_CARD = {
  headline: PRODUCT_STORY.headline,
  description: PRODUCT_STORY.summary,
  label: PRODUCT_STORY.loop.map(step => `${step}.`).join(' '),
  imageAlt: `${PRODUCT_STORY.headline.join(' ')} ${PRODUCT_STORY.summary} Orange glass FixFlags mark on a warm studio background.`,
} as const

export const SITE_URL =
  process.env.NEXT_PUBLIC_APP_URL?.trim() || 'https://fixflags.com'

export const OUTPUT_LABELS = {
  whatYouGet: 'Sample output',
  fixPrompt: 'Fix instructions',
  seeFullSample: 'See full sample report',
  nextStep: 'Paste the instructions where you built your website. Publish the update, then check again.',
} as const

export const URL_PLACEHOLDER = 'https://yoursite.com'

const WEBSITE_CHECK_HANDOFF = {
  heading: 'Check more of your website',
  description: 'Find broken pages, slow loading, and more. Get fix instructions you can copy and paste.',
} as const

export const TOOLS = {
  metaPreview: {
    badge: 'Free Tool',
    heading: 'Link preview checker',
    subhead:
      'See how your page looks when shared. Check its image, title, and description before you post the link.',
    ctaCheck: 'Check preview',
    ctaAudit: PRODUCT_STORY.action,
    socialPreviewHeading: 'Social Preview',
    metaTagsHeading: 'Page details',
    metaFieldLabels: {
      title: 'Title',
      description: 'Description',
      ogTitle: 'og:title',
      ogDescription: 'og:description',
      ogImage: 'og:image',
      twitterCard: 'twitter:card',
      twitterImage: 'twitter:image',
      favicon: 'Favicon',
    },
    missing: 'Missing',
    canonicalPresent: 'Canonical',
    canonicalMissing: 'No canonical',
    robotsPresent: 'Robots meta',
    robotsMissing: 'No robots meta',
    auditHeading: WEBSITE_CHECK_HANDOFF.heading,
    auditSubhead: WEBSITE_CHECK_HANDOFF.description,
  },
  placeholderDetector: {
    badge: 'Free Tool',
    heading: 'Placeholder copy detector',
    subhead:
      'Find placeholder text and unfinished copy before you share your website.',
    ctaScan: 'Scan page',
    noIssuesIconAria: 'Clean page',
    noIssuesHeading: 'No placeholder content found',
    noIssuesSubhead:
      'We didn’t find any of the unfinished text this tool looks for. Use the full website check to look for other problems.',
    issuesFound: '{count} match{plural} found',
    moreMatches: 'The page contains more matches than this tool can show.',
    typeLabels: {
      placeholder: 'Placeholder',
      'template-copy': 'Template Copy',
      'ai-builder': 'Leftover generated text',
      'template-token': 'Template Token',
      'social-proof': 'Social proof',
    },
    auditHeading: WEBSITE_CHECK_HANDOFF.heading,
    auditSubhead: WEBSITE_CHECK_HANDOFF.description,
  },
  brokenLinks: {
    badge: 'Free Tool',
    heading: 'Broken link checker',
    subhead: 'See which links on a page open, return errors or couldn’t be confirmed.',
    ctaScan: 'Check links',
    loading: 'Checking links...',
    clearHeading: 'No broken links found',
    clearSubhead: 'Every checked link opened. Use the full website check for buttons, forms and other pages.',
    brokenHeading: (count: number) => `${count} broken link${count === 1 ? '' : 's'}`,
    unverifiedHeading: (count: number) => `${count} link${count === 1 ? '' : 's'} couldn’t be confirmed`,
    unverifiedBody: 'Sign-in, access limits and missing responses can prevent confirmation.',
    browserOnly: (count: number) => `${count} email link${count === 1 ? ' was' : 's were'} left unchecked because ${count === 1 ? 'it requires' : 'they require'} a browser.`,
    summary: (checked: number, skipped: number) => skipped > 0 ? `Checked the first ${checked} links on this page. ${skipped} more were not checked.` : `Checked ${checked} links on this page.`,
    noLinks: 'We didn’t find page links this tool can check.',
    status: (status: number | null) => status === null ? 'Didn’t respond' : `Returned ${status}`,
    linkText: (text: string) => text ? `Link text: ${text}` : 'No link text',
  },
  shared: {
    auditHeading: WEBSITE_CHECK_HANDOFF.heading,
    auditSubhead: WEBSITE_CHECK_HANDOFF.description,
    ctaAudit: PRODUCT_STORY.action,
  },
} as const

/** User-facing score explanation. Must match lib/audit/scoring.ts. */
export const SCORE_HELP = {
  diagnostic:
    'An issue-weighted summary of this Review. It is not a prediction of conversion or revenue.',
  short:
    'An issue-weighted summary of this Review. It is not a prediction of conversion or revenue. Each rubric starts at 100 and drops with the number and severity of unresolved Flags across Message, Experience, and Reach.',
  detail:
    'An issue-weighted summary of this Review. It is not a prediction of conversion or revenue. Each rubric starts at 100. Critical Flags subtract more than Important, which subtract more than Polish. The overall score weights Experience highest, then Message, then Reach. Experience may also blend in PageSpeed when available.',
  comparableLabel: "On last Review's Flags",
  comparableHelp:
    'Same scoring formula, only on Flags this recheck already knew. New observations stay in the full score.',
  /** Canonical deep link via lib/help contextual surfaces */
  faqHref: helpHrefForSurface('score_help'),
} as const

/** Help Center chrome. Article bodies live in lib/help/catalog.ts. */
export const HELP_CENTER = {
  label: 'Help Center',
  title: 'How can we help?',
  subhead: 'Help with your first check, fixing problems, monitoring, and your account.',
  searchPlaceholder: 'Search help and docs…',
  categoriesHeading: 'Browse by topic',
  popularHeading: 'Popular articles',
  noResults: 'No articles match that search. Try another phrase or open chat.',
  stillStuck: 'Still stuck?',
  openChatCta: 'Open chat',
  emailCta: 'Email us',
  relatedHeading: 'Related articles',
  backToHelp: 'Back to Help Center',
  mcpGuideCta: 'Open the purchase path guide',
  askSupportCta: 'Ask support',
  viewHelpCta: 'View help article',
} as const

/** Live chat widget + welcome SYSTEM message (must match lib/help/sla.ts). */
export const SUPPORT_CHAT = {
  title: 'Chat with FixFlags',
  subtitle: 'We typically reply within a few hours',
  emptyState: 'Ask us anything about FixFlags, a walk, or getting started.',
  startError: 'Could not start chat. Try again in a moment.',
  welcomeMessage:
    "You're chatting with the FixFlags team. We typically reply within a few hours.",
  prefillPrefix: 'I need help with:',
  ariaOpen: 'Open live chat',
  ariaClose: 'Close chat',
  ariaDialog: 'Live chat with FixFlags',
  messageLabel: 'Support message',
  messagePlaceholder: 'Type a message…',
  sendLabel: 'Send message',
  readError: 'Could not load the latest messages.',
  retryMessages: 'Try loading messages again',
  loadingMessages: 'Loading messages…',
} as const

export function severityLabel(severity: string): string {
  const map: Record<string, string> = {
    CRITICAL: 'Critical Flag',
    IMPORTANT: 'Important Flag',
    POLISH: 'Polish Flag',
  }
  return map[severity] ?? severity
}

export function rubricLabel(name: string): string {
  const map: Record<string, string> = {
    MESSAGE: 'Message',
    EXPERIENCE: 'Experience',
    REACH: 'Reach',
  }
  return map[name] ?? name
}

export function rubricDescription(name: string): string {
  const map: Record<string, string> = {
    MESSAGE:
      'Does the page make sense and feel credible? Copy, headline, positioning, audience, benefits, social proof, and trust signals.',
    EXPERIENCE:
      'Does the page work well for users? Design, layout, mobile, accessibility, speed, visual consistency, and failed interactions.',
    REACH:
      'Can people find, share, and measure it? SEO, metadata, share previews, analytics, and conversion tracking.',
  }
  return map[name] ?? ''
}

export function impactTagLabel(tag: string | null | undefined): string | null {
  if (!tag) return null
  const map: Record<string, string> = {
    CONVERSION: 'Conversion',
    REVENUE: 'Revenue',
    TRUST: 'Trust',
    MEASUREMENT: 'Measurement',
    SHARING: 'Sharing',
    SEO: 'SEO',
    ACCESSIBILITY: 'Accessibility',
  }
  return map[tag] ?? tag
}
