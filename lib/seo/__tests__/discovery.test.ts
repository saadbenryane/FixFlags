import { WEBSITE_GUIDES, guideReviewedAt } from '@/lib/marketing/copy/guides'
import { AI_BUILDER_TOOLS } from '@/lib/marketing/copy/ai-builders'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import robots from '@/app/robots'
import { buildPublicSitemap as sitemap } from '@/app/sitemap.xml/entries'
import { GET as getSitemap } from '@/app/sitemap.xml/route'
import { dynamic, GET } from '@/app/llms.txt/route'
import configureNext from '@/next.config'
import { PHASE_TEST } from 'next/constants'
import { getIndexableIssueCheckIds } from '@/lib/graph/queries'
import { BLOG_POSTS, BRAND, SITE_URL } from '@/lib/marketing/copy-barrel'
import { buildLlmsTxt } from '@/lib/marketing/llms-txt'
import { INDEXABLE_ROUTES, LLMS_SECTIONS } from '@/lib/marketing/seo-routes'
import { marketingGraphSchema } from '@/lib/marketing/structured-data'
import { HELP_ARTICLES, HELP_CATEGORIES } from '@/lib/help/catalog'
import { helpArticlePath } from '@/lib/help/types'
import { DOCS_PAGES } from '@/lib/docs/catalog'
import { docsMarkdownPath } from '@/lib/docs/markdown-path'

vi.mock('@/lib/graph/queries', () => ({ getIndexableIssueCheckIds: vi.fn() }))

const baseUrl = SITE_URL.replace(/\/$/, '')
const nextConfig = configureNext(PHASE_TEST)
const issue = {
  checkId: 'missing-alt-text',
  siteCount: 20,
  reviewedAt: new Date('2026-10-01T12:00:00Z'),
}

