import { describe, expect, it, vi } from 'vitest'
import { capturedPageLinks, checkPublicLinks, originalPublicLinkContexts, publicLinkObservations, publicLinkUrls } from './public-links'
import { parseMetadataFromHtml } from '../metadata'
import type { OpenCheckResult } from '../open-check'
import { classifyPublicGet } from '../open-check'
import { destinationContext, publicLinkContext, DESTINATION_VERIFICATION_RULE } from './destination-evidence'
import { scopedAssertionForTarget } from './verification'
import { checkReceiptSchema } from './receipt'
import { mergeSupportingObservations, observationsForFlag } from '../flag-observations'

const page = 'https://example.com/'
function response(url: string, overrides: Partial<OpenCheckResult> = {}): OpenCheckResult {
  return { url, canonicalUrl: url, status: 200, finalUrl: url, outcome: 'reachable', evidence: 'Observed GET', shouldFlagDead: false, ...overrides }
}
describe('public link observations', () => {
  it('shares href inventory while requiring complete labels only for action classification', () => {
    const metadata = parseMetadataFromHtml('<a href="/offer">' + 'x'.repeat(300) + ' Subscribe</a>', page)
    const links = { html: '<a href="/offer">' + 'x'.repeat(256) + '</a>', complete: true, labelsComplete: false, observed: 1, limit: 2000, reason: null }
    const capture = { renderedSearchSnapshot: { finalUrl: page, documentBaseUrl: page, sections: { links } } }
    expect(capturedPageLinks(capture, null)).toMatchObject({ complete: true })
    expect(capturedPageLinks(capture, null, { requireLabels: true })).toMatchObject({ complete: false })
    expect(capturedPageLinks(capture, metadata, { requireLabels: true })).toMatchObject({ complete: true, links: metadata.links })
    const historical = { ...capture, renderedSearchSnapshot: { ...capture.renderedSearchSnapshot, sections: { links: { ...links, labelsComplete: undefined } } } }
    expect(capturedPageLinks(historical, null, { requireLabels: true })).toMatchObject({ complete: false })
    expect(capturedPageLinks({ ...capture, collectionRestrictions: ['read_only_refusal'] }, metadata, { requireLabels: true })).toBeNull()
  })
  it('retains original destinations under each grouped source page and excludes historical detector rules', () => {
    const peer = page + 'peer', url = page + 'original'
    const failed = response(url, { status: 404, outcome: 'not_found', shouldFlagDead: true })
    const first = publicLinkObservations(page, [url], [failed]).flags[0], second = publicLinkObservations(peer, [url], [failed]).flags[0]
    const grouped = { ...first, evidenceTargets: [...first.evidenceTargets!, ...second.evidenceTargets!],
      supportingObservations: mergeSupportingObservations([observationsForFlag(first), observationsForFlag(second)]) }
    expect(originalPublicLinkContexts([grouped], page)).toEqual([publicLinkContext(page, url)])
    expect(originalPublicLinkContexts([grouped], peer)).toEqual([publicLinkContext(peer, url)])
    expect(originalPublicLinkContexts([{ ...first, verificationRule: DESTINATION_VERIFICATION_RULE }], page)).toEqual([])
  })
  it('verifies an original destination beyond the general inventory budget without fetching unrelated links', async () => {
    const original = page + 'original?scope=original'
    const metadata = parseMetadataFromHtml(Array.from({ length: 130 }, (_, index) => '<a href="/unrelated/' + index + '">Details</a>').join('') +
      '<a href="' + original + '">Original details</a>', page)
    const open = vi.fn(async (url: string) => response(url))
    const checked = await checkPublicLinks(page, { ...metadata, complete: true }, Date.now() + 10_000, open, [publicLinkContext(page, original)])
    expect(open.mock.calls.map(([url]) => url)).toEqual([original])
    expect(checked).toMatchObject({ complete: true, flags: [], assertions: [{ context: publicLinkContext(page, original), complete: true, passed: true }] })
  })
  it('keeps removed and changed original destinations explicitly unknown while collecting independent original peers', async () => {
    const original = page + 'original?scope=original', missing = page + 'missing'
    const metadata = parseMetadataFromHtml('<a href="' + original + '">Original details</a><a href="/original?scope=changed">Changed details</a>', page)
    const open = vi.fn(async (url: string) => response(url))
    const checked = await checkPublicLinks(page, { ...metadata, complete: true }, Date.now() + 10_000, open,
      [publicLinkContext(page, original), publicLinkContext(page, missing)])
    expect(open.mock.calls.map(([url]) => url)).toEqual([original])
    expect(checked).toMatchObject({ complete: false, flags: [], assertions: [
      { context: publicLinkContext(page, original), complete: true, passed: true },
      { context: publicLinkContext(page, missing), complete: false, passed: false },
    ] })
  })
  it('retains independent successful responses while untested links remain unknown', () => {
    const result = publicLinkObservations(page, [page + 'ready', page + 'missing'], [response(page + 'ready')])
    expect(result.complete).toBe(false)
    expect(result.assertions.map(item => [item.passed, item.complete])).toEqual([[true, true], [false, false]])
    expect(result.flags).toEqual([])
  })
  it('does not confuse successful transport with a successful page after a soft 404', () => {
    const result = publicLinkObservations(page, [page + 'gone'], [response(page + 'gone', { outcome: 'render_error', shouldFlagDead: true })])
    expect(result.flags[0].checkId).toBe('broken-internal-links')
    expect(result.assertions[0]).toMatchObject({ passed: false, complete: true })
  })
  it.each([
    { status: 200, finalUrl: page + 'login', wwwAuthenticate: null },
    { status: 401, finalUrl: page + 'details', wwwAuthenticate: 'Basic realm="Private details"' },
  ])('keeps an access restriction unknown through exact public-link repair: $status $finalUrl', ({ status, finalUrl, wwwAuthenticate }) => {
    const url = page + 'details'
    const source = publicLinkObservations(page, [url], [response(url, { status: 404, outcome: 'not_found', shouldFlagDead: true })])
    const restricted = response(url, { status, finalUrl, ...classifyPublicGet({ status, requestedUrl: url,
      finalUrl, wwwAuthenticate, html: '<h1>Sign in to continue</h1>', cfMitigated: null }) })
    expect(restricted.outcome).toBe('auth_required')
    const current = publicLinkObservations(page, [page + 'ready', url], [response(page + 'ready'), restricted])
    expect(current).toMatchObject({ complete: false, flags: [], assertions: [
      { passed: true, complete: true }, { passed: false, complete: false },
    ] })
    const receipt = checkReceiptSchema.parse({ kind: 'site-module-check', version: 1, module: 'seo', pageUrl: page,
      applicable: true, passed: false, complete: false, assertions: current.assertions,
      execution: { auditId: 'independent', taskId: 'http-observation', checkVersion: 1, source: 'http', collectedAt: new Date().toISOString() } })
    expect(scopedAssertionForTarget({ receipt, checkId: 'broken-internal-links', flag: source.flags[0] }))
      .toBeUndefined()
  })
  it('accepts a completed public redirect while a challenge response remains unknown', () => {
    const result = publicLinkObservations(page, [page + 'moved', page + 'restricted'], [
      response(page + 'moved', { outcome: 'redirected', finalUrl: page + 'ready' }),
      response(page + 'restricted', { outcome: 'blocked' }),
    ])
    expect(result).toMatchObject({ complete: false, flags: [], assertions: [
      { passed: true, complete: true }, { passed: false, complete: false },
    ] })
  })
  it('retains query identity in scoped proof while redacting signed values from findings', () => {
    const url = page + 'gone?token=PRIVATE_VALUE'
    const result = publicLinkObservations(page, [url], [response(url, { status: 404, outcome: 'not_found', shouldFlagDead: true })])
    expect(result.flags[0].evidenceTargets?.[0].context).toBe(publicLinkContext(page, url))
    expect(result.assertions[0].context).toBe(publicLinkContext(page, url))
    expect(JSON.stringify(result)).not.toContain('PRIVATE_VALUE')
  })

  it('compares independent current GET evidence without certifying a historical detector correction', () => {
    const url = page + 'details'
    const source = publicLinkObservations(page, [url], [response(url, { status: 404, outcome: 'not_found', shouldFlagDead: true })])
    const current = publicLinkObservations(page, [url], [response(url)])
    const receipt = checkReceiptSchema.parse({ kind: 'site-module-check', version: 1, module: 'seo', pageUrl: page,
      applicable: true, passed: true, complete: true, assertions: current.assertions,
      execution: { auditId: 'independent', taskId: 'http-observation', checkVersion: 1, source: 'http', collectedAt: new Date().toISOString() } })
    expect(scopedAssertionForTarget({ receipt, checkId: 'broken-internal-links', flag: source.flags[0] }))
      .toMatchObject({ assertion: { passed: true, complete: true } })
    const historical = { ...source.flags[0], verificationRule: DESTINATION_VERIFICATION_RULE,
      evidenceTargets: [{ kind: 'page', source: 'measured', device: 'desktop', context: destinationContext(page, url) }] }
    expect(scopedAssertionForTarget({ receipt, checkId: 'broken-internal-links', flag: historical })).toBeUndefined()
  })
  it('never substitutes an inventory-equivalent URL for the requested response', () => {
    const result = publicLinkObservations(page, [page + 'en/gone'], [response(page + 'gone')])
    expect(result.assertions[0]).toMatchObject({ passed: false, complete: false })
    expect(result.complete).toBe(false)
  })
  it('resolves relative links against the observed document after a redirect', () => {
    const metadata = parseMetadataFromHtml('<a href="next">Details</a>', page + 'docs/index')
    expect(publicLinkUrls(page + 'old', metadata)).toEqual([page + 'docs/next'])
  })
  it('respects the published document base for relative navigation', () => {
    const metadata = parseMetadataFromHtml('<base href="/docs/"><a href="next">Details</a>', page)
    expect(publicLinkUrls(page, metadata)).toEqual([page + 'docs/next'])
  })
  it('excludes actual same-document sections after a redirect while retaining cross-document base destinations', () => {
    const source = page + 'old', reached = page + 'docs/'
    const metadata = parseMetadataFromHtml('<a href="#details">Details</a>', reached)
    expect(publicLinkUrls(source, metadata)).toEqual([])
    const inventory = capturedPageLinks({ renderedSearchSnapshot: { finalUrl: reached, documentBaseUrl: reached, sections: {
      links: { html: '<a href="#details">Details</a>', complete: true, observed: 1, limit: 2000, reason: null },
    } } }, null)!
    expect(publicLinkUrls(source, inventory)).toEqual([])
    expect(publicLinkUrls(source, { ...inventory, linkBaseUrl: page + 'plans/' })).toEqual([page + 'plans/'])
  })
  it('uses the bounded native inventory independently of whole-page metadata', () => {
    const inventory = capturedPageLinks({ renderedSearchSnapshot: { documentBaseUrl: page + 'docs/', sections: {
      links: { html: '<a href="next?a=1&amp;b=2">Plans &amp; prices</a>', complete: true, observed: 1, limit: 2000, reason: null },
    } } }, null)
    expect(inventory).toMatchObject({ complete: true, links: [{ href: 'next?a=1&b=2', text: 'Plans & prices' }] })
    expect(publicLinkUrls(page + 'redirected', inventory!)).toEqual([page + 'docs/next?a=1&b=2'])
  })
  it('withholds both native and parsed links from a diverted sign-in capture', () => {
    const login = page + 'login', body = '<a href="/account-help">Account help</a>'
    const metadata = parseMetadataFromHtml(body, login)
    const snapshot = { finalUrl: login, documentBaseUrl: login, sections: {
      links: { html: body, complete: true, observed: 1, limit: 2000, reason: null },
    } }
    expect(capturedPageLinks({ renderedSearchSnapshot: snapshot, publicSignInRedirect: true }, metadata)).toBeNull()
    expect(capturedPageLinks({ renderedSearchSnapshot: snapshot }, metadata)?.links).toHaveLength(1)
  })
  it('keeps positive links and their GET proofs when the native inventory is incomplete', () => {
    const inventory = capturedPageLinks({ renderedSearchSnapshot: { documentBaseUrl: page, sections: {
      links: { html: '<a href="/ready">Details</a>', complete: false, observed: 2001, limit: 2000, reason: 'section_limit' },
    } } }, null)!
    const result = publicLinkObservations(page, publicLinkUrls(page, inventory), [response(page + 'ready')], inventory.complete)
    expect(result).toMatchObject({ complete: false, flags: [], assertions: [{ complete: true, passed: true }] })
    expect(result.limitation).toContain('inventory is incomplete')
  })
  it('retains the complete parsed inventory when the same native capture exhausts its link section', () => {
    const metadata = parseMetadataFromHtml('<a href="ready">Details</a><a href="more">More</a>', page + 'docs/')
    const inventory = capturedPageLinks({ renderedSearchSnapshot: { documentBaseUrl: page + 'docs/', sections: {
      links: { html: '<a href="ready">Details</a>', complete: false, observed: 2, limit: 2000, reason: 'section_limit' },
    } } }, metadata)!
    expect(inventory.complete).toBe(true)
    expect(publicLinkUrls(page, inventory)).toEqual([page + 'docs/ready', page + 'docs/more'])
  })
  it('does not invent a base for historical native sections or replace observed absence with fallback links', () => {
    const links = { html: '', complete: true, observed: 0, limit: 2000, reason: null }
    const legacy = parseMetadataFromHtml('<a href="next">Details</a>', page + 'docs/')
    expect(capturedPageLinks({ renderedSearchSnapshot: { sections: { links } } }, null)).toBeNull()
    expect(capturedPageLinks({ renderedSearchSnapshot: { sections: { links } } }, legacy)).toMatchObject({ links: legacy.links, complete: true })
    expect(capturedPageLinks({ renderedSearchSnapshot: { documentBaseUrl: page, sections: { links } } }, legacy))
      .toMatchObject({ links: [], complete: true })
    expect(capturedPageLinks({ collectionRestrictions: ['request_blocked'], renderedSearchSnapshot: { documentBaseUrl: page, sections: { links } } }, legacy))
      .toMatchObject({ links: [], complete: false })
  })
  it('keeps a complete link inventory when the only restriction is a refused action', () => {
    const links = { html: '<a href="/ready">Details</a>', complete: true, observed: 1, limit: 2000, reason: null }
    const inventory = capturedPageLinks({
      collectionRestrictions: ['protected_action_requires_fixture', 'payment_or_download_blocked', 'auxiliary_document_unavailable'],
      renderedSearchSnapshot: { documentBaseUrl: page, sections: { links } },
    }, null)
    expect(inventory).toMatchObject({ complete: true, links: [{ href: '/ready', text: 'Details' }] })
    const legacy = parseMetadataFromHtml('<a href="next">Details</a>', page + 'docs/')
    expect(capturedPageLinks({
      collectionRestrictions: ['protected_action_requires_fixture'],
      renderedSearchSnapshot: { sections: { links: { html: '', complete: true, observed: 0, limit: 2000, reason: null } } },
    }, legacy)).toMatchObject({ links: legacy.links, complete: true })
  })
})

describe('enquiry link incident', () => {
  const quote = page + 'request-quote'
  const inventory = parseMetadataFromHtml('<a href="/request-quote">Get a quote</a>', page)
  it('distinguishes a missing page, blocked observation and a real pass on the original link', async () => {
    const run = (result: Partial<OpenCheckResult>) => checkPublicLinks(page, inventory, Date.now() + 5000,
      async url => response(url, result), [publicLinkContext(page, quote)])
    const failure = await run({ status: 404, outcome: 'not_found', shouldFlagDead: true })
    expect(failure.flags[0].problem).toContain('“Get a quote”')
    expect(failure.flags[0].fix).toContain(quote)
    expect((await run({ status: 200, outcome: 'render_error', shouldFlagDead: true })).flags[0].fix).toContain('HTTP 200')
    expect(await run({ status: 403, outcome: 'blocked' })).toMatchObject({ complete: false, flags: [] })
    expect(await run({})).toMatchObject({ complete: true, flags: [], assertions: [{ passed: true }] })
  })
})
