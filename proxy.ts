import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import {
  isWwwApexPair,
  productionApexRedirect,
  requestHostname,
  siteHostname,
} from '@/lib/http/site-host'
import { isMcpDiscoveryPath } from '@/lib/mcp/discoverability'
import { carriesPrivateContinuation, isPrivateDocumentPath } from '@/lib/http/private-document'

const PROTECTED_PREFIXES = ['/admin', '/settings'] as const

/** Entry checks for routes that always require a signed-in viewer. */
export function isProtectedPath(pathname: string): boolean {
  return /^\/sites\/[^/]+\/checks\/[^/]+$/.test(pathname) || PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

function isShopifyEmbeddedPath(pathname: string): boolean {
  return (
    pathname === '/shopify' ||
    pathname.startsWith('/shopify/') ||
    pathname.startsWith('/api/shopify/')
  )
}

const PARKED_POWER_TOOL_PREFIXES = [
  '/report/repo',
  '/dashboard/mcp-analytics',
  '/onboarding/plans',
  '/help/mcp-and-editors',
  '/api/integrations/github/repos',
  '/api/integrations/github/select',
  '/api/integrations/gsc',
  '/api/products',
  '/api/projects',
  '/api/repo-scans',
  '/api/stripe/credit-pack',
] as const

export function isParkedPowerToolPath(pathname: string): boolean {
  return (
    /^\/api\/reports\/[^/]+\/chat$/.test(pathname) ||
    PARKED_POWER_TOOL_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    ) ||
    isMcpDiscoveryPath(pathname)
  )
}

/**
 * Lightweight presence check for the better-auth session cookie. Keep the
 * request proxy independent of '@/lib/auth', Prisma and provider clients.
 * This is only a UX
 * gate to bounce logged-out users to sign-in; every protected page/route still
 * validates the session server-side, so a present-but-invalid cookie is caught
 * there. Matches both the dev name (`better-auth.session_token`) and the
 * production `__Secure-`/`__Host-` prefixed variants.
 */
function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((c) => c.name.endsWith('better-auth.session_token') && c.value.length > 0)
}

function buildCsp(): string {
  const isDev = process.env.NODE_ENV !== 'production'
  const csp = [
    "default-src 'self'",
    // 'unsafe-eval' is required by GTM in dev but should NOT be in production
    // 'unsafe-inline' is needed for inline styles from Tailwind/next-themes
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://*.stripe.com https://js.stripe.com https://www.googletagmanager.com https://static.cloudflareinsights.com https://connect.facebook.net https://cdn.shopify.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' blob: data: https:",
    "font-src 'self' https://fonts.gstatic.com",
    // ws://localhost:* only needed for dev hot-reload WebSocket
    `connect-src 'self' https://*.stripe.com https://api.stripe.com https://*.resend.com https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.google.com https://cloudflareinsights.com https://www.facebook.com https://connect.facebook.net https://admin.shopify.com https://*.myshopify.com https://cdn.shopify.com${isDev ? ' ws://localhost:*' : ''}`,
    "frame-src https://*.stripe.com https://js.stripe.com https://www.facebook.com https://admin.shopify.com https://*.myshopify.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')

  return csp
}

export async function proxy(request: NextRequest) {
  if (isParkedPowerToolPath(request.nextUrl.pathname)) {
    return new NextResponse(null, { status: 404 })
  }

  const requestHost = requestHostname(request.headers.get('host'), request.nextUrl.hostname)
  const apexRedirect = productionApexRedirect(
    requestHost,
    request.nextUrl.pathname,
    request.nextUrl.search
  )
  if (apexRedirect) {
    return NextResponse.redirect(apexRedirect, 308)
  }

  const canonicalHost = siteHostname()
  if (
    canonicalHost &&
    requestHost !== canonicalHost &&
    isWwwApexPair(requestHost, canonicalHost)
  ) {
    const url = request.nextUrl.clone()
    url.hostname = canonicalHost
    url.protocol = new URL(process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL || request.url).protocol
    return NextResponse.redirect(url, 308)
  }

  const requestHeaders = new Headers(request.headers)
  const pathname = request.nextUrl.pathname + request.nextUrl.search
  requestHeaders.set('x-pathname', pathname)

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  })

  const shopifyEmbed = isShopifyEmbeddedPath(request.nextUrl.pathname)
  response.headers.set(
    'Content-Security-Policy',
    shopifyEmbed
      ? `${buildCsp()}; frame-ancestors https://admin.shopify.com https://*.myshopify.com`
      : buildCsp()
  )
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload')
  if (!shopifyEmbed) {
    response.headers.set('X-Frame-Options', 'DENY')
  }
  response.headers.set('X-Content-Type-Options', 'nosniff')
  const { pathname: requestPath, searchParams } = request.nextUrl
  response.headers.set(
    'Referrer-Policy',
    isPrivateDocumentPath(requestPath) || carriesPrivateContinuation(requestPath, searchParams)
      ? 'no-referrer' : 'strict-origin-when-cross-origin',
  )
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), interest-cohort=()'
  )

  if (isProtectedPath(request.nextUrl.pathname) && !hasSessionCookie(request)) {
    const signInUrl = new URL('/sign-in', request.url)
    signInUrl.searchParams.set('next', request.nextUrl.pathname)
    const redirect = NextResponse.redirect(signInUrl)
    if (isPrivateDocumentPath(requestPath)) redirect.headers.set('Referrer-Policy', 'no-referrer')
    return redirect
  }

  return response
}

export const config = {
  matcher: [
    '/api/api-keys/:path*',
    '/api/cli/:path*',
    '/api/integrations/github/:path*',
    '/api/integrations/gsc/:path*',
    '/api/mcp/:path*',
    '/api/products/:path*',
    '/api/projects/:path*',
    '/api/repo-scans/:path*',
    '/api/reports/:id/chat',
    '/api/stripe/credit-pack',
    '/api/webhooks/railway/:path*',
    '/api/well-known/mcp-json/:path*',
    '/share/:path*',
    '/sites/:path*',
    '/report/:path*',
    '/compare/:path*',
    // Skip API routes, static assets, and images
    '/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