describe('technical discovery', () => {
  it('discovers every published guide with its reviewed modification date', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    try {
      const entries = await sitemap()
      for (const guide of WEBSITE_GUIDES) {
        expect(entries).toContainEqual(expect.objectContaining({ url: `${baseUrl}/guides/${guide.slug}`, lastModified: new Date(guideReviewedAt(guide)) }))
        expect(buildLlmsTxt()).toContain(`](${baseUrl}/guides/${guide.slug})`)
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
  beforeEach(() => {
    vi.mocked(getIndexableIssueCheckIds).mockResolvedValue([issue])
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('allows public search discovery and excludes tenant and account flows for every crawler group', () => {
    const policy = robots()
    const rules = Array.isArray(policy.rules) ? policy.rules : [policy.rules]
    const agents = rules.flatMap((rule) => rule.userAgent)
    expect(agents).toEqual(expect.arrayContaining([
      '*', 'OAI-SearchBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot',
    ]))
    for (const rule of rules) {
      if (rule.disallow === '/') {
        expect(rule.allow).toBeUndefined()
        continue
      }
      expect(rule.allow).toBe('/')
      expect(rule.disallow).toEqual(expect.arrayContaining([
        '/api', '/admin', '/dashboard', '/sites', '/products', '/settings',
        '/sign-in', '/two-factor', '/cli', '/onboarding', '/shopify', '/integrations/connect',
      ]))
      for (const route of INDEXABLE_ROUTES) {
        expect((rule.disallow as string[]).some((prefix) => route.path.startsWith(prefix)), route.path).toBe(false)
      }
    }
    expect(policy.sitemap).toBe(`${baseUrl}/sitemap.xml`)
  })

  it('keeps training restrictions independent from AI search and user retrieval', () => {
    const policy = robots()
    const rules = Array.isArray(policy.rules) ? policy.rules : [policy.rules]
    for (const agent of ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended', 'Applebot-Extended']) {
      expect(rules.find(rule => rule.userAgent === agent), agent).toEqual({ userAgent: agent, disallow: '/' })
    }
    for (const agent of ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot']) {
      expect(rules.find(rule => rule.userAgent === agent), agent).toMatchObject({ allow: '/' })
    }
  })

  it('describes the shipped product and links to published content in llms.txt', () => {
    const text = buildLlmsTxt()
    expect(text.startsWith(`# ${BRAND.name}\n\n> ${BRAND.oneLiner}\n`)).toBe(true)
    for (const section of LLMS_SECTIONS) {
      for (const link of section.links) {
        if (section.requiresReviewedResearch) expect(text).not.toContain(`](${baseUrl}${link.path})`)
        else expect(text).toContain(`](${baseUrl}${link.path})`)
      }
    }
    expect(text).toContain(`](${baseUrl}/blog)`)
    expect(text).toContain(`](${baseUrl}/changelog)`)
    for (const post of BLOG_POSTS) {
      expect(text).toContain(`[${post.title}](${baseUrl}/blog/${post.slug}): ${post.excerpt}`)
    }
  })

  it('keeps the AI discovery index limited to canonical public destinations', () => {
    const publicPaths = new Set([
      ...INDEXABLE_ROUTES.map((route) => route.path),
      ...HELP_CATEGORIES.map((category) => `/help/${category.id}`),
      ...HELP_ARTICLES.map((article) => helpArticlePath(article.categoryId, article.slug)),
      ...BLOG_POSTS.map((post) => `/blog/${post.slug}`),
      ...WEBSITE_GUIDES.map(guide => `/guides/${guide.slug}`),
      ...AI_BUILDER_TOOLS.map(tool => `/ai-builders/${tool.slug}`),
      ...DOCS_PAGES.map(page => docsMarkdownPath(page.path)),
      '/llms-full.txt', '/.well-known/mcp.json', '/api/mcp',
      '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server',
    ])
    const links = [...buildLlmsTxt().matchAll(/\]\(([^)]+)\)/g)]
    expect(links.length).toBeGreaterThan(0)
    for (const [, href] of links) {
      const url = new URL(href)
      expect(url.origin).toBe(new URL(baseUrl).origin)
      expect(publicPaths.has(url.pathname), href).toBe(true)
      expect(url.search).toBe('')
    }
  })

  it('serves current reviewed research in a noncached plain-text discovery index', async () => {
    const response = await GET()
    expect(dynamic).toBe('force-dynamic')
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.text()).toBe(buildLlmsTxt([issue.checkId]))
  })

  it('serves current sitemap XML with no-store and removes research on the next request', async () => {
    const approved = await getSitemap()
    expect(approved.status).toBe(200)
    expect(approved.headers.get('content-type')).toBe('application/xml; charset=utf-8')
    expect(approved.headers.get('cache-control')).toBe('no-store')
    expect(await approved.text()).toContain(
      `<loc>${baseUrl}/issues/${issue.checkId}</loc>\n<lastmod>${issue.reviewedAt.toISOString()}</lastmod>`)
    vi.mocked(getIndexableIssueCheckIds).mockResolvedValue([])
    const withdrawn = await getSitemap()
    expect(withdrawn.headers.get('cache-control')).toBe('no-store')
    const xml = await withdrawn.text()
    expect(xml).not.toContain(`<loc>${baseUrl}/issues`)
    expect(xml).toContain(`<loc>${baseUrl}/docs</loc>`)
  })

  it('bounds reviewed issue links and leaves the library index available for the rest', () => {
    const checks = Array.from({ length: 21 }, (_, index) => `reviewed-check-${index}`)
    const text = buildLlmsTxt(checks)
    expect(text).toContain(`](${baseUrl}/issues)`)
    expect(text.match(/\/issues\/reviewed-check-/g)).toHaveLength(20)
    expect(text).not.toContain('/issues/reviewed-check-20)')
  })

  it('withholds unavailable or withdrawn research on the next request and preserves other public resources', async () => {
    const approved = await GET()
    const approvedText = await approved.text()
    expect(approvedText).toContain(`](${baseUrl}/issues)`)
    expect(approvedText).toContain(`](${baseUrl}/issues/${issue.checkId})`)
    vi.mocked(getIndexableIssueCheckIds).mockResolvedValue([])
    const withdrawn = await GET()
    const text = await withdrawn.text()
    expect(text).not.toContain(`](${baseUrl}/issues)`)
    expect(text).not.toContain(`](${baseUrl}/issues/${issue.checkId})`)
    expect(text).toContain(`](${baseUrl}/docs)`)
    expect(text).toContain(`](${baseUrl}/tools/meta-preview)`)
    vi.mocked(getIndexableIssueCheckIds).mockRejectedValue(new Error('private database detail'))
    const unavailable = await GET()
    expect(unavailable.status).toBe(200)
    expect(await unavailable.text()).toBe(buildLlmsTxt())
  })

  it('lists canonical marketing, help, blog, and eligible issue URLs without duplicates', async () => {
    const entries = await sitemap()
    const urls = entries.map((entry) => entry.url)
    expect(new Set(urls).size).toBe(urls.length)
    for (const route of INDEXABLE_ROUTES) {
      expect(urls).toContain(route.path === '/' ? baseUrl : `${baseUrl}${route.path}`)
    }
    for (const article of HELP_ARTICLES) {
      expect(urls).toContain(`${baseUrl}${helpArticlePath(article.categoryId, article.slug)}`)
    }
    for (const post of BLOG_POSTS) {
      expect(entries.find((entry) => entry.url.endsWith(`/blog/${post.slug}`))?.lastModified)
        .toEqual(new Date(post.updatedAt ?? post.publishedAt ?? post.date))
    }
    expect(entries.find((entry) => entry.url.endsWith(`/issues/${issue.checkId}`))?.lastModified)
      .toEqual(issue.reviewedAt)
    expect(entries.find((entry) => entry.url.endsWith('/issues'))?.lastModified).toEqual(issue.reviewedAt)
  })

  it('keeps an empty Flag Library out of the sitemap without hiding public guides', async () => {
    vi.mocked(getIndexableIssueCheckIds).mockResolvedValue([])
    const urls = (await sitemap()).map(entry => entry.url)
    expect(urls).not.toContain(`${baseUrl}/issues`)
    for (const path of ['/coverage', '/security', '/guides']) expect(urls).toContain(`${baseUrl}${path}`)
  })

  it('does not advertise a new content update when only the request time changes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-11T00:00:00Z'))
    const first = await sitemap()
    vi.setSystemTime(new Date('2026-10-12T00:00:00Z'))
    expect(await sitemap()).toEqual(first)
    expect(first.find((entry) => entry.url === baseUrl)?.lastModified).toBeUndefined()
  })

  it('still publishes the public sitemap when optional issue discovery is unavailable', async () => {
    vi.mocked(getIndexableIssueCheckIds).mockRejectedValue(new Error('Database unavailable'))
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const entries = await sitemap()
    expect(entries.some((entry) => entry.url === baseUrl)).toBe(true)
    expect(entries.some((entry) => entry.url.endsWith('/pricing'))).toBe(true)
    expect(entries.some((entry) => entry.url.includes('/issues/'))).toBe(false)
    expect(warning).toHaveBeenCalled()
  })

  it('publishes a connected organization, website, and software graph with a resolvable logo', async () => {
    const graph = marketingGraphSchema()
    expect(graph['@context']).toBe('https://schema.org')
    const organization = graph['@graph'].find((node) => node['@type'] === 'Organization')!
    expect(graph['@graph']).toEqual(expect.arrayContaining([
      expect.objectContaining({ '@type': 'WebSite', publisher: { '@id': organization['@id'] } }),
      expect.objectContaining({ '@type': 'SoftwareApplication', url: SITE_URL }),
    ]))
    expect('logo' in organization).toBe(true)
    const logoPath = new URL((organization as { logo: string }).logo).pathname
    const redirects = await nextConfig.redirects!()
    const redirect = redirects.find((rule) => rule.source === logoPath)
    const publicAsset = redirect?.destination ?? logoPath
    expect(existsSync(resolve('public', publicAsset.slice(1)))).toBe(true)
  })

  it.each([
    ['/samples', '/how-it-works#sample'],
    ['/samples/details', '/how-it-works#sample'],
    ['/examples', '/how-it-works#sample'],
    ['/use-cases', '/ai-builders'],
    ['/integrations', '/docs/integrations'],
    ['/roast', '/'],
    ['/request-demo', '/waitlist'],
    ['/faq', '/help#faq'],
    ['/help/mcp', '/docs/mcp'],
  ])('permanently redirects retired %s to %s and keeps it out of discovery', async (source, destination) => {
    const redirects = await nextConfig.redirects!()
    expect(redirects.find((rule) => rule.source === source)).toMatchObject({ destination, permanent: true })
    expect(INDEXABLE_ROUTES.some((route) => route.path === source)).toBe(false)
    expect(LLMS_SECTIONS.flatMap((section) => section.links).some((link) => link.path === source)).toBe(false)
    expect(existsSync(resolve('app/(marketing)', source.slice(1), 'page.tsx'))).toBe(false)
  })
})
