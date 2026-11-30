import { BRAND, SITE_URL } from './copy/brand'
import { faqEntryAnchor, type FaqEntry } from './copy/faq'
import { getDocsPage, type DocsPageDefinition } from '@/lib/docs/catalog'
import type { HelpArticle, HelpCategory } from '@/lib/help/types'
import { helpArticlePath } from '@/lib/help/types'

const ORG_ID = `${SITE_URL}/#organization`
const WEBSITE_ID = `${SITE_URL}/#website`
const APP_ID = `${SITE_URL}/#software`

export function organizationSchema() {
  return {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: BRAND.name,
    url: SITE_URL,
    logo: `${SITE_URL}/brand/logo-mark-transparent.png`,
    description: BRAND.oneLiner,
    email: BRAND.supportEmail,
  }
}

export function webSiteSchema() {
  return {
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    name: BRAND.name,
    url: SITE_URL,
    publisher: { '@id': ORG_ID },
  }
}

export function softwareApplicationSchema() {
  return {
    '@type': 'SoftwareApplication',
    '@id': APP_ID,
    name: BRAND.name,
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: BRAND.category,
    operatingSystem: 'Web',
    description: BRAND.oneLiner,
    url: SITE_URL,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
  }
}

export function marketingGraphSchema() {
  return {
    '@context': 'https://schema.org',
    '@graph': [organizationSchema(), webSiteSchema(), softwareApplicationSchema()],
  }
}

function absoluteMarketingUrl(href: string) {
  if (/^https?:\/\//i.test(href)) return href
  return `${SITE_URL}${href}`
}

export function faqPageSchema(
  items: ReadonlyArray<FaqEntry>,
  options: { path: string; name?: string }
) {
  const pageUrl = `${SITE_URL}${options.path}`
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${pageUrl}#faq`,
    url: pageUrl,
    name: options.name ?? 'Frequently asked questions',
    inLanguage: 'en',
    isPartOf: { '@id': WEBSITE_ID },
    publisher: { '@id': ORG_ID },
    mainEntity: items.map((item) => {
      const anchor = faqEntryAnchor(item.question)
      const answerText = item.learnMore
        ? `${item.answer} ${item.learnMore.label}: ${absoluteMarketingUrl(item.learnMore.href)}`
        : item.answer
      return {
        '@type': 'Question',
        '@id': `${pageUrl}#${anchor}`,
        name: item.question,
        url: `${pageUrl}#${anchor}`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: answerText,
        },
      }
    }),
  }
}

export function docsStructuredData(page: DocsPageDefinition) {
  const url = `${SITE_URL}${page.path}`
  const parent = page.parentKey ? getDocsPage(page.parentKey) : null
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbListSchema([
        { name: 'Docs', item: `${SITE_URL}/docs` },
        ...(parent ? [{ name: parent.title, item: `${SITE_URL}${parent.path}` }] : []),
        ...(page.path === '/docs' ? [] : [{ name: page.title, item: url }]),
      ]),
      {
        '@type': 'TechArticle',
        headline: page.title,
        description: page.description,
        url,
        isPartOf: { '@type': 'WebSite', name: BRAND.name, url: SITE_URL },
        publisher: { '@id': ORG_ID },
      },
    ],
  }
}

function breadcrumbListSchema(items: ReadonlyArray<{ name: string; item: string }>) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((entry, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: entry.name,
      item: entry.item,
    })),
  }
}

export function helpArticleStructuredData(article: HelpArticle, category: HelpCategory) {
  const url = `${SITE_URL}${helpArticlePath(article.categoryId, article.slug)}`
  const graph: Record<string, unknown>[] = [
    breadcrumbListSchema([
      { name: 'Help Center', item: `${SITE_URL}/help` },
      { name: category.title, item: `${SITE_URL}/help/${category.id}` },
      { name: article.title, item: url },
    ]),
    {
      '@type': 'TechArticle',
      headline: article.title,
      description: article.excerpt,
      url,
      ...(article.updatedAt ? { dateModified: article.updatedAt } : {}),
      isPartOf: { '@type': 'WebSite', name: BRAND.name, url: SITE_URL },
      publisher: { '@id': ORG_ID },
    },
  ]

  const howTo = howToSchemaFromArticle(article, url)
  if (howTo) graph.push(howTo)

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  }
}

export function helpCategoryStructuredData(category: HelpCategory) {
  const url = `${SITE_URL}/help/${category.id}`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbListSchema([
        { name: 'Help Center', item: `${SITE_URL}/help` },
        { name: category.title, item: url },
      ]),
      {
        '@type': 'CollectionPage',
        name: category.title,
        description: category.description,
        url,
        isPartOf: { '@type': 'WebSite', name: BRAND.name, url: SITE_URL },
      },
    ],
  }
}

function howToSchemaFromArticle(article: HelpArticle, url: string) {
  const stepBlocks = article.body.filter(
    (block): block is { type: 'ol'; items: readonly string[] } | { type: 'steps'; items: readonly string[] } =>
      block.type === 'ol' || block.type === 'steps'
  )
  if (stepBlocks.length === 0) return null

  const steps = stepBlocks.flatMap((block) => block.items)
  if (steps.length === 0) return null

  return {
    '@type': 'HowTo',
    name: article.title,
    description: article.excerpt,
    url,
    step: steps.map((text, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      text,
    })),
  }
}

