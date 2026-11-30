import { safeFetchDocument, safeFetchHtml } from '@/lib/audit/url'
import { classifyPublicGet, hasSuccessfulPublicGet } from '@/lib/audit/open-check'
import { htmlDocumentBase, parseActiveHtmlDocument } from '@/lib/audit/html-document'
import { PublicResponseBodyError, type PublicHttpDocument } from '@/lib/audit/http-evidence'
import { hasAuthenticationPath } from '@/lib/audit/url-identity'

/** Bounded so one free check stays quick and polite to the site being checked. */
export const BROKEN_LINKS_MAX_LINKS = 40
const CONCURRENCY = 6

export type LinkResult = { url: string; path: string; text: string; status: number | null; problem: 'error_status' | 'unreachable' | 'unverified_status' | null }
export type BrokenLinksResult = {
  url: string
  checked: number
  skipped: number
  broken: LinkResult[]
  unverified: LinkResult[]
  browserOnly: number
  error: string | null
}

/** Same-site http(s) links on the page, without fragments, in page order. */
export function extractInternalLinks(html: string, pageUrl: string) {
  const page = new URL(pageUrl)
  const { document: $ } = parseActiveHtmlDocument(html)
  const base = htmlDocumentBase($, pageUrl)
  const hasEmailDecoder = $('script[src]').toArray().some(element => {
    try {
      const src = $(element).attr('src')
      if (!src) return false
      const script = new URL(src, base)
      return script.origin === page.origin && !script.username && !script.password &&
        /^\/cdn-cgi\/scripts\/[a-f\d]+\/cloudflare-static\/email-decode\.min\.js$/i.test(script.pathname)
    } catch { return false }
  })
  const seen = new Set<string>([new URL(page.pathname + page.search, page).href])
  const links: { url: string; text: string }[] = []
  const browserOnly = new Set<string>()
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href')?.trim()
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|data):/i.test(href)) return
    let target: URL
    try { target = new URL(href, base) } catch { return }
    if (!/^https?:$/.test(target.protocol) || target.host !== page.host || target.username || target.password) return
    if (hasEmailDecoder && target.origin === page.origin && target.pathname === '/cdn-cgi/l/email-protection' &&
      !target.search && /^#(?:[a-f\d]{2}){2,512}$/i.test(target.hash)) {
      browserOnly.add(target.href)
      return
    }
    target.hash = ''
    if (seen.has(target.href)) return
    seen.add(target.href)
    links.push({ url: target.href, text: $(element).text().replace(/\s+/g, ' ').trim().slice(0, 80) })
  })
  return { links, browserOnly: browserOnly.size }
}

type Fetcher = (url: string) => Promise<Pick<PublicHttpDocument, 'statusCode'> & Partial<Pick<PublicHttpDocument, 'headers' | 'finalUrl' | 'body'>>>

const defaultFetcher: Fetcher = url => safeFetchDocument(url, { publicOnly: true, timeoutMs: 6_000, maxBytes: 1_024 })

function classifyLink(link: { url: string; text: string }, path: string,
  response: Awaited<ReturnType<Fetcher>> | PublicResponseBodyError['response'], bodyUnavailable = false): LinkResult {
  const { statusCode, headers, finalUrl, body } = response
  const verdict = classifyPublicGet({ status: statusCode, requestedUrl: link.url, finalUrl: finalUrl ?? link.url,
    html: body ?? null, cfMitigated: headers?.['cf-mitigated'] ?? null,
    wwwAuthenticate: headers?.['www-authenticate'] ?? null, httpErrorsOnly: true, bodyUnavailable })
  const opened = hasSuccessfulPublicGet({ ...verdict, status: statusCode }, { allowAuthEntry: hasAuthenticationPath(link.url) })
  const problem = verdict.shouldFlagDead ? 'error_status'
    : opened ? null : 'unverified_status'
  return { ...link, path, status: statusCode, problem }
}

export async function checkLinks(links: readonly { url: string; text: string }[], fetcher: Fetcher = defaultFetcher): Promise<LinkResult[]> {
  const results: LinkResult[] = new Array(links.length)
  let next = 0
  async function worker() {
    while (next < links.length) {
      const index = next++
      const link = links[index]
      const target = new URL(link.url)
      const path = target.pathname + target.search
      try {
        const response = await fetcher(link.url)
        results[index] = classifyLink(link, path, response)
      } catch (error) {
        results[index] = error instanceof PublicResponseBodyError ? classifyLink(link, path, error.response, true)
          : { ...link, path, status: null, problem: 'unreachable' }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, links.length) }, worker))
  return results
}

export async function findBrokenLinks(rawUrl: string, fetcher?: Fetcher): Promise<BrokenLinksResult> {
  const input = rawUrl.trim()
  const empty = { checked: 0, skipped: 0, broken: [], unverified: [], browserOnly: 0 }
  if (!input) return { url: input, ...empty, error: 'Enter a URL' }
  const requested = /^https?:\/\//i.test(input) ? input : `https://${input}`
  try {
    const page = await safeFetchHtml(requested, { maxBytes: 2_000_000, headers: { 'User-Agent': 'FixFlags-LinkChecker/1.0' } })
    const { links, browserOnly } = extractInternalLinks(page.html, page.finalUrl)
    const selected = links.slice(0, BROKEN_LINKS_MAX_LINKS)
    const results = await checkLinks(selected, fetcher)
    return { url: page.finalUrl, checked: selected.length, skipped: links.length - selected.length, browserOnly,
      broken: results.filter(result => result.problem === 'error_status'),
      unverified: results.filter(result => result.problem === 'unreachable' || result.problem === 'unverified_status'), error: null }
  } catch {
    return { url: requested, ...empty, error: 'We couldn’t open that page. Check the address and try again.' }
  }
}
