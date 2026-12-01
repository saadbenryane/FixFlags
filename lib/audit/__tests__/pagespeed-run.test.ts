import assert from 'node:assert/strict'
import { describe, it, beforeEach, vi, afterEach, expect } from 'vitest'
import { auditCache } from '../cache'
import { fetchPageSpeedData, toStoredPageSpeedResult, PAGESPEED_REQUEST_TIMEOUT_MS } from '../pagespeed'
import { runInpChecks, runPerformanceChecks } from '../checks/performance'
import { recordInpObservation } from '../checks/observations'
import { pageSpeedSchema } from '../progressive/snapshots'
import { readCruxMetric } from '../crux'

const fetchMock = vi.fn()

function lighthouseBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const categories = {
    performance: { score: 0.85 },
    accessibility: {},
  }
  const audits: Record<string, Record<string, unknown>> = {
    'largest-contentful-paint': { numericValue: 2500, score: null },
    'cumulative-layout-shift': { numericValue: 0.12, score: null },
    'first-contentful-paint': { numericValue: 1200, score: null },
    'total-blocking-time': { numericValue: 210, score: null },
    'interaction-to-next-paint': { numericValue: 150, score: null },
    'color-contrast': { score: 0, title: 'Background and foreground colors do not have a sufficient contrast ratio.' },
    'render-blocking-resources': {
      score: 0,
      title: 'Eliminate render-blocking resources',
      details: { overallSavingsMs: 1200 },
    },
    'target-size': {
      score: 0,
      title: 'Tap targets do not have sufficient size',
      details: { items: [{}, {}] },
    },
    'unused-javascript': {
      score: 0.5,
      title: 'Remove unused JavaScript',
      details: { overallSavingsMs: 800, overallSavingsBytes: 150_000 },
    },
  }
  return {
    lighthouseResult: { categories, audits },
    loadingExperience: {
      id: 'https://example.com/', metrics: {
        LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2400 },
        CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 12 },
        FIRST_CONTENTFUL_PAINT_MS: { percentile: 1100 },
        INTERACTION_TO_NEXT_PAINT: { percentile: 160 },
        EXPERIMENTAL_TIME_TO_FIRST_BYTE: { percentile: 400 },
      },
    },
    ...overrides,
  }
}

