#!/usr/bin/env node
/**
 * Verify indexable marketing routes use approved metadata helpers.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()

const ROUTE_TO_PAGE = {
  '/': 'app/(marketing)/page.tsx',
  '/connect-ai': 'app/(marketing)/connect-ai/page.tsx',
  '/waitlist': 'app/(marketing)/waitlist/page.tsx',
  '/coverage': 'app/(marketing)/coverage/page.tsx',
  '/security': 'app/(marketing)/security/page.tsx',
  '/docs/fix-with-ai': 'app/(docs)/docs/[slug]/page.tsx',
  '/docs/mcp': 'app/(docs)/docs/[slug]/page.tsx',
  '/how-it-works': 'app/(marketing)/how-it-works/page.tsx',
  '/ai-builders': 'app/(marketing)/ai-builders/page.tsx',
  '/for-agencies': 'app/(marketing)/for-agencies/page.tsx',
  '/compare': 'app/(marketing)/compare/page.tsx',
  '/new': 'app/(marketing)/new/page.tsx',
  '/solutions': 'app/(marketing)/solutions/page.tsx',
  '/resources': 'app/(marketing)/resources/page.tsx',
  '/product/search-readiness': 'app/(marketing)/product/[capability]/page.tsx',
  '/product/conversion': 'app/(marketing)/product/[capability]/page.tsx',
  '/product/website-monitoring': 'app/(marketing)/product/[capability]/page.tsx',
  '/solutions/paid-traffic': 'app/(marketing)/solutions/[segment]/page.tsx',
  '/solutions/ecommerce': 'app/(marketing)/solutions/[segment]/page.tsx',
  '/solutions/services': 'app/(marketing)/solutions/[segment]/page.tsx',
  '/solutions/bookings': 'app/(marketing)/solutions/[segment]/page.tsx',
  '/solutions/saas': 'app/(marketing)/solutions/[segment]/page.tsx',
  '/tools': 'app/(marketing)/tools/page.tsx',
  '/pricing': 'app/(marketing)/pricing/page.tsx',
  '/help': 'app/(marketing)/help/page.tsx',
  '/docs': 'app/(docs)/docs/page.tsx',
  '/docs/getting-started': 'app/(docs)/docs/[slug]/page.tsx',
  '/docs/site-care': 'app/(docs)/docs/[slug]/page.tsx',
  '/docs/troubleshooting': 'app/(docs)/docs/[slug]/page.tsx',
  '/docs/integrations': 'app/(docs)/docs/integrations/page.tsx',
  '/docs/integrations/github': 'app/(docs)/docs/integrations/[integration]/page.tsx',
  '/docs/integrations/shopify': 'app/(docs)/docs/integrations/[integration]/page.tsx',
  '/docs/integrations/google-analytics': 'app/(docs)/docs/integrations/[integration]/page.tsx',
  '/docs/integrations/google-search-console': 'app/(docs)/docs/integrations/[integration]/page.tsx',
  '/changelog': 'app/(marketing)/changelog/page.tsx',
  '/blog': 'app/(marketing)/blog/page.tsx',
  '/guides': 'app/(marketing)/guides/page.tsx',
  '/privacy': 'app/(marketing)/privacy/page.tsx',
  '/terms': 'app/(marketing)/terms/page.tsx',
  '/tools/meta-preview': 'app/(marketing)/tools/meta-preview/page.tsx',
  '/tools/placeholder-detector': 'app/(marketing)/tools/placeholder-detector/page.tsx',
  '/tools/broken-link-checker': 'app/(marketing)/tools/broken-link-checker/page.tsx',
  '/issues': 'app/(marketing)/issues/page.tsx',
}

const APPROVED_METADATA_HELPERS = [
  'buildPageMetadata',
  'buildDocsMetadata',
  'buildIndexableMetadata',
]

const routesSource = readFileSync(join(ROOT, 'lib/marketing/seo-routes.ts'), 'utf8')
const indexableBlock = routesSource.match(
  /export const INDEXABLE_ROUTES[^[]*\[([\s\S]*?)\] as const/
)
if (!indexableBlock) {
  console.error('metadata-route-guard failed: could not parse INDEXABLE_ROUTES')
  process.exit(1)
}
const indexablePaths = [...indexableBlock[1].matchAll(/path:\s*'([^']+)'/g)].map((match) => match[1])

const errors = []

for (const path of indexablePaths) {
  const relativePath = ROUTE_TO_PAGE[path]
  if (!relativePath) {
    errors.push(`No page mapping for indexable route "${path}"`)
    continue
  }

  const absolutePath = join(ROOT, relativePath)
  if (!existsSync(absolutePath)) {
    errors.push(`Missing page file for "${path}": ${relativePath}`)
    continue
  }

  const source = readFileSync(absolutePath, 'utf8')
  const usesApprovedHelper = APPROVED_METADATA_HELPERS.some((helper) => source.includes(helper))
  if (!usesApprovedHelper) {
    errors.push(`${relativePath} (${path}) does not use an approved metadata helper`)
  }
}

if (errors.length) {
  console.error('metadata-route-guard failed:\n')
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}

console.log(`metadata-route-guard passed (${indexablePaths.length} indexable routes).`)
