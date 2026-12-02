// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startScanWithHandoff } from '@/lib/audit/start-scan-handoff'

describe('startScanWithHandoff', () => {
  const navigate = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('opens the Site board when siteId is present', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reportId: 'report-1',
        siteId: 'site-1',
        siteUrl: '/sites/site-1',
        status: 'QUEUED',
      }),
    }))

    const result = await startScanWithHandoff({
      url: 'https://example.com',
      body: { url: 'https://example.com' },
      navigate,
    })

    expect(result).toEqual({ ok: true, reportId: 'report-1', siteId: 'site-1' })
    expect(navigate).toHaveBeenCalledOnce()
    expect(navigate).toHaveBeenCalledWith('/sites/site-1')
    expect(JSON.parse(localStorage.getItem('ff:active-check')!)).toMatchObject({
      siteId: 'site-1',
      auditId: 'report-1',
    })
  })

  it('continues once after the server prepares the private visitor', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: 'CHECK_VISITOR_PREPARED' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ siteId: 'private-site', reportId: 'private-check' }, { status: 201 }))
    vi.stubGlobal('fetch', request)

    const body = { url: 'https://example.com/' }
    await expect(startScanWithHandoff({ url: body.url, body, navigate }))
      .resolves.toEqual({ ok: true, siteId: 'private-site', reportId: 'private-check' })
    expect(request).toHaveBeenCalledTimes(2)
    for (const [path, options] of request.mock.calls) {
      expect(path).toBe('/api/checks')
      expect(options).toMatchObject({
        method: 'POST', body: JSON.stringify(body), headers: { 'x-fixflags-check-visitor': '1' },
      })
    }
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/sites/private-site')
  })

  it('shows how to proceed when necessary cookies remain unavailable', async () => {
    const request = vi.fn(() => Promise.resolve(Response.json({ code: 'CHECK_VISITOR_PREPARED' }, { status: 409 })))
    vi.stubGlobal('fetch', request)
    await expect(startScanWithHandoff({ url: 'https://example.com/', body: {}, navigate })).resolves.toMatchObject({
      ok: false, code: 'CHECK_VISITOR_PREPARED', message: expect.stringContaining('cookies'),
    })
    expect(request).toHaveBeenCalledTimes(2)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('abandons the handoff without admitting a check when the initiating view is gone', async () => {
    const owner = new AbortController()
    const request = vi.fn().mockResolvedValue({ status: 409, json: async () => {
      owner.abort()
      return { code: 'CHECK_VISITOR_PREPARED' }
    } })
    vi.stubGlobal('fetch', request)
    await expect(startScanWithHandoff({ url: 'https://example.com/', body: {}, navigate, signal: owner.signal }))
      .resolves.toMatchObject({ ok: false })
    expect(request).toHaveBeenCalledOnce()
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(['visitor', 'network', 'unknown'])('parses the supported anonymous limit scope: %s', async anonymousLimit => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ code: 'AUTH_REQUIRED', message: 'Continue with a free account.',
      action: 'signup', anonymousLimit }, { status: 402 })))

    const result = await startScanWithHandoff({ url: 'https://example.com/', body: {}, navigate })
    expect(result).toMatchObject({ ok: false, code: 'AUTH_REQUIRED', action: 'signup', status: 402 })
    if (anonymousLimit === 'unknown') expect(result).not.toHaveProperty('anonymousLimit')
    else expect(result).toHaveProperty('anonymousLimit', anonymousLimit)
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(['headers', 'body'] as const)('retires an abandoned %s read without publishing a late handoff', async phase => {
    const owner = new AbortController(), onStarted = vi.fn()
    let finish!: (value: Response | { siteId: string; reportId: string }) => void
    const delayed = new Promise<Response | { siteId: string; reportId: string }>(resolve => { finish = resolve })
    const fetcher = vi.fn().mockImplementation(() => phase === 'headers' ? delayed : Promise.resolve({ ok: true, json: () => delayed }))
    vi.stubGlobal('fetch', fetcher)
    const pending = startScanWithHandoff({ url: 'https://example.com', body: {}, signal: owner.signal, navigate, onStarted })
    await Promise.resolve(); await Promise.resolve()
    owner.abort()
    expect(await pending).toMatchObject({ ok: false })
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true)
    finish(phase === 'headers' ? Response.json({ siteId: 'retired', reportId: 'retired-audit' }) : { siteId: 'retired', reportId: 'retired-audit' })
    await Promise.resolve(); await Promise.resolve()
    expect(navigate).not.toHaveBeenCalled()
    expect(onStarted).not.toHaveBeenCalled()
    expect(localStorage.getItem('ff:active-check')).toBeNull()
  })

  it('does not begin a request whose control is already retired', async () => {
    const owner = new AbortController(), fetcher = vi.fn()
    owner.abort()
    vi.stubGlobal('fetch', fetcher)
    expect(await startScanWithHandoff({ url: 'https://example.com', body: {}, signal: owner.signal, navigate })).toMatchObject({ ok: false })
    expect(fetcher).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('does not overwrite a newer active Site after navigation retires the initiating view', async () => {
    const owner = new AbortController()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ siteId: 'first', reportId: 'first-audit' })))
    const result = await startScanWithHandoff({ url: 'https://example.com', body: {}, signal: owner.signal,
      navigate: href => {
        navigate(href)
        owner.abort()
        localStorage.setItem('ff:active-check', JSON.stringify({ siteId: 'newer', auditId: 'newer-audit' }))
      } })
    expect(result).toMatchObject({ ok: true, siteId: 'first' })
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/sites/first')
    expect(JSON.parse(localStorage.getItem('ff:active-check')!)).toEqual({ siteId: 'newer', auditId: 'newer-audit' })
  })

  it('navigates to the Site board from an update-review response with siteId', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reportId: 'child-1',
        parentReportId: 'parent-1',
        siteId: 'site-1',
        siteUrl: '/sites/site-1',
        status: 'QUEUED',
      }),
    }))

    const result = await startScanWithHandoff({
      url: 'https://example.com',
      endpoint: '/api/reports/parent-1/re-check',
      body: {},
      navigate,
    })

    expect(result).toEqual({ ok: true, reportId: 'child-1', siteId: 'site-1' })
    expect(navigate).toHaveBeenCalledWith('/sites/site-1')
  })

  it('fails closed when creation omits siteId (no /report fallback)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reportId: 'report-1',
        status: 'QUEUED',
      }),
    }))

    const result = await startScanWithHandoff({
      url: 'https://example.com',
      body: { url: 'https://example.com' },
      navigate,
    })

    expect(result).toEqual(expect.objectContaining({
      ok: false,
      code: 'SITE_HANDOFF_MISSING',
    }))
    expect(navigate).not.toHaveBeenCalled()
  })

  it('returns a recoverable error when creation omits both ids', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'QUEUED' }),
    }))

    const result = await startScanWithHandoff({
      url: 'https://example.com',
      body: { url: 'https://example.com' },
      navigate,
    })

    expect(result).toEqual(expect.objectContaining({
      ok: false,
      code: 'SITE_HANDOFF_MISSING',
    }))
    expect(navigate).not.toHaveBeenCalled()
  })

  it('keeps API failures on the originating control', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Workers are unavailable.' }),
    }))

    const result = await startScanWithHandoff({
      url: 'https://example.com',
      body: { url: 'https://example.com' },
      navigate,
    })

    expect(result).toEqual(expect.objectContaining({
      ok: false,
      status: 503,
    }))
    expect(navigate).not.toHaveBeenCalled()
  })

  it('opens an admitted Site even when optional start analytics throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ siteId: 'site-1', reportId: 'audit-1' })))
    const onStarted = vi.fn(() => { throw new Error('Analytics unavailable') })
    await expect(startScanWithHandoff({ url: 'https://example.com', body: { url: 'https://example.com' }, navigate, onStarted }))
      .resolves.toMatchObject({ ok: true, siteId: 'site-1' })
    expect(onStarted).toHaveBeenCalledOnce()
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/sites/site-1')
  })

  it('preserves a consumed API error body and its plan action', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'Choose a plan for another Site.',
      code: 'SITE_LIMIT', action: 'upgrade' }, { status: 402 })))
    await expect(startScanWithHandoff({ url: 'https://example.com', body: {}, navigate })).resolves.toEqual({
      ok: false, status: 402, code: 'SITE_LIMIT', action: 'upgrade', message: 'Choose a plan for another Site.',
    })
    expect(navigate).not.toHaveBeenCalled()
  })

  it('does not call a refused platform request queued when its body supplies no admission evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Platform rate limit', { status: 429, headers: { 'Retry-After': '90' } })))
    const result = await startScanWithHandoff({ url: 'https://example.com', body: {}, navigate })
    expect(result).toMatchObject({ ok: false, status: 429, code: 'RATE_LIMITED' })
    if (result.ok) throw new Error('Expected refusal')
    expect(result.message).toContain('2 minutes')
    expect(result.message).not.toMatch(/queued/i)
    expect(result.action).not.toBe('queued')
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(['headers', 'body'] as const)('releases a stalled %s request without handing off its late result', async phase => {
    vi.useFakeTimers()
    let finishHeaders!: (response: Response) => void, finishBody!: (body: unknown) => void
    const onStarted = vi.fn()
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finishHeaders = resolve })))
    let completed = false
    const pending = startScanWithHandoff({ url: 'https://example.com', body: {}, navigate, onStarted })
      .then(result => { completed = true; return result })
    await vi.advanceTimersByTimeAsync(20_000)
    if (phase === 'body') {
      finishHeaders({ ok: true, json: () => new Promise(resolve => { finishBody = resolve }) } as Response)
      await vi.advanceTimersByTimeAsync(0)
    }
    await vi.advanceTimersByTimeAsync(10_000)
    expect(completed).toBe(true)
    expect(await pending).toMatchObject({ ok: false })
    if (phase === 'headers') finishHeaders(Response.json({ siteId: 'late-site' }))
    else finishBody({ siteId: 'late-site' })
    await vi.advanceTimersByTimeAsync(0)
    expect(navigate).not.toHaveBeenCalled()
    expect(onStarted).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