describe('fetchPageSpeedData', () => {
  beforeEach(() => {
    auditCache.clear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function okApiResponse() {
    return new Response(JSON.stringify(lighthouseBody()), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }

  function delayedProvider(delay: number) {
    fetchMock.mockImplementation((_url, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(okApiResponse()), delay)
      init.signal!.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(new DOMException('Provider request aborted', 'AbortError'))
      }, { once: true })
    }))
  }

  it('retains a valid 61-second measurement with one progressive request', async () => {
    vi.useFakeTimers()
    delayedProvider(61_000)
    const result = fetchPageSpeedData('https://slow.example/', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    await vi.advanceTimersByTimeAsync(61_000)
    expect((await result).desktop).toMatchObject({ score: 85, lcp: 2500 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    auditCache.clear() // The cache owns its expiry timer independently of the provider request.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts an unfinished measurement at the bounded provider deadline', async () => {
    vi.useFakeTimers()
    delayedProvider(PAGESPEED_REQUEST_TIMEOUT_MS + 1)
    const result = fetchPageSpeedData('https://timeout.example/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    await vi.advanceTimersByTimeAsync(PAGESPEED_REQUEST_TIMEOUT_MS - 1)
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toMatchObject({ mobile: null, mobileFailure: { code: 'PROVIDER_UNAVAILABLE', retryable: true },
      diagnostics: { mobile: { kind: 'request_deadline' } } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    auditCache.clear()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('honors earlier caller cancellation without waiting for the provider deadline', async () => {
    vi.useFakeTimers()
    delayedProvider(61_000)
    const controller = new AbortController()
    const result = fetchPageSpeedData('https://cancel.example/', controller.signal, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    await vi.advanceTimersByTimeAsync(1_000)
    controller.abort()
    expect(await result).toMatchObject({ desktop: null, desktopFailure: { retryable: false },
      diagnostics: { desktop: { kind: 'caller_cancelled' } } })
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['malformed JSON', () => new Response('<html>Unavailable</html>')],
    ['empty body', () => new Response(null)],
    ['excess body size', () => new Response('{}', { headers: { 'content-length': '8000001' } })],
  ] as const)('classifies a successful HTTP response with %s as invalid provider evidence', async (_case, response) => {
    fetchMock.mockResolvedValueOnce(response())
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result).toMatchObject({ mobile: null, mobileFailure: { code: 'PROVIDER_RESPONSE_INVALID', retryable: false } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps a broken response stream eligible for transport recovery', async () => {
    const body = new ReadableStream({ start(controller) { controller.error(new TypeError('Connection closed')) } })
    fetchMock.mockResolvedValueOnce(new Response(body))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result).toMatchObject({ mobile: null, mobileFailure: { code: 'PROVIDER_UNAVAILABLE', retryable: true },
      diagnostics: { mobile: { kind: 'response_stream_failed' } } })
  })

  it('retries a dropped connection without matching arbitrary error text', async () => {
    vi.useFakeTimers()
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(okApiResponse())
    const result = fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'] })
    await vi.advanceTimersByTimeAsync(2_000)
    expect((await result).desktop).toMatchObject({ score: 85, lcp: 2500 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    auditCache.clear()
  })

  it('drops transport exception details and stops a scheduled inline retry immediately on cancellation', async () => {
    vi.useFakeTimers()
    const hiddenDetail = 'opaque credential or private request details'
    fetchMock.mockRejectedValue(new TypeError(hiddenDetail))
    const options = { fresh: true, strategies: ['desktop'] as const }
    const failed = await fetchPageSpeedData('https://example.com/', undefined, { ...options, singleAttempt: true })
    expect(failed.diagnostics?.desktop).toEqual({ kind: 'connection_failed' })
    expect(JSON.stringify(failed)).not.toContain(hiddenDetail)
    fetchMock.mockClear()
    const controller = new AbortController()
    const result = fetchPageSpeedData('https://example.com/', controller.signal, options)
    await vi.advanceTimersByTimeAsync(1)
    controller.abort()
    expect((await result).diagnostics?.desktop).toEqual({ kind: 'caller_cancelled' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    auditCache.clear()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    [403, { error: { status: 'RESOURCE_EXHAUSTED', message: 'private provider text' } }, 'PROVIDER_QUOTA', true],
    [403, { error: { status: 'PERMISSION_DENIED' } }, 'PROVIDER_REFUSED', false],
    [503, {}, 'PROVIDER_UNAVAILABLE', true],
  ] as const)('keeps the provider HTTP status %i and leaves long retry waits to the queue', async (status, body, code, retryable) => {
    fetchMock.mockResolvedValueOnce(Response.json(body, { status, headers: { 'retry-after': '120' } }))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'] })
    expect(result).toMatchObject({ desktop: null, desktopFailure: { code, retryable, retryAfterMs: 120_000 },
      diagnostics: { desktop: { kind: 'http_response', status } } })
    expect(JSON.stringify(result)).not.toContain('private provider text')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns parsed desktop and mobile results from the API', async () => {
    fetchMock.mockImplementation(async () => okApiResponse())
    const result = await fetchPageSpeedData('https://example.com')

    assert.equal(result.desktop?.score, 85)
    assert.equal(result.desktop?.lcp, 2500)
    assert.equal(result.desktop?.cls, 0.12)
    assert.equal(result.desktop?.fcp, 1200)
    assert.equal(result.desktop?.tbt, 210)
    assert.equal(result.desktop?.inp, 160)

    assert.equal(result.desktop?.opportunities.length, 2)
    assert.ok(result.desktop?.opportunities.some((o) => o.id === 'render-blocking-resources'))
    assert.ok(result.desktop?.opportunities.some((o) => o.id === 'unused-javascript'))
    assert.equal(result.desktop?.opportunities[0].savings, 1200)

    assert.equal(result.desktop?.failedAccessibilityAudits.length, 1)
    assert.equal(result.desktop?.failedAccessibilityAudits[0].id, 'color-contrast')

    const field = readCruxMetric(result.desktop!.crux, 'lcp')!
    assert.equal(field.value, 2400)
    assert.equal(readCruxMetric(result.desktop!.crux, 'cls')!.value, 0.12)
    assert.equal(field.cohort.scope, 'page')
    assert.equal(field.cohort.reportingWindowDays, 28)
    assert.equal(field.cohort.formFactor, null)
    assert.equal(field.cohort.effectiveConnectionType, null)

    assert.equal(result.mobile?.strategy, 'mobile')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([null, false, 'unavailable', { score: 2, numericValue: -1 }, { details: [] }])(
    'retains independent measurements when an unrelated provider audit is malformed: %j', async malformed => {
      const body = lighthouseBody(), lighthouse = body.lighthouseResult as { audits: Record<string, unknown> }
      lighthouse.audits['unrelated-provider-diagnostic'] = malformed
      fetchMock.mockResolvedValueOnce(Response.json(body))
      const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
      expect(result.mobile).toMatchObject({ score: 85, lcp: 2500, cls: 0.12, inp: 160 })
      expect(result.mobileFailure).toBeUndefined()
      expect(pageSpeedSchema.safeParse(result.mobile).success).toBe(true)
    })

  it('keeps malformed known criteria unknown while retaining their independent peers', async () => {
    const body = lighthouseBody(), lighthouse = body.lighthouseResult as { categories: Record<string, unknown>; audits: Record<string, unknown> }
    lighthouse.categories.performance = { score: '0.9' }
    lighthouse.categories['future-category'] = null
    lighthouse.audits['largest-contentful-paint'] = { numericValue: -1, score: null }
    lighthouse.audits['unused-javascript'] = { score: 4, details: { overallSavingsBytes: 900_000 } }
    lighthouse.audits['target-size'] = { score: '0', details: { items: [{}] } }
    lighthouse.audits['color-contrast'] = { score: '0', title: {} }
    fetchMock.mockResolvedValueOnce(Response.json(body))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile).toMatchObject({ score: null, lcp: null, cls: 0.12, inp: 160, failedAccessibilityAudits: [] })
    expect(result.mobile?.resourceAudits?.find(audit => audit.id === 'unused-javascript')).toMatchObject({ score: null, savings: null })
    expect(result.mobile?.tapTargetAudits).toMatchObject([{ id: 'target-size', score: null }])
    expect(pageSpeedSchema.safeParse(result.mobile).success).toBe(true)
  })

  it.each([-1, null, '0', true, {}, []])('does not coerce a malformed lab metric into a measured value: %j', async numericValue => {
    const body = lighthouseBody(), lighthouse = body.lighthouseResult as { audits: Record<string, unknown> }
    lighthouse.audits['largest-contentful-paint'] = { numericValue }
    fetchMock.mockResolvedValueOnce(Response.json(body))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop).toMatchObject({ score: 85, lcp: null, cls: 0.12, fcp: 1200, inp: 160 })
    expect(result.desktopFailure).toBeUndefined()
  })

  it('does not convert incompatible metric units into healthy lab measurements', async () => {
    const body = lighthouseBody(), { audits } = body.lighthouseResult as { audits: Record<string, unknown> }
    audits['largest-contentful-paint'] = { numericValue: 4.5, numericUnit: 'second', scoreDisplayMode: 'numeric' }
    audits['cumulative-layout-shift'] = { numericValue: 0, numericUnit: 'millisecond', scoreDisplayMode: 'numeric' }
    audits['first-contentful-paint'] = { numericValue: 1200, numericUnit: 'millisecond', scoreDisplayMode: 'numeric' }
    audits['total-blocking-time'] = { numericValue: 0, numericUnit: 'millisecond', scoreDisplayMode: 'numeric' }
    fetchMock.mockResolvedValueOnce(Response.json(body))

    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop).toMatchObject({ score: 85, lcp: null, cls: null, fcp: 1200, tbt: 0, inp: 160 })
    expect(result.desktopFailure).toBeUndefined()
  })

  it('withholds verdicts when an audit identifies a different criterion or unsupported scoring mode', async () => {
    const body = lighthouseBody(), { audits } = body.lighthouseResult as { audits: Record<string, unknown> }
    audits['largest-contentful-paint'] = { id: 'first-contentful-paint', numericValue: 1200, numericUnit: 'millisecond' }
    audits['unused-javascript'] = { id: 'unused-css-rules', score: 1, details: { overallSavingsBytes: 0 } }
    audits['target-size'] = { id: 'target-size', scoreDisplayMode: 'unscored', score: 1 }
    audits['color-contrast'] = { id: 'bypass', scoreDisplayMode: 'binary', score: 0 }
    fetchMock.mockResolvedValueOnce(Response.json(body))

    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile).toMatchObject({ score: 85, lcp: null, cls: 0.12, failedAccessibilityAudits: [] })
    expect(result.mobile?.resourceAudits?.find(audit => audit.id === 'unused-javascript')).toMatchObject({ score: null, savings: null })
    expect(result.mobile?.tapTargetAudits).toContainEqual(expect.objectContaining({ id: 'target-size', score: null }))
    expect(result.mobileFailure).toBeUndefined()
  })

  it.each([{ errorMessage: 'Measurement failed' }, { notApplicable: true }, { scoreDisplayMode: 'error' },
    { scoreDisplayMode: 'manual' }, { scoreDisplayMode: 'informative' }, { scoreDisplayMode: 'notApplicable' }])(
    'keeps failed or unmeasured accessibility criteria out of measured findings: %j', async status => {
      const body = lighthouseBody(), lighthouse = body.lighthouseResult as { audits: Record<string, unknown> }
      lighthouse.audits['color-contrast'] = { score: 0, title: 'Contrast', ...status }
      fetchMock.mockResolvedValueOnce(Response.json(body))
      const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
      expect(result.desktop).toMatchObject({ score: 85, lcp: 2500, cls: 0.12, failedAccessibilityAudits: [] })
    })

  it.each(['https://other.example/page', 'https://example.com/other', 'http://example.com/page',
    'https://example.com:8443/page', 'https://private@example.com/page'])(
    'withholds field data for an unrelated page while preserving lab evidence: %s', async id => {
      fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ loadingExperience: {
        id, metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } },
      } })))
      const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
      expect(result.mobile).toMatchObject({ score: 85, lcp: 2500, cls: 0.12, inp: null, crux: null })
      expect(runInpChecks(result.mobile!)).toEqual([])
      expect(recordInpObservation(result.mobile!)).toMatchObject({ complete: false, passed: false })
    })

  it('keeps matching page evidence when origin field data belongs to another origin', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ loadingExperience: {
      id: 'https://example.com/page', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1400 } },
    }, originLoadingExperience: { id: 'https://other.example/', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } } })))
    const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(readCruxMetric(result.mobile!.crux, 'lcp')?.value).toBe(1400)
    expect(result.mobile!.inp).toBeNull()
    expect(runInpChecks(result.mobile!)).toEqual([])
  })

  it('retains the provider page granularity across query and fragment variants', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ loadingExperience: {
      id: 'https://example.com/page', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } },
    } })))
    const result = await fetchPageSpeedData('https://example.com/page?variant=teams#pricing', undefined,
      { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile!.inp).toBe(900)
    expect(readCruxMetric(result.mobile!.crux, 'inp')?.cohort.url).toBe('https://example.com/page')
  })

  it.each(['current', 'docs/auth/setup', 'login/help'])('retains independent field context after a lab redirect to %s', async path => {
    const requestedUrl = 'https://example.com/old', finalUrl = 'https://www.example.com/' + path
    const payload = lighthouseBody({ loadingExperience: { id: finalUrl, metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } },
      originLoadingExperience: { id: 'https://www.example.com/', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1400 } } } })
    payload.lighthouseResult = { ...payload.lighthouseResult as object, requestedUrl, finalUrl }
    fetchMock.mockResolvedValueOnce(Response.json(payload))
    const result = await fetchPageSpeedData(requestedUrl, undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile?.score).toBe(85)
    expect(readCruxMetric(result.mobile!.crux, 'inp')).toMatchObject({ value: 900, cohort: { url: finalUrl, scope: 'page' } })
    expect(readCruxMetric(result.mobile!.crux, 'lcp')).toMatchObject({ value: 1400, cohort: { url: 'https://www.example.com/', scope: 'origin' } })
  })

  it.each(['finalUrl', 'mainDocumentUrl', 'finalDisplayedUrl'])('withholds lab and diverted field evidence when %s reports sign-in', async field => {
    const requestedUrl = 'https://example.com/page', signIn = 'https://identity.example/login?state=fixture-state'
    const payload = lighthouseBody({
      loadingExperience: { id: signIn, metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } },
      originLoadingExperience: { id: 'https://example.com/', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1400 } } },
    })
    payload.lighthouseResult = { ...payload.lighthouseResult as object, requestedUrl, finalDisplayedUrl: requestedUrl,
      lighthouseVersion: '13.0.0', configSettings: { formFactor: 'mobile' }, [field]: signIn }
    fetchMock.mockResolvedValueOnce(Response.json(payload))
    const result = await fetchPageSpeedData(requestedUrl, undefined, { fresh: true, strategies: ['mobile'] })
    expect(result.mobileFailure).toEqual({ code: 'MEASUREMENT_AUTHENTICATION_REDIRECT', retryable: false })
    expect(result.mobile).toMatchObject({ score: null, lcp: null, inp: null, opportunities: [], tapTargetAudits: [],
      diagnostics: { measurement: { scope: null } } })
    expect(readCruxMetric(result.mobile!.crux, 'lcp')?.value).toBe(1400)
    expect(runPerformanceChecks(result.mobile!, null, requestedUrl)).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps lab evidence for a directly requested sign-in page', async () => {
    const requestedUrl = 'https://example.com/login'
    const payload = lighthouseBody()
    payload.lighthouseResult = { ...payload.lighthouseResult as object, requestedUrl, finalDisplayedUrl: requestedUrl }
    fetchMock.mockResolvedValueOnce(Response.json(payload))
    const result = await fetchPageSpeedData(requestedUrl, undefined, { fresh: true, strategies: ['desktop'] })
    expect(result.desktop?.score).toBe(85)
    expect(result.desktopFailure).toBeUndefined()
  })

  it('does not accept a page path as an origin-level cohort', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ loadingExperience: { id: 'https://example.com/page', metrics: {} },
      originLoadingExperience: { id: 'https://example.com/unrelated', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } } })))
    const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile!.crux).toBeNull()
    expect(result.mobile!.inp).toBeNull()
  })

  it.each(['desktop', 'mobile'] as const)('preserves cached %s evidence when a fresh attempt is canceled', async strategy => {
    fetchMock.mockImplementation(async () => okApiResponse())
    const url = 'https://retained.example/'
    const original = (await fetchPageSpeedData(url, undefined, { strategies: [strategy], singleAttempt: true }))[strategy]
    expect(original?.score).toBe(85)
    delayedProvider(61_000)
    const controller = new AbortController()
    const cancelled = fetchPageSpeedData(url, controller.signal, { fresh: true, strategies: [strategy], singleAttempt: true })
    controller.abort()
    expect((await cancelled)[strategy]).toBeNull()
    expect((await fetchPageSpeedData(url, undefined, { strategies: [strategy] }))[strategy]).toEqual(original)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['requestedUrl', 'formFactor'] as const)('refuses a provider response with a different %s', async changed => {
    fetchMock.mockResolvedValue(Response.json(lighthouseBody({ lighthouseResult: {
      ...(lighthouseBody().lighthouseResult as object), requestedUrl: changed === 'requestedUrl' ? 'https://other.example/' : 'https://example.com/',
      finalUrl: 'https://example.com/', lighthouseVersion: '13.0', configSettings: { formFactor: changed === 'formFactor' ? 'mobile' : 'desktop' },
    } })))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop).toMatchObject({ score: null, lcp: null, cls: null, inp: 160 })
    expect(result.desktopFailure).toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', retryable: false })
  })

  it.each([
    { name: 'wrong device with invalid throttling', configSettings: { formFactor: 'mobile', throttling: 'invalid' } },
    { name: 'wrong legacy device with invalid locale', configSettings: { emulatedFormFactor: 'mobile', locale: 100 } },
    { name: 'conflicting device labels', configSettings: { formFactor: 'desktop', emulatedFormFactor: 'mobile' } },
    { name: 'non-string requested URL', requestedUrl: ['https://example.com/'] },
  ])('refuses $name while retaining separately matched field data', async scenario => {
    const finalUrl = 'https://other.example/final'
    const body = lighthouseBody({
      loadingExperience: { id: finalUrl, metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } },
      originLoadingExperience: { id: 'https://example.com/', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1400 } } },
    })
    body.lighthouseResult = { ...(body.lighthouseResult as object), finalUrl, lighthouseVersion: '13.0',
      requestedUrl: scenario.requestedUrl ?? 'https://example.com/', configSettings: scenario.configSettings ?? { formFactor: 'desktop' } }
    fetchMock.mockResolvedValueOnce(Response.json(body))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop).toMatchObject({ score: null, lcp: null, cls: null, inp: null, resourceAudits: [], failedAccessibilityAudits: [] })
    expect(readCruxMetric(result.desktop!.crux, 'lcp')).toMatchObject({ value: 1400, cohort: { scope: 'origin', url: 'https://example.com/' } })
    expect(result.desktopFailure).toEqual({ code: 'PROVIDER_RESPONSE_INVALID', retryable: false })
  })

  it('includes tap-target opportunities only for mobile', async () => {
    fetchMock.mockImplementation(async () => okApiResponse())
    const result = await fetchPageSpeedData('https://example.com')
    assert.ok(result.mobile?.opportunities.some((o) => o.id === 'target-size'))
    assert.ok(result.desktop !== null)
    assert.ok(!result.desktop?.opportunities.some((o) => o.id === 'target-size'))
  })

  it.each([{ errorMessage: 'Measurement failed' }, { notApplicable: true }, { scoreDisplayMode: 'error' },
    { scoreDisplayMode: 'notApplicable' }, { scoreDisplayMode: 'manual' }, { scoreDisplayMode: 'informative' }])
    ('preserves unavailable lab metrics despite retained numeric values: %j', async unavailable => {
      fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ lighthouseResult: { categories: { performance: { score: 0.95 } }, audits: {
        'largest-contentful-paint': { numericValue: 1000, ...unavailable },
        'cumulative-layout-shift': { numericValue: 0, ...unavailable },
        'first-contentful-paint': { numericValue: 500, ...unavailable },
        'total-blocking-time': { numericValue: 0, ...unavailable },
      } } })))
      const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
      expect(result.desktop).toMatchObject({ score: 95, lcp: null, cls: null, fcp: null, tbt: null })
      expect(readCruxMetric(result.desktop!.crux, 'lcp')?.value).toBe(2400)
      expect(readCruxMetric(result.desktop!.crux, 'cls')?.value).toBe(0.12)
    })

  it('normalizes current Lighthouse insights and feeds actual byte savings into findings', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(lighthouseBody({ lighthouseResult: {
      categories: { performance: { score: 0.95 } }, audits: {
        'render-blocking-insight': { score: 0, title: 'Render blocking', metricSavings: { FCP: 850, LCP: 1200 }, details: { type: 'table' } },
        'image-delivery-insight': { score: 0, title: 'Improve image delivery', details: { debugData: { wastedBytes: 180_000 } } },
        'unused-javascript': { score: 0, title: 'Unused JS', details: { overallSavingsMs: 300, overallSavingsBytes: 200_000 } },
        'unused-css-rules': { score: 0, title: 'Unused CSS', details: { overallSavingsMs: 50, overallSavingsBytes: 80_000 } },
      },
    } })), { status: 200 }))
    const result = await fetchPageSpeedData('https://insights.example', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop?.opportunities).toEqual([
      { id: 'render-blocking-resources', title: 'Render blocking', savings: 850 },
      { id: 'unused-javascript', title: 'Unused JS', savings: 200_000 },
      { id: 'unused-css-rules', title: 'Unused CSS', savings: 80_000 },
      { id: 'uses-optimized-images', title: 'Improve image delivery', savings: 180_000 },
    ])
    const { runPerformanceChecks } = await import('../checks/performance')
    expect(runPerformanceChecks(result.desktop, null).map(flag => flag.checkId)).toEqual([
      'render-blocking', 'unused-js-large', 'unused-css-large', 'unoptimized-images',
    ])
  })

  it('preserves all supported opportunities and never substitutes time savings for bytes', async () => {
    const byteIds = ['unused-javascript', 'unused-css-rules', 'uses-optimized-images', 'modern-image-formats', 'uses-responsive-images', 'efficient-animated-content', 'uses-text-compression']
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(lighthouseBody({ lighthouseResult: {
      categories: { performance: { score: 0.9 } }, audits: Object.fromEntries(byteIds.map(id => [id, {
        score: 0, title: id, details: { overallSavingsMs: 900_000, ...(id === 'unused-javascript' ? {} : { overallSavingsBytes: 65_000 }) },
      }])),
    } })), { status: 200 }))
    const result = await fetchPageSpeedData('https://opportunities.example', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop?.opportunities).toHaveLength(6)
    expect(result.desktop?.opportunities.some(o => o.id === 'unused-javascript')).toBe(false)
    expect(result.desktop?.opportunities.every(o => o.savings === 65_000)).toBe(true)
  })

  it('retains positive resource measurements without manufacturing success from absent or unavailable audits', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ lighthouseResult: { categories: { performance: { score: 0.95 } }, audits: {
      'render-blocking-insight': { score: 1, details: { type: 'table', items: [] } },
      'unused-javascript': { score: 1, details: { overallSavingsBytes: 0 } },
      'unused-css-rules': { score: null, scoreDisplayMode: 'notApplicable', details: { overallSavingsBytes: 0 } },
      'image-delivery-insight': { score: null, errorMessage: 'Trace model unavailable', details: { debugData: { wastedBytes: 0 } } },
      'uses-optimized-images': { score: 1, details: { overallSavingsBytes: 0 } },
    } } })))
    const result = await fetchPageSpeedData('https://positive-resources.example', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop?.opportunities).toEqual([])
    expect(result.desktop?.resourceAudits).toMatchObject([
      { id: 'render-blocking-resources', providerAuditId: 'render-blocking-insight', savings: 0, score: 1 },
      { id: 'unused-javascript', savings: 0, score: 1, unit: 'bytes' },
      { id: 'unused-css-rules', savings: null, score: null },
      { id: 'uses-optimized-images', providerAuditId: 'image-delivery-insight', savings: null, score: null },
    ])
    expect(toStoredPageSpeedResult(result.desktop!)).toHaveProperty('resourceAudits', result.desktop!.resourceAudits)
  })

  it('prefers a consolidated image insight without duplicating replaced audit savings', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(lighthouseBody({ lighthouseResult: {
      categories: { performance: { score: 0.9 } }, audits: {
        'image-delivery-insight': { score: 0, details: { debugData: { wastedBytes: 100_000 } } },
        'uses-optimized-images': { score: 0, details: { overallSavingsBytes: 60_000 } },
        'modern-image-formats': { score: 0, details: { overallSavingsBytes: 90_000 } },
      },
    } })), { status: 200 }))
    const result = await fetchPageSpeedData('https://overlap.example', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(result.desktop?.opportunities).toEqual([{ id: 'uses-optimized-images', title: 'image-delivery-insight', savings: 100_000 }])
  })

  it('keeps INP unknown when field data is absent, even if a lab-shaped INP audit is supplied', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(lighthouseBody({ loadingExperience: undefined })), { status: 200 }))
    const result = await fetchPageSpeedData('https://no-field.example', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile?.inp).toBeNull()
  })

  it('retains field INP scope and does not attribute origin data to the checked page', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(lighthouseBody({ loadingExperience: undefined,
      originLoadingExperience: { id: 'https://example.com/', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 650 } } },
    })), { status: 200 }))
    const result = await fetchPageSpeedData('https://example.com/pricing', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    const { runPerformanceChecks } = await import('../checks/performance')
    expect(runPerformanceChecks(null, result.mobile)).toMatchObject([{ checkId: 'inp-critical',
      problem: expect.stringContaining('Origin-level'), evidence: expect.stringContaining('origin scope (https://example.com/), trailing 28 days') }])
  })

  it('uses cached results without re-fetching', async () => {
    const cached = toStoredPageSpeedResult({
      strategy: 'desktop',
      score: 88,
      lcp: 1000,
      cls: 0,
      fcp: 500,
      tbt: 0,
      inp: 0,
      opportunities: [],
      failedAccessibilityAudits: [],
      diagnostics: {},
      raw: {},
      crux: null,
    })
    auditCache.set('pagespeed:https://example.com:desktop:desktop', { result: { ...cached, raw: {} } }, 60_000)
    auditCache.set('pagespeed:https://example.com:mobile:mobile', { result: { ...cached, raw: {} } }, 60_000)

    const result = await fetchPageSpeedData('https://example.com')
    assert.equal(result.desktop?.score, 88)
    assert.equal(result.mobile?.score, 88)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports errors when the API returns a non-ok status', async () => {
    fetchMock.mockResolvedValue(new Response('rate limited', { status: 429 }))
    const result = await fetchPageSpeedData('https://example.com')
    assert.equal(result.desktop, null)
    assert.match(result.desktopError ?? '', /429/)
    assert.match(result.mobileError ?? '', /429/)
  })

  it('retries a retryable error and succeeds on the second attempt', async () => {
    fetchMock
      .mockImplementationOnce(async () => new Response('busy', { status: 500 }))
      .mockImplementationOnce(async () => new Response('busy', { status: 500 }))
      .mockImplementation(async () => okApiResponse())
    const result = await fetchPageSpeedData('https://example.com')
    assert.equal(result.desktop?.score, 85)
    assert.equal(result.mobile?.score, 85)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('caches a typed failure and reports it on the next call', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 503 }))
    const first = await fetchPageSpeedData('https://example.com')
    assert.equal(first.desktop, null)

    fetchMock.mockClear()
    const second = await fetchPageSpeedData('https://example.com')
    expect(fetchMock).not.toHaveBeenCalled()
    assert.equal(second.desktop, null)
    assert.equal(second.desktopError, first.desktopError)
    expect(second.desktopFailure).toEqual({ code: 'PROVIDER_UNAVAILABLE', retryable: true })
  })

  it.each(['PROTOCOL_TIMEOUT', 'ERRORED_DOCUMENT_REQUEST'])('retains independent field evidence after lab runtime failure %s', async code => {
    const payload = lighthouseBody()
    payload.lighthouseResult = { ...payload.lighthouseResult as object, runtimeError: { code } }
    fetchMock.mockResolvedValueOnce(Response.json(payload))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile).toMatchObject({ score: null, lcp: null, cls: null, fcp: null, tbt: null, inp: 160,
      opportunities: [], resourceAudits: [], tapTargetAudits: [], failedAccessibilityAudits: [] })
    expect(result.mobileFailure).toEqual({ code: 'MEASUREMENT_INCOMPLETE', retryable: code === 'PROTOCOL_TIMEOUT' })
    expect(pageSpeedSchema.safeParse(result.mobile).success).toBe(true)
    expect(recordInpObservation(result.mobile!)).toMatchObject({ complete: true, passed: true, disposition: 'observed' })
    const cached = await fetchPageSpeedData('https://example.com/', undefined, { strategies: ['mobile'] })
    expect(cached).toEqual(result)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, null, { runtimeError: { code: 'PROTOCOL_TIMEOUT' } }, { categories: [], audits: false }])(
    'keeps independently scoped field data when the lab container is missing or invalid: %j', async lighthouse => {
      fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ lighthouseResult: lighthouse })))
      const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
      expect(result.mobile).toMatchObject({ score: null, lcp: null, inp: 160 })
      expect(result.mobileFailure).toMatchObject({ code: lighthouse && 'runtimeError' in lighthouse ? 'MEASUREMENT_INCOMPLETE' : 'PROVIDER_RESPONSE_INVALID' })
    })

  it('never retains foreign field or lab facts after a runtime failure', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({
      lighthouseResult: { runtimeError: { code: 'PROTOCOL_TIMEOUT' } },
      loadingExperience: { id: 'https://foreign.example/', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } },
    })))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile).toBeNull()
    expect(result.mobileFailure).toEqual({ code: 'MEASUREMENT_INCOMPLETE', retryable: true })
  })

  it('does not use a foreign lab redirect to authorize unrelated field evidence', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({
      lighthouseResult: { requestedUrl: 'https://foreign.example/', finalUrl: 'https://foreign.example/', runtimeError: { code: 'PROTOCOL_TIMEOUT' } },
      loadingExperience: { id: 'https://foreign.example/', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } },
    })))
    const result = await fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile).toBeNull()
    expect(result.mobileFailure).toEqual({ code: 'PROVIDER_RESPONSE_INVALID', retryable: false })
  })

  it('retains field facts from an earlier inline attempt if the final retry has no measurement', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ lighthouseResult: { runtimeError: { code: 'PROTOCOL_TIMEOUT' } } })))
      .mockResolvedValueOnce(new Response('Unavailable', { status: 503 }))
    const pending = fetchPageSpeedData('https://example.com/', undefined, { fresh: true, strategies: ['mobile'] })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await pending).toMatchObject({ mobile: { score: null, lcp: null, inp: 160 }, mobileFailure: { code: 'PROVIDER_UNAVAILABLE', retryable: true } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    auditCache.clear()
  })

  it('aborts immediately when the signal is already aborted', async () => {
    const signal = AbortSignal.abort()
    const result = await fetchPageSpeedData('https://example.com', signal)
    assert.equal(result.desktop, null)
    assert.equal(result.mobile, null)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns null results when crux data is absent', async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            lighthouseResult: {
              categories: { performance: { score: 0.9 } },
              audits: {},
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
    )
    const result = await fetchPageSpeedData('https://example.com')
    assert.equal(result.desktop?.score, 90)
    assert.equal(result.desktop?.crux, null)
    assert.equal(result.desktop?.lcp, null)
  })

  it('retains zero lab measurements and does not mistake malformed responses for measurements', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(lighthouseBody({ lighthouseResult: {
      categories: { performance: { score: 0 } }, audits: {
        'cumulative-layout-shift': { numericValue: 0 }, 'total-blocking-time': { numericValue: 0 },
      },
    } })), { status: 200 }))
    const zero = await fetchPageSpeedData('https://zero.example', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(zero.desktop).toMatchObject({ score: 0, cls: 0, tbt: 0 })
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const invalid = await fetchPageSpeedData('https://invalid.example', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(invalid.desktop).toBeNull()
    expect(invalid.desktopFailure).toEqual({ code: 'PROVIDER_RESPONSE_INVALID', retryable: false })
  })

  it('returns per-device transient failure and provider retry timing without inline replay', async () => {
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 429, headers: { 'retry-after': '120' } }))
    const result = await fetchPageSpeedData('https://retry.example', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.mobileFailure).toEqual({ code: 'PROVIDER_QUOTA', retryable: true, retryAfterMs: 120_000 })
    expect(result.desktopFailure).toBeUndefined()
    expect(result.desktopError).toBeUndefined()
  })

  it('retains origin INP alongside independent page metrics through stored evidence and evaluation', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({
      lighthouseResult: { categories: { performance: { score: 0.9 } }, audits: { 'largest-contentful-paint': { numericValue: 5000 } } },
      loadingExperience: { id: 'https://example.com/page', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1400 } } },
      originLoadingExperience: { id: 'https://example.com/', metrics: {
        INTERACTION_TO_NEXT_PAINT: { percentile: 800 }, LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2800 },
      } },
    })))
    const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile?.inp).toBe(800)
    const stored = pageSpeedSchema.parse({ ...toStoredPageSpeedResult(result.mobile!), raw: {} })
    expect(runInpChecks(stored)[0]).toMatchObject({ checkId: 'inp-critical', problem: expect.stringContaining('Origin-level') })
    expect(runInpChecks(stored)[0].evidence).toContain('origin scope (https://example.com/)')
    expect(recordInpObservation(stored)).toMatchObject({ complete: true, passed: false, disposition: 'observed',
      observed: expect.stringContaining('origin scope') })
    expect(runPerformanceChecks(stored, null)[0].evidence).toContain('CrUX page (p75, 28 days): 1.4s')
  })

  it('honors an explicit origin fallback inside the page experience record', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ loadingExperience: {
      id: 'https://example.com/', origin_fallback: true, metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 800 } },
    } })))
    const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(runInpChecks(result.mobile!)[0].evidence).toContain('origin scope')
    expect(recordInpObservation(result.mobile!).observed).toContain('origin scope')
  })

  it('retains independent valid metrics when a sibling is malformed and ignores unknown metric names', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ loadingExperience: {
      id: 'https://example.com/page', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1400 },
        INTERACTION_TO_NEXT_PAINT: { percentile: 'not measured' }, FUTURE_METRIC: { percentile: 10 } },
    }, originLoadingExperience: { id: 'https://example.com/', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 800 } } } })))
    const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(readCruxMetric(result.mobile!.crux, 'lcp')).toMatchObject({ value: 1400, cohort: { scope: 'page' } })
    expect(readCruxMetric(result.mobile!.crux, 'inp')).toMatchObject({ value: 800, cohort: { scope: 'origin' } })
  })

  it('prefers a measured page value of zero over an origin failure without merging their scope', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(lighthouseBody({ loadingExperience: {
      id: 'https://example.com/page', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 0 } },
    }, originLoadingExperience: { id: 'https://example.com/', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 800 } } } })))
    const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['mobile'], singleAttempt: true })
    expect(result.mobile!.inp).toBe(0)
    expect(runInpChecks(result.mobile!)).toEqual([])
    expect(recordInpObservation(result.mobile!)).toMatchObject({ passed: true, complete: true, disposition: 'observed',
      observed: expect.stringContaining('0ms, page scope') })
  })

  it('reads historical single-cohort evidence without inventing its missing source scope', () => {
    const stored = pageSpeedSchema.parse({ strategy: 'mobile', score: 90, lcp: 1400, cls: 0.02, fcp: 800, tbt: 0, inp: 800,
      opportunities: [], failedAccessibilityAudits: [], diagnostics: {}, raw: {}, crux: {
        lcp: 1400, cls: 0.02, fcp: 800, inp: 800, ttfb: 100, formFactor: 'PHONE', effectiveConnectionType: '4G',
      } })
    const field = readCruxMetric(stored.crux, 'inp')!
    expect(field.value).toBe(800)
    expect(field.cohort.scope).toBeUndefined()
    expect(field.cohort.url).toBeUndefined()
    expect(recordInpObservation(stored)).toMatchObject({ complete: true, passed: false, disposition: 'observed',
      observed: expect.stringContaining('unknown scope') })
    expect(runInpChecks(stored)[0].evidence).toContain('unknown scope')
  })

  it('labels origin-only field data rather than attributing it to the requested page', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(lighthouseBody({ loadingExperience: { id: 'https://example.com/page', metrics: {} },
      originLoadingExperience: { id: 'https://example.com/', metrics: { CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 0 } } } })), { status: 200 }))
    const result = await fetchPageSpeedData('https://example.com/page', undefined, { fresh: true, strategies: ['desktop'], singleAttempt: true })
    expect(readCruxMetric(result.desktop!.crux, 'cls')).toMatchObject({ value: 0,
      cohort: { scope: 'origin', url: 'https://example.com/', reportingWindowDays: 28 } })
  })
})
