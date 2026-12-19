import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { archivePreviews, previewDatabase, waitForPreviewWrites } from './support/preview-archive'
import { CHECK_VISITOR_HANDOFF } from '../lib/audit/check-visitor-handoff'
import type { SiteResultsGateView } from '../lib/sites/results-gate-contract'

test('six independent visitors see progressive evidence and complete their free checks', async ({ browser, baseURL, request }) => {
  test.skip(process.env.FIXFLAGS_LOCAL_RELIABILITY_PROOF !== '1', 'Isolated local worker and fixture only')
  test.setTimeout(210_000)
  const runtime = JSON.parse(await readFile('.cache/customer-reliability-runtime.json', 'utf8'))
  for (const origin of [baseURL, runtime.fixtureOrigin]) {
    if (!origin || !['localhost', '127.0.0.1'].includes(new URL(origin).hostname)) throw new Error('Local fixtures required')
  }
  const db = previewDatabase()
  const configured = await request.post(`${runtime.fixtureOrigin}/control`, {
    headers: { Authorization: `Bearer ${runtime.token}` }, data: { fixtureEnabled: true, broken: false, missingTitle: true },
  })
  expect(configured.ok()).toBe(true)
  const contexts = await Promise.all(Array.from({ length: 6 }, () => browser.newContext()))
  try {
    const pages = await Promise.all(contexts.map(async context => {
      const page = await context.newPage()
      await page.goto(new URL('/new', baseURL).href)
      return page
    }))
    const results = await Promise.all(pages.map((page, index) => page.evaluate(async ({ handoff, url, client }) => {
      const start = performance.now()
      const elapsed = () => Math.round(performance.now() - start)
      const submit = () => fetch('/api/checks', {
        method: 'POST', headers: { 'content-type': 'application/json', [handoff.header]: handoff.version, 'x-forwarded-for': client },
        body: JSON.stringify({ url }),
      })
      if ((await submit()).status !== handoff.preparedStatus) throw new Error('Expected independent visitor handoff')
      const created = await submit()
      if (created.status !== 201) throw new Error('Admission failed ' + created.status)
      const { siteId, reportId, reused } = await created.json()
      if (!siteId || !reportId || reused) throw new Error('Expected a fresh check')
      let firstMs: number | undefined
      while (elapsed() < 180_000) {
        const response = await fetch('/api/sites/' + siteId, { cache: 'no-store' })
        if (!response.ok || response.headers.get('cache-control') !== 'private, no-store') throw new Error('Invalid private preview')
        const view = await response.json() as SiteResultsGateView
        if (view.kind !== 'results_gate' || 'flags' in view || 'audit' in view) throw new Error('Unexpected report access')
        if (view.observations.length && firstMs === undefined) firstMs = elapsed()
        if (view.state === 'ready') return { siteId, reportId, firstMs, readyMs: elapsed(), view }
        if (view.state !== 'running') throw new Error('Unexpected check state ' + view.state)
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      throw new Error('Local check did not finish')
    }, { handoff: CHECK_VISITOR_HANDOFF, url: `https://example.com${runtime.prefix}/service?sample=${index + 1}`,
      client: '192.0.2.' + (index + 1) })))
    expect(new Set(results.map(r => r.reportId)).size).toBe(contexts.length)
    expect(new Set(results.map(r => r.siteId)).size).toBe(contexts.length)
    for (const result of results) {
      expect(result.view.observations.length).toBeGreaterThan(0)
      expect(result.firstMs).toBeLessThan(result.readyMs)
    }
    console.log('Local free check timings', results.map(({ firstMs, readyMs }) => ({ firstMs, readyMs })))
    const auditId = { in: results.map(result => result.reportId) }
    await waitForPreviewWrites(db, auditId.in)
    const readAll = () => Promise.all(pages.map((page, i) => page.evaluate(async id =>
      (await fetch('/api/sites/' + id, { cache: 'no-store' })).json() as Promise<SiteResultsGateView>, results[i].siteId)))
    // The worker can commit its final progress event after the first ready response.
    // Compare customer content at both points, then compare the entire settled
    // response (including the final timestamp) across the storage handoff.
    const settled = await readAll()
    for (const [i, view] of settled.entries()) {
      const initial = results[i].view
      expect(view).toEqual({ ...initial, lastActivityAt: view.lastActivityAt })
      expect(Date.parse(view.lastActivityAt!)).toBeGreaterThanOrEqual(Date.parse(initial.lastActivityAt!))
    }
    await archivePreviews(request, runtime, db, auditId.in)
    const control = await request.get(`${runtime.fixtureOrigin}/control`, {
      headers: { Authorization: `Bearer ${runtime.token}` },
    })
    const keys: string[] = (await control.json()).objects
    expect(keys.filter(key => key.startsWith('private-preview/'))).toHaveLength(results.length)
    expect(await readAll()).toEqual(settled)
    expect(await db.auditRunCost.count({ where: { auditId, llmInputTokens: 0, llmOutputTokens: 0,
      pagespeedUsageComplete: true, pagespeedCalls: 2 } })).toBe(results.length)
  } finally {
    await db.$disconnect()
    await Promise.all(contexts.map(context => context.close()))
  }
})
