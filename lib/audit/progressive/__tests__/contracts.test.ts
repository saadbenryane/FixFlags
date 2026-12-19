import { queueForTask, priorityForTask, TASK_QUEUES, DELIVERY_RECHECK_MS } from '../queues'
import { describe, expect, it } from 'vitest'
import { retryDecision, validateTaskGraph, readArtifact, serializeArtifact, taskInputSchema } from '../contracts'
import { registerTaskHandlers } from '../registry'
import { initialTaskPlan, pageTaskPlan } from '../graph'
import { CHECK_REGISTRY, supportsExecutionCheckVersion, registeredRepairRecipe } from '../../check-registry'
import { executionSpecSchema } from '@/lib/sites/domain/execution-spec'
import { pageMetadataSchema } from '../snapshots'
import { parseMetadataFromHtml } from '../../metadata'
import { PAGESPEED_REQUEST_TIMEOUT_MS, PAGESPEED_TASK_TIMEOUT_MS } from '../../pagespeed'
import { collectionHandlers } from '../collectors'
import { publicLabRedirectsToSignIn } from '../../performance-measurement'

const input = { pageUrl: 'https://example.com/', position: 0, primary: true, role: 'primary' }
describe('durable bounded work contracts', () => {
  it('does not borrow the previous consent classifier as current overlay proof', () => {
    for (const check of ['overlay-blocks-nav', 'overlay-blocks-cta', 'overlay-blocks-form']) {
      expect(supportsExecutionCheckVersion(check, 1)).toBe(false)
      expect(supportsExecutionCheckVersion(check, 2)).toBe(true)
      expect(registeredRepairRecipe(check)?.checkVersion).toBe(2)
    }
  })
  it('admits engagement API repair through the existing native action collector on every affected page', () => {
    const pageUrl = input.pageUrl, peer = pageUrl + 'contact'
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', browserCollection: 'per-profile-v1',
      targetUrl: pageUrl, environment: 'production', scope: 'DIAGNOSTIC', checks: { 'api-engagement-server-error': 1 }, outcomes: [],
      verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: 'api-engagement-server-error', parentAuditId: 'source', attemptId: 'fix' },
      verificationScopes: [{ pageUrl, phases: ['page_load'] }, { pageUrl: peer, phases: ['page_load'] }] })
    const graph = initialTaskPlan(spec)
    expect(graph.filter(task => task.kind === 'flow').map(task => task.input.pageUrl)).toEqual([pageUrl, peer])
    expect(graph.map(task => task.kind).sort()).toEqual(['browser', 'browser', 'finalize', 'flow', 'flow'])
    validateTaskGraph(graph)
    const split = initialTaskPlan({ ...spec, engagementCollection: 'split-v1',
      verificationScopes: [{ pageUrl, phases: ['page_load'] }, { pageUrl: peer, phases: ['public_action'] }] })
    expect(split.map(task => task.key).sort()).toEqual(['finalize', 'p0:browser', 'p0:network', 'p1:flow'])
    expect(split.find(task => task.key === 'p0:network')?.dependencies).toEqual(['p0:browser'])
    validateTaskGraph(split)
  })
  it('keeps first PageSpeed attempts ahead of retries within the provider task budget', () => {
    expect(PAGESPEED_REQUEST_TIMEOUT_MS).toBe(130_000)
    expect(PAGESPEED_TASK_TIMEOUT_MS).toBe(PAGESPEED_REQUEST_TIMEOUT_MS + 15_000)
    expect(collectionHandlers.find(handler => handler.kind === 'pagespeed')!.timeoutMs).toBe(PAGESPEED_TASK_TIMEOUT_MS)
    const linked = { ...input, primary: false }
    expect(priorityForTask('pagespeed', linked, 0)).toBeLessThan(priorityForTask('pagespeed', input, 1))
    expect(priorityForTask('pagespeed', linked, 1)).toBeLessThan(priorityForTask('pagespeed', input, 2))
    expect(priorityForTask('pagespeed', input, 2)).toBeLessThan(priorityForTask('pagespeed', linked, 2))
    expect(priorityForTask('pagespeed', linked, Number.MAX_SAFE_INTEGER)).toBeLessThan(2 ** 21)
  })
  it('qualifies linked public lab work without delaying the entry page or an admitted field check', () => {
    const spec = { version: 1 as const, targetUrl: input.pageUrl, environment: 'production', scope: 'SITE' as const,
      checks: { 'perf-score-poor': 1, 'mobile-perf-poor': 1 }, outcomes: [], verificationTarget: null }
    const linked = { ...input, pageUrl: input.pageUrl + 'pricing', position: 1, primary: false, role: 'linked' }
    const speedDependencies = (plans: ReturnType<typeof pageTaskPlan>) => plans.filter(task => task.kind === 'pagespeed').map(task => task.dependencies)
    expect(speedDependencies(pageTaskPlan(input, spec))).toEqual([[], []])
    expect(speedDependencies(pageTaskPlan(linked, spec))).toEqual([['p1:http'], ['p1:http']])
    expect(speedDependencies(pageTaskPlan(linked, { ...spec, checks: { ...spec.checks, 'inp-poor': 1 } }))).toEqual([['p1:http'], []])
    expect(speedDependencies(pageTaskPlan(linked, { ...spec, scanAccess: { kind: 'explicit', origin: 'https://example.com' } })))
      .toEqual([[], []])
  })
  it('requires a recorded same-origin sign-in redirect with the exact requested continuation', () => {
    const pageUrl = input.pageUrl + 'checkout?plan=team'
    const signIn = input.pageUrl + 'account/login?next=%2Fcheckout%3Fplan%3Dteam'
    const document = { url: pageUrl, finalUrl: signIn, status: 200, redirects: [signIn] }
    expect(publicLabRedirectsToSignIn(pageUrl, document)).toBe(true)
    for (const finalUrl of [signIn + '&next=/checkout', signIn.replace('example.com', 'other.example'),
      signIn.replace('/login', '/help'), input.pageUrl + 'login', signIn.replace('team', 'other')]) {
      expect(publicLabRedirectsToSignIn(pageUrl, { ...document, finalUrl })).toBe(false)
    }
    expect(publicLabRedirectsToSignIn(pageUrl, { ...document, url: input.pageUrl })).toBe(false)
    expect(publicLabRedirectsToSignIn(pageUrl, { ...document, redirects: [] })).toBe(false)
    expect(publicLabRedirectsToSignIn(pageUrl, { ...document, status: null })).toBe(false)
  })
  it('isolates independent services and prioritizes primary work inside each bounded resource', () => {
    expect(queueForTask('pagespeed', input)).toBe('pagespeed')
    expect(queueForTask('google', input)).toBe('google')
    expect(queueForTask('judge', input)).toBe('provider')
    expect(queueForTask('prescription', input)).toBe('provider')
    expect(TASK_QUEUES.provider.name).toBe('audit-task-provider')
    for (const kind of ['pagespeed', 'google', 'judge'] as const)
      expect(priorityForTask(kind, input)).toBeLessThan(priorityForTask(kind, { ...input, primary: false }))
    expect(priorityForTask('prescription', { ...input, primary: false })).toBeLessThan(priorityForTask('judge', { ...input, primary: false }))
  })

  it('prioritizes the entered page evidence without changing capacity or starving old evaluations', () => {
    const other = { ...input, module: 'security' }
    for (const checkModule of ['page-response', 'metadata']) {
      const first = { ...input, module: checkModule }
      expect(queueForTask('check', first)).toBe('evaluate')
      expect(priorityForTask('check', first)).toBeLessThan(priorityForTask('check', other))
      expect(priorityForTask('check', first)).toBeLessThan(priorityForTask('check', { ...first, primary: false }))
      expect(priorityForTask('check', other, 0, false, 2 * DELIVERY_RECHECK_MS)).toBe(priorityForTask('check', first))
    }
  })

  it('keeps unfinished primary observations ahead of new linked captures while aging prevents starvation', () => {
    const linked = { ...input, primary: false }
    expect(priorityForTask('flow', input)).toBeLessThan(priorityForTask('flow', input, 0, true))
    expect(priorityForTask('flow', input, 0, true)).toBeLessThan(priorityForTask('browser', linked))
    expect(priorityForTask('browser', linked)).toBeLessThan(priorityForTask('flow', linked, 0, true))
    expect(priorityForTask('browser', linked, 0, false, 2 * DELIVERY_RECHECK_MS))
      .toBeLessThan(priorityForTask('flow', input, 0, true))
  })

  it('isolates pricing navigation from the primary action and selects only its original scope for repair', () => {
    const spec = { version: 1 as const, engine: 'progressive-v1' as const, targetUrl: input.pageUrl, environment: 'production', scope: 'SITE' as const,
      checks: { 'flow-pricing-nav-broken': 1, 'flow-cta-dead-end': 1 }, outcomes: [], verificationTarget: null }
    const graph = pageTaskPlan({ ...input, role: 'primary' }, spec)
    const pricing = graph.find(task => task.input.module === 'pricing-navigation')!, primary = graph.find(task => task.key === 'p0:flow')!
    expect(pricing).toMatchObject({ kind: 'flow', dependencies: [] })
    expect(primary.dependencies).not.toContain(pricing.key)
    expect(pricing.dependencies).not.toContain(primary.key)
    expect(pageTaskPlan({ ...input, role: 'primary' }, { ...spec, checks: { 'overlay-blocks-nav': 1 } }).some(task => task.key === 'p0:pricing-navigation')).toBe(true)
    const repair = initialTaskPlan({ ...spec, scope: 'DIAGNOSTIC', checks: { 'flow-pricing-nav-broken': 1 },
      verificationScopes: [{ pageUrl: input.pageUrl, phases: ['public_action'] }],
      verificationTarget: { kind: 'DIAGNOSTIC', checkId: 'flow-pricing-nav-broken', pageUrl: input.pageUrl, parentAuditId: 'source', attemptId: 'repair' } })
    expect(repair.map(task => task.key).sort()).toEqual(['finalize', 'p0:pricing-navigation'])
    validateTaskGraph(repair)
  })
  it('preserves bounded rendered-copy evidence across the persisted metadata contract', () => {
    const metadata = parseMetadataFromHtml('<h1 hidden>Retired promise</h1><h1>Useful service for teams</h1>', input.pageUrl)
    const renderedCopy = { version: 1 as const, pageUrl: input.pageUrl, pageText: 'Useful service for teams', h1s: ['Useful service for teams'], h2s: [], complete: true, textTruncated: false }
    const stored = pageMetadataSchema.parse({ ...metadata, renderedCopy })
    expect(stored.renderedCopy).toEqual(renderedCopy)
    expect(pageMetadataSchema.parse(metadata).renderedCopy).toBeUndefined()
    expect(pageMetadataSchema.parse({ ...metadata, renderedCopy: null }).renderedCopy).toBeNull()
    expect(pageMetadataSchema.safeParse({ ...metadata, renderedCopy: { ...renderedCopy, pageText: 'x'.repeat(8001) } }).success).toBe(false)
  })
  it('starts retained Site pages independently of entry-page discovery and preserves their admitted navigation URLs', () => {
    const monitoringPages = [input.pageUrl, 'https://example.com/pricing?mode=original#step']
    const spec = { version: 1 as const, engine: 'progressive-v1' as const, targetUrl: input.pageUrl, environment: 'production', scope: 'SITE' as const,
      reviewDepth: 2 as const, checks: { 'title-missing': 1 }, monitoringPages, outcomes: [], verificationTarget: null }
    const graph = initialTaskPlan(spec)
    expect(graph.filter(task => task.kind === 'browser').map(task => task.input.pageUrl)).toEqual(monitoringPages)
    expect(graph.filter(task => task.kind === 'browser').every(task => task.dependencies.length === 0)).toBe(true)
    expect(graph.find(task => task.kind === 'cross-page')!.dependencies).toContain('p1:search')
    expect(initialTaskPlan({ ...spec, reviewDepth: 1 }).filter(task => task.kind === 'browser')).toHaveLength(1)
    expect(() => executionSpecSchema.parse({ ...spec, scope: 'OUTCOMES' })).toThrow('monitoring page scope')
    validateTaskGraph(graph)
  })
  it('separates profile dependencies while retaining historical browser plans and the full catalog', () => {
    const base = { version: 1 as const, engine: 'progressive-v1' as const, targetUrl: input.pageUrl, environment: 'production', scope: 'SITE' as const,
      checks: { 'title-missing': 1, 'mobile-input-zoom': 2, 'console-errors-some': 1 }, outcomes: [], verificationTarget: null }
    const legacy = pageTaskPlan(input, base)
    expect(legacy.filter(task => task.kind === 'browser')).toHaveLength(1)
    expect(legacy.find(task => task.key === 'p0:browser')!.input.device).toBeUndefined()
    const graph = pageTaskPlan(input, { ...base, browserCollection: 'per-profile-v1' })
    expect(graph.filter(task => task.kind === 'browser').map(task => task.input.device)).toEqual(['desktop', 'mobile'])
    expect(graph.find(task => task.key === 'p0:metadata')!.dependencies).toEqual(['p0:browser'])
    expect(graph.find(task => task.key === 'p0:console')!.dependencies).toEqual(['p0:browser', 'p0:browser-mobile'])
    expect(graph.find(task => task.key === 'p0:mobile-ux-quality')!.dependencies).toEqual(['p0:browser-mobile'])
    expect(pageTaskPlan(input, { ...base, browserCollection: 'per-profile-v1', checks: { 'title-missing': 1 } })
      .filter(task => task.kind === 'browser')).toHaveLength(1)
    const pages = Array.from({ length: 24 }, (_, i) => i ? input.pageUrl + 'page-' + i : input.pageUrl)
    const full = initialTaskPlan({ ...base, browserCollection: 'per-profile-v1', fieldCollection: 'crux-v1', reviewDepth: 3,
      monitoringPages: pages, monitoringEntryPages: pages,
      outcomes: Array.from({ length: 45 }, (_, i) => ({ id: 'availability-' + i, kind: 'AVAILABILITY', expectation: null,
        bindingPolicy: 'ALL_REQUIRED', bindings: [{ key: 'http', version: 1, mechanism: 'HTTP_AVAILABILITY', required: true, config: { startUrl: input.pageUrl } }] })),
      checks: Object.fromEntries(Object.entries(CHECK_REGISTRY).map(([id, check]) => [id, check.version])) })
    expect(full.filter(task => task.kind === 'browser')).toHaveLength(48)
    expect(full.filter(task => task.kind === 'crux')).toHaveLength(24)
    validateTaskGraph(full)
  })
  it('keeps entry behavior on retained pages without duplicating bindings or deepening discovered-only pages', () => {
    const pages = [input.pageUrl, 'https://example.com/pricing/?plan=team#choose', 'https://example.com/about']
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: input.pageUrl,
      environment: 'production', reviewDepth: 2, monitoringPages: pages, monitoringEntryPages: pages.slice(0, 2),
      checks: { 'flow-pricing-nav-broken': 1 }, verificationTarget: null, outcomes: [{ id: 'checkout', kind: 'CHECKOUT', expectation: null,
        bindingPolicy: 'ALL_REQUIRED', bindings: [{ key: 'authorized', version: 1, mechanism: 'BROWSER_JOURNEY', required: true, config: {} }] }] })
    const graph = initialTaskPlan(spec)
    for (const key of ['flow', 'pricing-navigation', 'slow-replay', 'journeys']) {
      expect(graph.find(task => task.key === 'p1:' + key)).toMatchObject({ input: { pageUrl: pages[1], primary: false, role: 'linked' } })
      expect(graph.some(task => task.key === 'p2:' + key)).toBe(false)
    }
    expect(graph.filter(task => task.kind === 'bindings')).toHaveLength(1)
    validateTaskGraph(graph)
    const performance = initialTaskPlan({ ...spec, scope: 'CATEGORY', monitoringPages: undefined,
      category: { area: 'performance', sourceAuditId: 'full', pages } })
    expect(performance.filter(task => task.kind === 'slow-replay').map(task => task.input.pageUrl)).toEqual(pages.slice(0, 2))
    expect(performance.some(task => ['journeys', 'bindings', 'flow'].includes(task.kind))).toBe(false)
    validateTaskGraph(performance)
    for (const changed of [{ monitoringEntryPages: [pages[1], pages[1]] }, { monitoringEntryPages: ['https://foreign.example/'] },
      { scope: 'OUTCOMES', monitoringPages: undefined }, { monitoringEntryPages: Array.from({ length: 25 }, () => input.pageUrl) }])
      expect(executionSpecSchema.safeParse({ ...spec, ...changed }).success).toBe(false)
    expect(executionSpecSchema.safeParse({ ...spec, monitoringEntryPages: undefined }).success).toBe(true)
  })
  it('retains each admitted behavior without promoting its page to unrelated work', () => {
    const pages = [input.pageUrl, 'https://example.com/pricing/']
    for (const behavior of ['flow', 'pricing-navigation', 'slow-replay', 'journeys'] as const) {
      const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: input.pageUrl,
        environment: 'production', reviewDepth: 2, monitoringPages: pages,
        monitoringBehaviors: [{ pageUrl: pages[1], behaviors: [behavior] }], checks: {}, outcomes: [], verificationTarget: null })
      const graph = initialTaskPlan(spec)
      for (const kind of ['flow', 'pricing-navigation', 'slow-replay', 'journeys'])
        expect(graph.some(task => task.key === 'p1:' + kind), behavior + ':' + kind).toBe(kind === behavior)
      expect(graph.find(task => task.key === 'p1:' + behavior)).toMatchObject({ input: { pageUrl: pages[1], primary: false, role: 'linked' } })
      validateTaskGraph(graph)
      for (const scopes of [
        [{ pageUrl: pages[1], behaviors: [behavior, behavior] }],
        [{ pageUrl: pages[1], behaviors: [behavior] }, { pageUrl: pages[1], behaviors: [behavior] }],
        [{ pageUrl: 'https://foreign.example/', behaviors: [behavior] }],
      ]) expect(executionSpecSchema.safeParse({ ...spec, monitoringBehaviors: scopes }).success).toBe(false)
      expect(executionSpecSchema.safeParse({ ...spec, scope: 'OUTCOMES', monitoringPages: undefined }).success).toBe(false)
    }
  })
  it('rechecks all original preview pages with only browser collection and the cross-page comparison', () => {
    const pages = [input.pageUrl, 'https://example.com/pricing', 'https://example.com/features']
    const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: pages[1], environment: 'production', scope: 'DIAGNOSTIC',
      checks: { 'corridor-og-title-drift': 1 }, outcomes: [], verificationScopes: pages.map(pageUrl => ({ pageUrl, phases: ['page_load'] })),
      verificationTarget: { kind: 'DIAGNOSTIC', checkId: 'corridor-og-title-drift', pageUrl: pages[1], attemptId: 'attempt', parentAuditId: 'before' } })
    expect(graph.map(task => task.kind)).toEqual(['browser', 'browser', 'browser', 'cross-page', 'finalize'])
    expect(graph.find(task => task.kind === 'cross-page')!.dependencies).toEqual(['p0:browser', 'p1:browser', 'p2:browser'])
    validateTaskGraph(graph)
  })
  it('plans only the frozen overlay interaction workflow for diagnostic repair', () => {
    for (const phase of ['primary_action', 'pricing_navigation', 'form_validation', 'journey_signup_form']) {
      const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production', scope: 'DIAGNOSTIC',
        checks: { 'overlay-blocks-form': 1 }, outcomes: [], verificationScopes: [{ pageUrl: input.pageUrl, phases: ['page_load'], overlayPhases: [phase] }],
        verificationTarget: { kind: 'DIAGNOSTIC', checkId: 'overlay-blocks-form', pageUrl: input.pageUrl, attemptId: 'attempt', parentAuditId: 'before' } })
      expect(graph.some(task => task.kind === 'overlays'), phase).toBe(false)
      expect(graph.some(task => task.kind === 'pagespeed' || task.kind === 'google'), phase).toBe(false)
      expect(graph.some(task => phase === 'journey_signup_form' ? task.kind === 'journeys' : task.kind === 'flow'), phase).toBe(true)
      validateTaskGraph(graph)
    }
  })
  it('admits independent overlay repair for every originally checked device without navigation work', () => {
    for (const checkId of ['overlay-blocks-nav', 'overlay-blocks-cta', 'overlay-blocks-form']) {
      const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
        scope: 'DIAGNOSTIC', checks: { [checkId]: 1 }, outcomes: [],
        verificationTarget: { kind: 'DIAGNOSTIC', checkId, pageUrl: input.pageUrl, attemptId: 'attempt', parentAuditId: 'before' } })
      expect(graph.map(task => task.kind)).toEqual(['overlays', 'overlays', 'finalize'])
      expect(graph.slice(0, 2).map(task => task.input.device)).toEqual(['desktop', 'mobile'])
      expect(graph.slice(0, 2).every(task => !task.dependencies.length)).toBe(true)
      validateTaskGraph(graph)
    }
  })
  it.each(['search', 'performance', 'conversion', 'security', 'tracking', 'accessibility'] as const)('plans only %s work and its required collectors for every frozen page', area => {
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', browserCollection: 'per-profile-v1', scope: 'CATEGORY', targetUrl: input.pageUrl,
      environment: 'production', category: { area, sourceAuditId: 'full', pages: [input.pageUrl, 'https://example.com/second'] },
      checks: Object.fromEntries(Object.entries(CHECK_REGISTRY).filter(([, definition]) => definition.area === area).map(([id, definition]) => [id, definition.version])),
      outcomes: [], verificationTarget: null })
    const graph = initialTaskPlan(spec)
    validateTaskGraph(graph)
    expect([...new Set(graph.filter(task => task.kind === 'browser').map(task => task.input.pageUrl))]).toEqual(spec.category!.pages)
    for (const collector of graph.filter(task => ['http', 'browser', 'pagespeed'].includes(task.kind)))
      expect(graph.some(task => task.kind !== 'finalize' && task.dependencies.includes(collector.key)), collector.key + ' has no observation consumer').toBe(true)
    if (area === 'search') expect(graph.filter(task => task.kind === 'browser').map(task => task.input.device)).toEqual(['desktop', 'desktop'])
    if (!['search', 'security'].includes(area)) expect(graph.some(task => task.kind === 'http')).toBe(false)
    expect(graph.some(task => ['captures', 'judge'].includes(task.kind))).toBe(false)
    const discovery = graph.filter(task => task.kind === 'discovery')
    expect(discovery).toHaveLength(area === 'search' ? 1 : 0)
    if (area === 'search') {
      expect(discovery[0].dependencies).toEqual(graph.filter(task => task.kind === 'http' || task.kind === 'browser').map(task => task.key))
      expect(graph.at(-1)?.dependencies).toContain(discovery[0].key)
      expect(initialTaskPlan({ ...spec, checks: { 'title-missing': 1 } }).some(task => task.kind === 'discovery')).toBe(false)
    }
    if (area !== 'search') expect(graph.some(task => ['search', 'google', 'search-resources'].includes(task.kind))).toBe(false)
    expect(graph.some(task => task.kind === 'cross-page')).toBe(area === 'search')
    if (area !== 'performance') {
      expect(graph.some(task => task.kind === 'slow-replay')).toBe(false)
      for (const collector of graph.filter(task => task.kind === 'pagespeed'))
        expect(graph.some(task => task.kind === 'check' && task.dependencies.includes(collector.key))).toBe(true)
    }
    if (area === 'tracking' || area === 'conversion') expect(graph.filter(task => task.kind === 'flow' && !task.input.module).map(task => task.input.pageUrl)).toEqual(spec.category!.pages)
    expect(graph.at(-1)?.kind).toBe('finalize')
  })
  it('retains preview work explicitly admitted by historical Conversion category snapshots', () => {
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'CATEGORY', targetUrl: input.pageUrl,
      environment: 'production', category: { area: 'conversion', sourceAuditId: 'full', pages: [input.pageUrl, 'https://example.com/second'] },
      checks: { 'corridor-og-title-drift': 2, 'corridor-og-description-drift': 1 }, outcomes: [], verificationTarget: null })
    const graph = initialTaskPlan(spec)
    expect(graph.some(task => task.kind === 'cross-page')).toBe(true)
    validateTaskGraph(graph)
  })
  it('collects only the original public page responses for a preview diagnostic admitted with the full registry', () => {
    const pages = [input.pageUrl, 'https://example.com/pricing', 'https://example.com/features']
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', browserCollection: 'per-profile-v1',
      scope: 'DIAGNOSTIC', targetUrl: pages[0], environment: 'production',
      checks: Object.fromEntries(Object.entries(CHECK_REGISTRY).map(([id, definition]) => [id, definition.version])), outcomes: [],
      verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: pages[0], checkId: 'corridor-og-title-drift', attemptId: 'repair', parentAuditId: 'source' },
      verificationScopes: pages.map(pageUrl => ({ pageUrl, phases: ['page_load'] })) })
    const graph = initialTaskPlan(spec)
    expect(graph.filter(task => task.kind === 'http').map(task => task.input.pageUrl)).toEqual(pages)
    expect(graph.map(task => task.kind).sort()).toEqual(['cross-page', 'finalize', 'http', 'http', 'http'])
    validateTaskGraph(graph)
  })
  it('retries transient interruptions within both recovery windows, never customer failures', () => {
    const base = { now: 100_000, admittedAt: 0, attempts: 1, crash: false, random: 0.5 }
    expect(retryDecision({ ...base, retryable: true })).toEqual({ retry: true, until: 1_900_000, nextAt: 105_000 })
    expect(retryDecision({ ...base, retryable: false }).retry).toBe(false)
    expect(retryDecision({ ...base, retryable: true, firstFailureAt: 0, now: 1_800_000 }).retry).toBe(false)
    expect(retryDecision({ ...base, retryable: true, now: 3_600_000 }).retry).toBe(false)
  })
  it('limits repeated worker/parser crashes to three execution attempts and honors provider backoff', () => {
    expect(retryDecision({ now: 0, admittedAt: 0, attempts: 3, crash: true, retryable: true }).retry).toBe(false)
    expect(retryDecision({ now: 0, admittedAt: 0, attempts: 8, crash: false, retryable: true, retryAfterMs: 120_000 }).nextAt).toBe(120_000)
  })
  it('rejects missing dependencies, cycles, duplicate task identities, and unknown input fields', () => {
    const task = { kind: 'http' as const, key: 'a', scope: 'page', input, dependencies: [] as string[] }
    expect(() => validateTaskGraph([task, task])).toThrow('Duplicate')
    expect(() => validateTaskGraph([{ ...task, dependencies: ['b'] }])).toThrow('Missing')
    expect(() => validateTaskGraph([{ ...task, dependencies: ['a'] }])).toThrow('Cyclic')
    expect(() => taskInputSchema.parse({ ...input, password: 'not a secret reference' })).toThrow()
  })
  it('rejects absent evaluators, duplicate handlers, and protected tasks without reconciliation', () => {
    const handler = { kind: 'http' as const, replay: 'read_only' as const, timeoutMs: 1000,
      evaluate: async () => serializeArtifact('http', {}), validateResult: () => {} }
    expect(() => registerTaskHandlers([handler, handler])).toThrow('Invalid')
    expect(() => registerTaskHandlers([{ ...handler, replay: 'protected' }])).toThrow('reconciliation')
    expect(() => registerTaskHandlers([{ ...handler, evaluate: undefined as never }])).toThrow('Invalid')
    expect(() => readArtifact(serializeArtifact('http', {}), 'browser')).toThrow('ARTIFACT_KIND_MISMATCH')
  })
  it('makes public collection and bindings independent of browser, speed, Google, and explanation', () => {
    const graph = initialTaskPlan({ version: 1, targetUrl: input.pageUrl, environment: 'production', scope: 'SITE',
      checks: Object.fromEntries(Object.entries(CHECK_REGISTRY).map(([id, value]) => [id, value.version])),
      outcomes: [{ id: 'availability', kind: 'AVAILABILITY', expectation: null, bindingPolicy: 'ALL_REQUIRED',
        bindings: [{ key: 'http', version: 1, mechanism: 'HTTP_AVAILABILITY', required: true, config: {} }] }], verificationTarget: null })
    const byKey = new Map(graph.map(task => [task.key, task]))
    expect(byKey.get('p0:http')!.dependencies).toEqual([])
    expect(byKey.get('p0:browser')!.dependencies).toEqual([])
    expect(byKey.get('p0:captures')!.dependencies).toEqual([])
    expect(byKey.get('p0:accessibility')!.dependencies).toEqual(['p0:browser'])
    expect(byKey.get('p0:motion')!.dependencies).toEqual(['p0:browser'])
    expect(byKey.get('p0:interaction')!.dependencies).toContain('p0:motion')
    expect(byKey.get('p0:metadata')!.dependencies).not.toContain('p0:motion')
    expect(byKey.get('p0:keyboard')!.dependencies).toEqual(['p0:keyboard-evidence'])
    expect(byKey.get('p0:keyboard-evidence')!.dependencies).toEqual([])
    expect(byKey.get('p0:metadata')!.dependencies).not.toContain('p0:captures')
    expect(byKey.get('p0:security-headers')!.dependencies).toEqual(['p0:http'])
    expect(byKey.get('p0:performance')!.dependencies).toEqual(['p0:pagespeed-desktop'])
    expect(byKey.get('p0:inp-mobile')!.dependencies).toEqual(['p0:pagespeed-mobile'])
    expect(byKey.get('p0:mobile')!.dependencies).toEqual(['p0:pagespeed-mobile'])
    expect(byKey.get('binding:availability:http')!.dependencies).toEqual([])
    expect(byKey.get('p0:search')!.dependencies).not.toContain('p0:pagespeed')
    expect(byKey.get('p0:search')!.dependencies).not.toContain('p0:google')
    expect(byKey.get('p0:search')!.dependencies).not.toContain('p0:captures')
    expect(byKey.get('robots')!.dependencies).toEqual([])
    expect(byKey.get('resources')!.dependencies).toEqual(['robots'])
    expect(byKey.get('p0:search-crawl')!.dependencies).toEqual(['p0:http', 'robots'])
    expect(byKey.get('p0:search-canonical')!.dependencies).toEqual(['p0:http', 'p0:browser'])
    expect(byKey.get('p0:search-structured-data')!.dependencies).toEqual(['p0:http', 'p0:browser'])
    expect(byKey.get('p0:google-index')!.dependencies).toEqual(['p0:search-indexing'])
    expect(byKey.get('p0:google-performance')!.dependencies).toEqual([])
    expect(byKey.get('p0:judge')!.dependencies).toContain('p0:captures')
    expect(byKey.get('p0:judge')!.dependencies).toContain('p0:security-headers')
  })
  it.each([
    { check: 'lcp-poor', tasks: ['p0:performance', 'p0:pagespeed-desktop'] },
    { check: 'inp-poor', tasks: ['p0:inp-mobile', 'p0:pagespeed-mobile'] },
    { check: 'mobile-lcp-poor', tasks: ['p0:mobile', 'p0:pagespeed-mobile'] },
  ])('collects only the speed observations admitted by a $check category', ({ check, tasks }) => {
    const graph = initialTaskPlan({ version: 1, targetUrl: input.pageUrl, environment: 'production', scope: 'CATEGORY',
      checks: { [check]: 1 }, outcomes: [], verificationTarget: null,
      category: { area: 'performance', sourceAuditId: 'source', pages: [input.pageUrl] } })
    expect(graph.filter(task => task.kind === 'check' || task.kind === 'pagespeed').map(task => task.key)).toEqual(tasks)
  })
  it('admits automatic account work only through its explicit snapshot', () => {
    const base = { version: 1 as const, targetUrl: input.pageUrl, environment: 'production', scope: 'SITE' as const,
      checks: {}, outcomes: [], verificationTarget: null }
    expect(initialTaskPlan(base).some(task => task.kind === 'automatic-accounts')).toBe(false)
    const graph = initialTaskPlan({ ...base, accountChecks: { revision: 1, mode: 'routine' } })
    expect(graph.find(task => task.kind === 'finalize')?.dependencies).toContain('automatic-accounts')
    expect(initialTaskPlan({ ...base, scope: 'ACCOUNT_CHECKS', accountChecks: { revision: 2, mode: 'cleanup' } }).map(task => task.kind))
      .toEqual(['automatic-accounts', 'finalize'])
  })
  it('isolates requested bindings and reserves availability without spawning a broad scan', () => {
    const spec = { version: 1 as const, targetUrl: input.pageUrl, environment: 'production', scope: 'OUTCOMES' as const,
      checks: {}, outcomes: [{ id: 'availability', kind: 'AVAILABILITY', expectation: null, bindingPolicy: 'ALL_REQUIRED',
        bindings: [{ key: 'http', version: 1, mechanism: 'HTTP_AVAILABILITY' as const, required: true, config: {} }] }], verificationTarget: null }
    const graph = initialTaskPlan(spec)
    expect(graph.map(task => task.kind)).toEqual(['bindings', 'finalize'])
    expect(queueForTask(graph[0].kind, graph[0].input)).toBe('availability')
  })
  it('builds a diagnostic verifier from only its actual dependencies', () => {
    const spec = { version: 1 as const, targetUrl: input.pageUrl, environment: 'production', scope: 'DIAGNOSTIC' as const,
      checks: Object.fromEntries(Object.entries(CHECK_REGISTRY).map(([id, value]) => [id, value.version])), outcomes: [],
      verificationTarget: { kind: 'DIAGNOSTIC' as const, pageUrl: input.pageUrl, checkId: 'security-csp-missing', attemptId: 'attempt', parentAuditId: 'before' } }
    expect(initialTaskPlan(spec).map(task => task.kind)).toEqual(['check', 'http', 'finalize'])
    const inp = initialTaskPlan({ ...spec, verificationTarget: { ...spec.verificationTarget, checkId: 'inp-critical' } })
    expect(inp.map(task => task.key)).toEqual(['p0:inp-mobile', 'p0:pagespeed-mobile', 'finalize'])
    expect(initialTaskPlan({ ...spec, verificationTarget: { ...spec.verificationTarget, checkId: 'title-missing' } }).map(task => task.kind))
      .toEqual(['search', 'http', 'browser', 'finalize'])
    const titles = initialTaskPlan({ ...spec, verificationTarget: { ...spec.verificationTarget, checkId: 'title-missing' },
      verificationScopes: [{ pageUrl: input.pageUrl, phases: ['page_load'] }, { pageUrl: 'https://example.com/second', phases: ['page_load'] }] })
    expect(titles.filter(task => task.kind === 'search').map(task => task.input.pageUrl)).toEqual([input.pageUrl, 'https://example.com/second'])
    expect(titles.filter(task => task.kind === 'http')).toHaveLength(2)
    expect(titles.filter(task => task.kind === 'browser')).toHaveLength(2)
    expect(titles.some(task => ['captures', 'google', 'pagespeed', 'flow', 'discovery'].includes(task.kind))).toBe(false)
    const tracking = { ...spec, verificationTarget: { ...spec.verificationTarget, checkId: 'tracking-library-http-error' } }
    expect(initialTaskPlan(tracking).map(task => task.kind)).toEqual(['check', 'browser', 'finalize'])
    expect(initialTaskPlan({ ...tracking, verificationScopes: [{ pageUrl: input.pageUrl, phases: ['public_action'] }] }).map(task => task.kind)).toEqual(['check', 'browser', 'flow', 'finalize'])
    const multiPage = initialTaskPlan({ ...tracking, verificationScopes: [{ pageUrl: input.pageUrl, phases: ['page_load'] },
      { pageUrl: 'https://example.com/second', phases: ['public_action'] }] })
    expect(multiPage.filter(task => task.kind === 'browser').map(task => task.input.pageUrl)).toEqual([input.pageUrl, 'https://example.com/second'])
    expect(multiPage.find(task => task.kind === 'flow')?.input.pageUrl).toBe('https://example.com/second')
    expect(multiPage.some(task => ['captures', 'pagespeed', 'google', 'search'].includes(task.kind))).toBe(false)
    for (const checkId of ['checkout-link-dead', 'og-image-broken', 'og-title-missing', 'broken-internal-links']) {
      const destinations = initialTaskPlan({ ...spec, verificationTarget: { ...spec.verificationTarget, checkId },
        verificationScopes: [{ pageUrl: input.pageUrl, phases: ['page_load'] }, { pageUrl: 'https://example.com/second', phases: ['page_load'] }] })
      const source = checkId.startsWith('og-') ? 'http' : 'browser'
      expect(destinations.filter(task => task.kind === source).map(task => task.input.pageUrl)).toEqual([input.pageUrl, 'https://example.com/second'])
      expect(destinations.filter(task => task.kind === 'check')).toHaveLength(2)
      expect(destinations.some(task => ['captures', 'pagespeed', 'google', 'search', 'flow'].includes(task.kind))).toBe(false)
    }
    const historicalPreview = initialTaskPlan({ ...spec, checks: { 'og-title-missing': 1 },
      verificationTarget: { ...spec.verificationTarget, checkId: 'og-title-missing' } })
    expect(historicalPreview.map(task => task.key)).toEqual(['p0:metadata', 'p0:browser', 'finalize'])
    expect(() => initialTaskPlan({ ...spec, verificationTarget: { ...spec.verificationTarget, checkId: 'unknown-history' } })).toThrow('not registered')
    expect(initialTaskPlan({ ...spec, verificationTarget: { ...spec.verificationTarget, checkId: 'focus-visible-missing' } }).map(task => task.kind))
      .toEqual(['check', 'keyboard', 'finalize'])
  })
  it('admits Signup setup on the same ledger without unrelated collectors', () => {
    const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
      scope: 'FIXTURE_SETUP', fixtureSetup: { id: 'fixture', version: 3 }, checks: {}, outcomes: [], verificationTarget: null })
    expect(graph.map(task => task.kind)).toEqual(['fixture-setup', 'finalize'])
    expect(graph[0].input.fixtureId).toBe('fixture')
    expect(graph[1].dependencies).toEqual(['fixture-setup'])
    validateTaskGraph(graph)
  })

  it('executes scoped Form validation independently of CTA navigation and page collectors', () => {
    const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
      scope: 'DIAGNOSTIC', checks: { 'flow-form-no-validation': 1 }, outcomes: [],
      verificationTarget: { kind: 'DIAGNOSTIC', checkId: 'flow-form-no-validation', pageUrl: input.pageUrl, attemptId: 'attempt', parentAuditId: 'before' } })
    expect(graph.map(task => task.kind)).toEqual(['flow', 'finalize'])
    expect(graph[0].input.module).toBe('form-validation')
    expect(graph[0].dependencies).toEqual([])
    validateTaskGraph(graph)
  })

  it.each(['flow-destination-no-headline', 'flow-destination-no-cta', 'flow-cta-message-mismatch',
    'flow-destination-cta-overload', 'flow-destination-no-privacy'])('replays destination content without a separate prerequisite visit (%s)', checkId => {
    const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
      scope: 'DIAGNOSTIC', checks: { [checkId]: 1 }, outcomes: [],
      verificationTarget: { kind: 'DIAGNOSTIC', checkId, pageUrl: input.pageUrl, attemptId: 'attempt', parentAuditId: 'before' } })
    expect(graph.map(task => task.kind)).toEqual(['flow', 'finalize'])
    expect(graph.find(task => task.kind === 'flow')!.dependencies).toEqual([])
  })

  it('checks every affected primary-action page without adding unrelated provider work', () => {
    const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
      scope: 'DIAGNOSTIC', checks: { 'flow-cta-404': 1 }, outcomes: [],
      verificationScopes: [{ pageUrl: input.pageUrl, phases: ['public_action'] }, { pageUrl: 'https://example.com/other', phases: ['public_action'] }],
      verificationTarget: { kind: 'DIAGNOSTIC', checkId: 'flow-cta-404', pageUrl: input.pageUrl, attemptId: 'attempt', parentAuditId: 'before' } })
    expect(graph.map(task => task.kind).sort()).toEqual(['browser', 'browser', 'finalize', 'flow', 'flow'])
    expect(graph.filter(task => task.kind === 'flow').map(task => task.input.pageUrl)).toEqual([input.pageUrl, 'https://example.com/other'])
    validateTaskGraph(graph)
  })

  it('isolates distinct original controls on each repair page while sharing collector dependencies', () => {
    const peer = 'https://example.com/other'
    for (const [checkId, prefix, module] of [['flow-form-no-validation', 'form:', 'form-validation'],
      ['flow-cta-404', 'flow:control:', undefined], ['flow-pricing-nav-broken', 'flow:pricing:v1:', 'pricing-navigation']] as const) {
      const contexts = ['a', 'b'].map(value => prefix + value.repeat(64))
      const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
        scope: 'DIAGNOSTIC', checks: { [checkId]: 1 }, outcomes: [],
        verificationScopes: [{ pageUrl: input.pageUrl, phases: [module === 'form-validation' ? 'page_load' : 'public_action'], actionContexts: [...contexts, contexts[0]] },
          { pageUrl: peer, phases: [module === 'form-validation' ? 'page_load' : 'public_action'], actionContexts: [prefix + 'c'.repeat(64)] }],
        verificationTarget: { kind: 'DIAGNOSTIC', checkId, pageUrl: input.pageUrl, attemptId: 'attempt', parentAuditId: 'before' } })
      const controls = graph.filter(task => task.kind === 'flow')
      expect(controls.filter(task => task.input.pageUrl === input.pageUrl).flatMap(task => task.input.verificationContexts ?? [])).toEqual(contexts)
      expect(controls.filter(task => task.input.pageUrl === peer)).toHaveLength(1)
      expect(controls.every(task => task.input.module === module)).toBe(true)
      expect(graph.find(task => task.kind === 'finalize')!.dependencies).toEqual(graph.filter(task => task.kind !== 'finalize').map(task => task.key))
      if (!module) {
        expect(graph.filter(task => task.kind === 'browser')).toHaveLength(2)
        expect(controls.filter(task => task.input.pageUrl === input.pageUrl).every(task => task.dependencies.includes('p0:browser'))).toBe(true)
      } else expect(graph.some(task => task.kind === 'browser')).toBe(false)
      validateTaskGraph(graph)
    }
  })

  it('keeps discovery and known control tasks in the ordinary care graph and waits for both before explanation', () => {
    const contexts = ['form:', 'flow:control:', 'flow:pricing:v1:', 'flow:pricing:v2:'].map((prefix, index) => prefix + String(index).repeat(64))
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
      scope: 'SITE', checks: { 'flow-form-no-validation': 1, 'flow-cta-404': 1, 'flow-pricing-nav-broken': 1 }, outcomes: [], verificationTarget: null,
      monitoringBehaviors: [{ pageUrl: input.pageUrl, behaviors: ['flow', 'pricing-navigation'], actionContexts: contexts }] })
    const graph = initialTaskPlan(spec), actions = graph.filter(task => task.kind === 'flow')
    expect(actions.flatMap(task => task.input.verificationContexts ?? []).sort()).toEqual(contexts.toSorted())
    expect(actions).toHaveLength(3)
    const judge = graph.find(task => task.kind === 'judge')!, finalize = graph.find(task => task.kind === 'finalize')!
    expect(judge.dependencies).toEqual(expect.arrayContaining(actions.map(task => task.key)))
    expect(finalize.dependencies).toEqual(expect.arrayContaining(actions.map(task => task.key)))
    validateTaskGraph(graph)
    expect(executionSpecSchema.safeParse({ ...spec, monitoringBehaviors: [{ pageUrl: input.pageUrl, behaviors: [], actionContexts: [contexts[0]] }] }).success).toBe(true)
    for (const scope of [{ pageUrl: input.pageUrl, behaviors: [] }, { pageUrl: input.pageUrl, behaviors: [], actionContexts: [] },
      { pageUrl: input.pageUrl, behaviors: ['flow'], actionContexts: [contexts[0], contexts[0]] },
      { pageUrl: 'https://foreign.example/', behaviors: [], actionContexts: [contexts[0]] }])
      expect(executionSpecSchema.safeParse({ ...spec, monitoringBehaviors: [scope] }).success).toBe(false)
  })

  it('retains every original control without growing the 24-page execution graph or weakening its fixed task limit', () => {
    const base = { version: 1 as const, engine: 'progressive-v1' as const, targetUrl: input.pageUrl, environment: 'production', scope: 'SITE' as const,
      checks: Object.fromEntries(Object.entries(CHECK_REGISTRY).map(([id, check]) => [id, check.version])), outcomes: [], verificationTarget: null,
      reviewDepth: 2 as const, monitoringPages: [input.pageUrl, ...Array.from({ length: 23 }, (_, index) => input.pageUrl + (index + 1))],
      monitoringEntryPages: [input.pageUrl, ...Array.from({ length: 23 }, (_, index) => input.pageUrl + (index + 1))] }
    const baseline = initialTaskPlan(base)
    for (const count of [200, 5000]) {
      const contexts = Array.from({ length: count }, (_, index) => 'flow:control:' + index.toString(16).padStart(64, '0'))
      const graph = initialTaskPlan({ ...base, monitoringBehaviors: [{ pageUrl: input.pageUrl, behaviors: ['flow'], actionContexts: contexts }] })
      expect(graph).toHaveLength(baseline.length)
      expect(graph.find(task => task.key === 'p0:flow')!.input.verificationContexts).toEqual(contexts)
      validateTaskGraph(graph)
    }
  })

  it('rechecks all affected section-link documents with only browser evidence and the section evaluator', () => {
    const graph = initialTaskPlan({ version: 1, engine: 'progressive-v1', targetUrl: input.pageUrl, environment: 'production',
      scope: 'DIAGNOSTIC', checks: { 'broken-page-anchors': 1 }, outcomes: [],
      verificationScopes: [{ pageUrl: input.pageUrl, phases: ['page_load'] }, { pageUrl: 'https://example.com/other', phases: ['page_load'] }],
      verificationTarget: { kind: 'DIAGNOSTIC', checkId: 'broken-page-anchors', pageUrl: input.pageUrl, attemptId: 'attempt', parentAuditId: 'before' } })
    expect(graph.map(task => task.kind).sort()).toEqual(['browser', 'browser', 'check', 'check', 'finalize'])
    expect(graph.filter(task => task.kind === 'check').map(task => task.input.module)).toEqual(['seo', 'seo'])
    validateTaskGraph(graph)
  })

})