export function issuePageSchema(input: {
  checkId: string
  title: string
  description: string
  rubric: string
  siteCount: number
  occurrenceCount: number
  path: string
  research?: {
    windowStart: string
    windowEnd: string
    reviewedAt: string
    sampleSiteCount: number
    methodology: string
    limitations: string[]
  }
}) {
  const url = `${SITE_URL}${input.path}`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbListSchema([
        { name: 'Flag Library', item: `${SITE_URL}/issues` },
        { name: input.title, item: url },
      ]),
      {
        '@type': 'Article',
        '@id': `${url}#article`,
        headline: input.title,
        description: input.description,
        url,
        about: {
          '@type': 'Thing',
          name: input.checkId,
          description: input.rubric,
        },
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORG_ID },
        ...(input.research ? { dateModified: input.research.reviewedAt } : {}),
      },
      {
        '@type': 'Dataset',
        '@id': `${url}#dataset`,
        name: `${input.title} frequency data`,
        description: `Observed across ${input.siteCount} audited sites (${input.occurrenceCount} occurrences).`,
        url,
        creator: { '@id': ORG_ID },
        measurementTechnique: input.research?.methodology ?? 'FixFlags automated product audit',
        ...(input.research ? {
          temporalCoverage: `${input.research.windowStart}/${input.research.windowEnd}`,
          abstract: input.research.limitations.join(' '),
        } : {}),
        variableMeasured: [
          {
            '@type': 'PropertyValue',
            name: 'siteCount',
            value: input.siteCount,
          },
          {
            '@type': 'PropertyValue',
            name: 'occurrenceCount',
            value: input.occurrenceCount,
          },
          ...(input.research ? [{ '@type': 'PropertyValue', name: 'sampleSiteCount', value: input.research.sampleSiteCount }] : []),
        ],
      },
    ],
  }
}

export function helpHubStructuredData(
  categories: ReadonlyArray<{ id: string; title: string; description: string }>
) {
  const url = `${SITE_URL}/help`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbListSchema([{ name: 'Help Center', item: url }]),
      {
        '@type': 'CollectionPage',
        name: 'Help Center',
        description: 'Billing, account, failed checks, privacy, and contact support.',
        url,
        isPartOf: { '@type': 'WebSite', name: BRAND.name, url: SITE_URL },
      },
      {
        '@type': 'ItemList',
        itemListElement: categories.map((category, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: category.title,
          description: category.description,
          url: `${SITE_URL}/help/${category.id}`,
        })),
      },
    ],
  }
}

export function issueIndexStructuredData(
  issues: ReadonlyArray<{ checkId: string; title: string }>
) {
  const url = `${SITE_URL}/issues`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbListSchema([{ name: 'Flag Library', item: url }]),
      {
        '@type': 'CollectionPage',
        name: 'Flag Library',
        description: 'Real Flags from checked sites with frequency, examples, and fixes.',
        url,
        isPartOf: { '@type': 'WebSite', name: BRAND.name, url: SITE_URL },
      },
      {
        '@type': 'ItemList',
        itemListElement: issues.map((issue, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: issue.title,
          url: `${SITE_URL}/issues/${issue.checkId}`,
        })),
      },
    ],
  }
}

export function blogPostingSchema(post: {
  slug: string
  title: string
  excerpt: string
  date: string
  updatedAt?: string
  publishedAt?: string
  cover?: { src: string; width: number; height: number }
}) {
  const url = `${SITE_URL}/blog/${post.slug}`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbListSchema([
        { name: 'Blog', item: `${SITE_URL}/blog` },
        { name: post.title, item: url },
      ]),
      {
        '@type': 'BlogPosting',
        headline: post.title,
        description: post.excerpt,
        url,
        datePublished: post.publishedAt ?? post.date,
        ...(post.updatedAt ? { dateModified: post.updatedAt } : {}),
        ...(post.cover ? { image: { '@type': 'ImageObject', url: `${SITE_URL}${post.cover.src}`, width: post.cover.width, height: post.cover.height } } : {}),
        author: { '@id': ORG_ID },
        publisher: { '@id': ORG_ID },
        isPartOf: { '@type': 'Blog', name: `${BRAND.name} Blog`, url: `${SITE_URL}/blog` },
      },
    ],
  }
}

export function toolPageStructuredData(input: {
  path: string
  name: string
  description: string
}) {
  const url = `${SITE_URL}${input.path}`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbListSchema([
        { name: 'Free Tools', item: `${SITE_URL}/tools/meta-preview` },
        { name: input.name, item: url },
      ]),
      {
        '@type': 'WebApplication',
        name: input.name,
        description: input.description,
        url,
        applicationCategory: 'BusinessApplication',
    applicationSubCategory: BRAND.category,
        operatingSystem: 'Web',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        provider: { '@id': ORG_ID },
      },
    ],
  }
}

export function publicReportStructuredData(input: {
  reportId: string
  reviewedUrl: string
  title: string
  description: string
}) {
  const url = `${SITE_URL}/report/${input.reportId}`
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: input.title,
    description: input.description,
    url,
    about: {
      '@type': 'WebSite',
      url: input.reviewedUrl,
    },
    isPartOf: { '@id': WEBSITE_ID },
    publisher: { '@id': ORG_ID },
  }
}
