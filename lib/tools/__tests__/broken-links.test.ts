import { describe, expect, it, vi } from 'vitest'
import { safeFetchHtml } from '@/lib/audit/url'
import { PublicResponseBodyError } from '@/lib/audit/http-evidence'
import { checkLinks, extractInternalLinks, findBrokenLinks } from '../broken-links'

vi.mock('@/lib/audit/url', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/audit/url')>(),
  safeFetchHtml: vi.fn(),
}))

describe('broken link checker', () => {
  it('keeps unique same-site http links and drops fragments, other sites, credentials and non-web schemes', () => {
    const html = `
      <a href="/pricing">Pricing</a><a href="/pricing#plans">Plans</a><a href="https://shop.com/about"> About   us </a>
      <a href="#top">Top</a><a href="mailto:a@b.c">Mail</a><a href="tel:1">Call</a><a href="javascript:void(0)">x</a>
      <a href="https://other.com/x">Other</a><a href="https://user:pw@shop.com/secret">Secret</a><a href="/">Home</a><a href="//shop.com/blog">Blog</a>`
    expect(extractInternalLinks(html, 'https://shop.com/')).toEqual({ browserOnly: 0, links: [
      { url: 'https://shop.com/pricing', text: 'Pricing' },
      { url: 'https://shop.com/about', text: 'About us' },
      { url: 'https://shop.com/blog', text: 'Blog' },
    ] })
  })

  it('counts recognized browser email links separately without dropping ordinary links', () => {
    const html = `<base href="/help/"><script defer src="/cdn-cgi/scripts/f2bf09f8/cloudflare-static/email-decode.min.js"></script>
      <a href="/cdn-cgi/l/email-protection#1234">Email</a><a href="/cdn-cgi/l/email-protection#1234">Same email</a>
      <a href="/cdn-cgi/l/email-protection">Ordinary link</a><a href="returns">Returns</a>`
    expect(extractInternalLinks(html, 'https://shop.com/')).toEqual({ browserOnly: 1, links: [
      { url: 'https://shop.com/cdn-cgi/l/email-protection', text: 'Ordinary link' },
      { url: 'https://shop.com/help/returns', text: 'Returns' },
    ] })
    expect(extractInternalLinks(html.replace('src="/cdn-cgi', 'src="https://another.example/cdn-cgi'), 'https://shop.com/').browserOnly).toBe(0)
  })

  it('reports error statuses and unreachable links, keeping order', async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('/gone')) return { statusCode: 404 }
      if (url.includes('/down')) throw new Error('timeout')
      return { statusCode: 200 }
    })
    const results = await checkLinks([
      { url: 'https://shop.com/ok', text: 'OK' }, { url: 'https://shop.com/gone', text: 'Gone' }, { url: 'https://shop.com/down?x=1', text: 'Down' },
    ], fetcher)
    expect(results.map(result => [result.path, result.status, result.problem])).toEqual([
      ['/ok', 200, null], ['/gone', 404, 'error_status'], ['/down?x=1', null, 'unreachable'],
    ])
  })

  it('keeps restricted or inconclusive checks separate from observed HTTP failures', async () => {
    const url = 'https://shop.com/'
    const statuses = [200, 401, 403, 429, 503, 410]
    vi.mocked(safeFetchHtml).mockResolvedValueOnce({ finalUrl: url, statusCode: 200, headers: {},
      html: statuses.map(status => `<a href="/${status}">${status}</a>`).join('') + '<a href="/timed-out">Timeout</a>' })
    const result = await findBrokenLinks(url, async target => {
      if (target.endsWith('timed-out')) throw new Error('timeout')
      return { statusCode: Number(new URL(target).pathname.slice(1)) }
    })
    expect(result).toMatchObject({ checked: 7, error: null })
    expect(result.broken.map(link => link.status)).toEqual([503, 410])
    expect(result.unverified.map(link => link.status)).toEqual([401, 403, 429, null])
  })

  it('keeps observed error statuses when response bodies are interrupted', async () => {
    const links = [404, 200].map(status => ({ url: `https://shop.com/${status}`, text: String(status) }))
    const results = await checkLinks(links, async url => {
      throw new PublicResponseBodyError({ statusCode: Number(new URL(url).pathname.slice(1)), body: null,
        finalUrl: url, headers: {}, redirects: [] }, new Error('timeout'))
    })
    expect(results.map(({ status, problem }) => [status, problem])).toEqual([[404, 'error_status'], [200, 'unverified_status']])
  })

  it('accepts an open sign-in page when the link points to sign-in itself', async () => {
    const links = ['/sign-in', '/my-orders'].map(path => ({ url: `https://shop.com${path}`, text: path }))
    const results = await checkLinks(links, async () => ({ statusCode: 200, finalUrl: 'https://shop.com/sign-in' }))
    expect(results.map(link => link.problem)).toEqual([null, 'unverified_status'])
  })
})
