import { describe, expect, it, vi } from 'vitest'
import { collectFieldInp, cruxArtifactSchema } from './crux-api'

function record(key: { url: string } | { origin: string }, p75 = 187, formFactor = 'PHONE') {
  return Response.json({ record: { key: { ...key, formFactor }, metrics: { interaction_to_next_paint: { percentiles: { p75 } } },
    collectionPeriod: { firstDate: { year: 2026, month: 10, day: 6 }, lastDate: { year: 2026, month: 11, day: 2 } } } })
}

const page = 'https://example.com/pricing'
function measure(url: string, transport: typeof fetch, apiKey: string | undefined = 'fixture-key') {
  return collectFieldInp(url, { apiKey, transport, signal: new AbortController().signal })
}

describe('direct Chrome UX Report evidence', () => {
  it('requests only mobile INP and stores the exact page and reporting window', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(record({ url: page }, 0))
    const result = await measure(page + '?receipt=private#details', transport)
    expect(cruxArtifactSchema.parse(result)).toEqual({ status: 'measured', requests: 1, httpStatus: 200,
      measurement: { url: page, scope: 'page', value: 0, firstDate: '2026-10-06', lastDate: '2026-11-02' } })
    expect(transport).toHaveBeenCalledExactlyOnceWith('https://chromeuxreport.googleapis.com/v1/records:queryRecord', expect.objectContaining({
      method: 'POST', redirect: 'error', headers: expect.objectContaining({ 'X-Goog-Api-Key': 'fixture-key' }),
      body: JSON.stringify({ url: page, formFactor: 'PHONE', metrics: ['interaction_to_next_paint'] }),
    }))
  })

  it('consults the website origin once when Google confirms a missing page record', async () => {
    const origin = 'https://example.com'
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: { code: 404, status: 'NOT_FOUND' } }, { status: 404 }))
      .mockResolvedValueOnce(record({ origin }))
    expect(await measure(page, transport)).toMatchObject({ status: 'measured', requests: 2, measurement: { scope: 'origin', url: origin } })
    expect(JSON.parse(String(transport.mock.calls[1][1]?.body))).toEqual({ origin, formFactor: 'PHONE', metrics: ['interaction_to_next_paint'] })
  })

  it.each(['foreign site', 'different path', 'incorrect device', 'unexpected origin', 'malformed'])('rejects %s evidence without a second request', async reason => {
    const response = reason === 'malformed' ? new Response('{') : reason === 'unexpected origin' ? record({ origin: 'https://example.com' })
      : record({ url: reason === 'foreign site' ? 'https://another.example.com/pricing' : reason === 'different path' ? page + '/' : page }, 185,
        reason === 'incorrect device' ? 'DESKTOP' : 'PHONE')
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(response)
    expect(await measure(page, transport)).toMatchObject({ status: 'invalid_response', requests: 1 })
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it.each([[403, 'access_denied'], [429, 'quota'], [503, 'unavailable']] as const)(
    'records HTTP %s without another request', async (httpStatus, status) => {
      const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: httpStatus }))
      await expect(measure(page, transport)).resolves.toEqual({ httpStatus, status, requests: 1 })
      expect(transport).toHaveBeenCalledTimes(1)
    })

  it('skips missing credentials, private addresses and expired ownership', async () => {
    const transport = vi.fn<typeof fetch>()
    await expect(measure(page, transport, '')).resolves.toEqual({ status: 'not_configured', requests: 0 })
    await expect(measure('http://127.0.0.1/private', transport)).resolves.toEqual({ status: 'not_eligible', requests: 0 })
    await expect(collectFieldInp(page, { apiKey: 'fixture-key', signal: AbortSignal.abort(), transport })).rejects.toMatchObject({ name: 'AbortError' })
    expect(transport).not.toHaveBeenCalled()
  })
})
