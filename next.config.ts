import type { NextConfig } from 'next'
import { PHASE_PRODUCTION_BUILD } from 'next/constants'
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

function localGitSha(): string | undefined {
  try {
    const sha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim()
    return sha || undefined
  } catch {
    return undefined
  }
}

// OAuth provider availability is resolved at runtime via GET /api/auth/providers
// (see hooks/useOAuthProviders), not baked in at build time. Build-time gating
// kept the buttons hidden in production because the OAuth credentials aren't
// present at `next build`, only as runtime env on the deployed service.

const distDir = process.env.NEXT_DIST_DIR ?? '.next'

function buildTypeScriptConfig() {
  const base = join(__dirname, 'tsconfig.json')
  const project = JSON.parse(readFileSync(base, 'utf8')) as { include: string[]; exclude: string[] }
  const file = join(distDir, 'cache', 'tsconfig.json')
  const absoluteFile = join(__dirname, file)
  const inProject = (pattern: string) => join(__dirname, pattern)

  // next-env.d.ts is shared with the editor and can point at another build.
  // Load Next's ambient types and only this build's generated routes directly.
  const config = JSON.stringify({
    extends: base,
    compilerOptions: { types: ['node', 'next', 'next/image-types/global'] },
    include: [...project.include.filter(pattern => !pattern.startsWith('.next') && pattern !== 'next-env.d.ts'),
      join(distDir, 'types', '**/*.ts')].map(inProject),
    exclude: [...project.exclude, 'next-env.d.ts'].map(inProject),
  }, null, 2)

  mkdirSync(dirname(absoluteFile), { recursive: true })
  writeFileSync(absoluteFile, config)
  return file
}

const nextConfig: NextConfig = {
  // Repository guidance is maintained canonically in AGENTS.md.
  agentRules: false,
  env: {
    GIT_COMMIT_SHA:
      process.env.GIT_COMMIT_SHA ||
      process.env.RAILWAY_GIT_COMMIT_SHA ||
      localGitSha() ||
      '',
  },
  // Lets concurrent verification use an isolated output directory without
  // racing a developer's active `.next` process.
  distDir,
  output: 'standalone',
  // Local captures and integrity media are runtime data, outside the package.
  outputFileTracingExcludes: {
    '/*': ['./.data/**/*'],
  },
  // Sharp loads its platform libvips payload dynamically, so Next's static
  // tracer cannot discover the native files from imports alone.
  outputFileTracingIncludes: {
    '/*': ['node_modules/@img/sharp-libvips-*/**/*'],
  },
  poweredByHeader: false,
  allowedDevOrigins: [
    '127.0.0.1',
    ...(process.env.FIXFLAGS_DEV_ORIGIN ? [process.env.FIXFLAGS_DEV_ORIGIN] : []),
  ],
  turbopack: {
    root: __dirname,
  },
  async redirects() {
    return [
      {
        source: '/icon',
        destination: '/icon-512.png',
        permanent: true,
      },
      {
        source: '/help/mcp',
        destination: '/docs/mcp',
        permanent: true,
      },
      // Retired page addresses keep working for bookmarks, backlinks and old emails.
      { source: '/examples', destination: '/how-it-works#sample', permanent: true },
      { source: '/samples', destination: '/how-it-works#sample', permanent: true },
      { source: '/samples/details', destination: '/how-it-works#sample', permanent: true },
      { source: '/use-cases', destination: '/ai-builders', permanent: true },
      // Only the overview retires. `/integrations/connect/:provider` stays for the Shopify install return.
      { source: '/integrations', destination: '/docs/integrations', permanent: true },
      { source: '/roast', destination: '/', permanent: true },
      { source: '/request-demo', destination: '/waitlist', permanent: true },
      { source: '/faq', destination: '/help#faq', permanent: true },
      { source: '/partners', destination: '/for-agencies', permanent: true },
      { source: '/docs/cli', destination: '/docs/mcp', permanent: true },
      { source: '/docs/mcp/tools', destination: '/docs/mcp', permanent: true },
      { source: '/compare/:id', destination: '/report/:id', permanent: true },
      { source: '/report/:id/details', destination: '/report/:id', permanent: true },
      { source: '/share/:token/details', destination: '/share/:token', permanent: true },
      { source: '/admin/inbox', destination: '/admin/feedback?tab=conversations', permanent: false },
    ]
  },
  async rewrites() {
    return [
      { source: '/docs.md', destination: '/api/docs' },
      { source: '/docs/:path+.md', destination: '/api/docs/:path+' },
      {
        source: '/.well-known/mcp.json',
        destination: '/api/well-known/mcp-json',
      },
      {
        source: '/.well-known/mcp-server.json',
        destination: '/api/well-known/mcp-json',
      },
      {
        source: '/opengraph-image',
        destination: '/og.jpg',
      },
    ]
  },
  serverExternalPackages: [
    'playwright',
    '@prisma/client',
    'prisma',
    'better-auth',
    '@better-auth/passkey',
    '@better-auth/core',
    'bullmq',
    'ioredis',
    '@anthropic-ai/sdk',
    '@aws-sdk/client-s3',
    'cheerio',
  ],
  images: {
    formats: ['image/avif', 'image/webp'],
    qualities: [75, 82],
    // When localPatterns is set it becomes an allowlist. A screenshots-only
    // list previously returned 400 "url parameter is not allowed" for every
    // brand and marketing asset on production. Keep these prefixes in sync
    // with scripts/image-local-patterns-guard.mjs.
    localPatterns: [
      {
        pathname: '/api/screenshots/**',
      },
      {
        pathname: '/brand/**',
      },
      {
        pathname: '/marketing/**',
      },
      {
        pathname: '/samples/observations/**',
      },
    ],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.r2.cloudflarestorage.com',
      },
      {
        protocol: 'https',
        hostname: '*.r2.dev',
      },
    ],
  },
  typedRoutes: true,
  experimental: {
    optimizePackageImports: ['lucide-react', 'sonner', 'swr'],
    // Server Fast Refresh treats each read of a Site page as a code change and
    // asks the browser to reload the open report about once a second.
    turbopackServerFastRefresh: false,
  },
}

export default function configureNext(phase: string): NextConfig {
  if (phase !== PHASE_PRODUCTION_BUILD) return nextConfig
  return { ...nextConfig, typescript: { tsconfigPath: buildTypeScriptConfig() } }
}
