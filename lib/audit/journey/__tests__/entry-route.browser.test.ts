import { createServer } from 'node:http'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { JourneyType } from '../types'
import type { JourneyPlan } from '../planner-schema'
import type { JourneyObservation } from '../../checks/journey-evidence'

const activationFault = vi.hoisted(() => ({ enabled: false, pendingFont: false, fontLoading: false }))

vi.mock('@/lib/storage/screenshots', () => ({ uploadScreenshot: vi.fn(async () => null) }))
vi.mock('@/lib/audit/browser/page-session', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/audit/browser/page-session')>()
  return { ...actual, createAuditPage: (...args: Parameters<typeof actual.createAuditPage>) => {
    if (new URL(args[1]).hostname !== '127.0.0.1') throw new Error('Only the controlled local HTTP fixture is authorized')
    return actual.createAuditPage(args[0], args[1], { ...args[2], allowLocalhost: true }).then(async session => {
      if (activationFault.enabled) session.page.click = vi.fn().mockRejectedValue(new Error('Controlled activation failure'))
      if (activationFault.pendingFont) {
        await session.page.route('**/pending-font.woff2', () => {})
        await session.page.addStyleTag({ content: '@font-face { font-family: Pending; src: url("/pending-font.woff2") } body { font-family: Pending }' })
        await session.page.evaluate(() => { void document.fonts.load('16px Pending') })
        activationFault.fontLoading = await session.page.evaluate(() => document.fonts.status === 'loading')
      }
      return session
    })
  } }
})

import { getAuditBrowser, closeBrowser } from '../../screenshot'
import { publicBrowserProxyOptions } from '../../browser/public-proxy'
import { isCustomerFlag } from '../../attention'
import * as discovery from '../discover'
import { runJourneyTemplate } from '../run-template'
import { journeyAssertions, nativeJourneyFlags } from '../../checks/journey-evidence'

const run = process.env.KEYBOARD_BROWSER_REQUIRED === 'true' ? describe : describe.skip
run('recorded entry route assessment', () => {
  afterAll(closeBrowser)
  async function walk(journeyType: JourneyType, mode: 'email' | 'no-email' | 'contact-destination' | 'no-links' | 'safety-refusal' | 'button-route' | 'destination-links' | 'oauth-route' | 'inert-signup' | 'no-signup-controls' | 'plain-link' | 'telephone-contact' | 'intentional-revisit' | 'planned-signup' | 'email-signup' | 'username-signup' | 'recorded-route', plan?: JourneyPlan, expectedJourneyRoute?: JourneyObservation['route']) {
    let mutatingRequests = 0
    const requestedPaths: string[] = []
    const server = createServer((request, response) => {
      requestedPaths.push(request.url ?? '')
      if (request.method === 'POST') mutatingRequests++
      response.setHeader('content-type', 'text/html')
      response.end(mode === 'plain-link'
        ? '<main><h1>Equipment for outdoor adventures</h1><a href="/equipment">View equipment</a></main>'
        : request.url === '/contact' && mode === 'telephone-contact'
        ? '<main><h1>Speak with our team</h1><a href="tel:+971555555555">Call +971555555555</a></main>'
        : request.url === '/signup' && ['email-signup', 'username-signup'].includes(mode)
        ? '<main><h1>Create your equipment account</h1><form><label>Account identifier<input name="identifier" type="' + (mode === 'email-signup' ? 'email' : 'text') + '"></label><button type="submit">Continue</button></form></main>'
        : request.url === '/signup' && ['oauth-route', 'inert-signup', 'no-signup-controls', 'planned-signup'].includes(mode)
        ? '<main><h1>Create your equipment account</h1>' + (mode === 'oauth-route' ? '<button onclick="location.href=\'/authorize\'">Continue with identity provider</button>' : mode === 'inert-signup' ? '<button>Continue with identity provider</button>' : '') + '</main>'
        : request.url === '/authorize'
        ? '<main><h1>Continue registration with your provider</h1></main>'
        : request.url === '/pricing' && mode === 'destination-links'
        ? '<main><h1>Equipment pricing</h1><p>Review equipment pricing and public information.</p><a href="/">View equipment</a><a href="/privacy">Privacy</a><p>Contact: verification@fixflags.com</p></main>'
        : request.url === '/contact'
        ? '<main><h1>Office information</h1><p>Read our public information.</p></main>'
        : mode === 'recorded-route' && request.url === '/'
        ? '<main><h1>Equipment for your next outdoor adventure</h1><a href="/pricing">Pricing</a><a href="/members">Sign up</a><a id="original" href="/members">View features</a><button id="changed" onclick="location.href=\'/other\'">View features</button></main>'
        : '<main><h1>Equipment for your next outdoor adventure</h1><button>Add to cart</button>' +
          (mode === 'intentional-revisit' ? '<a href="/">View products</a>' : '') +
          (['no-links', 'button-route'].includes(mode) ? '' : '<a href="/pricing">Equipment pricing</a><a href="/signup">Create account</a><a href="/login">Log in</a><a href="/privacy">Privacy</a>') +
          (mode === 'email' ? '<p>Contact: verification@fixflags.com</p>' : '') +
          (['contact-destination', 'telephone-contact'].includes(mode) ? '<a href="/contact">Contact us</a>' : '') +
          (mode === 'button-route' ? '<script>document.querySelector("button").onclick=()=>location.href="/pricing"</script>' : '') +
          (mode === 'safety-refusal' ? '<script>fetch("/signup",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:"controlled@example.test",password:"Controlled123!"})})</script>' : '') + '</main>')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const startUrl = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'
      let telephoneHref: string | null = null
      let workingButtonDestination: string | undefined, workingDestinationContinuation: string | undefined, signupControlDestination: string | undefined
      if (['button-route', 'destination-links', 'plain-link'].includes(mode)) {
        const browser = await getAuditBrowser()
        const controlContext = await browser.newContext({ proxy: publicBrowserProxyOptions(browser, true) })
        try {
          const page = await controlContext.newPage()
          await page.goto(mode === 'destination-links' ? startUrl + 'pricing' : startUrl)
          const expectedUrl = mode === 'button-route' ? startUrl + 'pricing' : mode === 'plain-link' ? startUrl + 'equipment' : startUrl
          const action = mode === 'button-route' ? page.getByRole('button', { name: 'Add to cart', exact: true }) : page.getByRole('link', { name: 'View equipment', exact: true })
          await Promise.all([page.waitForURL(expectedUrl), action.click()])
          if (mode === 'button-route') workingButtonDestination = page.url()
          else workingDestinationContinuation = page.url()
        } finally { await controlContext.close() }
      }
      if (['oauth-route', 'inert-signup', 'no-signup-controls'].includes(mode)) {
        const browser = await getAuditBrowser()
        const controlContext = await browser.newContext({ proxy: publicBrowserProxyOptions(browser, true) })
        try {
          const page = await controlContext.newPage()
          await page.goto(startUrl + 'signup')
          const action = page.getByRole('button', { name: 'Continue with identity provider', exact: true })
          if (mode === 'oauth-route') await Promise.all([page.waitForURL(startUrl + 'authorize'), action.click()])
          else if (mode === 'inert-signup') await action.click()
          else expect(await action.count()).toBe(0)
          signupControlDestination = page.url()
        } finally { await controlContext.close() }
      }
      if (mode === 'telephone-contact') {
        const browser = await getAuditBrowser()
        const controlContext = await browser.newContext({ proxy: publicBrowserProxyOptions(browser, true) })
        try {
          const page = await controlContext.newPage()
          await page.goto(startUrl + 'contact')
          telephoneHref = await page.getByRole('link', { name: 'Call +971555555555' }).getAttribute('href')
        } finally { await controlContext.close() }
      }
      const result = await runJourneyTemplate(await getAuditBrowser(), { auditId: 'controlled-contact-route', startUrl, journeyType, expectedJourneyRoute,
        plan: plan ?? (mode === 'intentional-revisit' ? { goal: 'Intentionally compare repeated public routes', confidence: 1, estimatedDurationMs: 10000,
          steps: ['/', '/pricing', '/', '/pricing', '/'].map((target, index) => ({ stepNumber: index + 1, action: 'navigate' as const, target, expectedResult: 'Revisit the chosen public page', evidence: [] })) } : null) })
      return { ...result, requestedPaths, mutatingRequests, workingButtonDestination, workingDestinationContinuation, signupControlDestination, telephoneHref }
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  }
  const planned = (steps: JourneyPlan['steps']): JourneyPlan => ({ goal: 'Inspect recorded public navigation', confidence: 1, estimatedDurationMs: 10000, steps })
  const action = (stepNumber: number, kind: JourneyPlan['steps'][number]['action'], target: string) => ({ stepNumber, action: kind, target, expectedResult: 'Unverified planner expectation of a successful account.', evidence: [] })
  it('records the exact replayed link even when it shares a destination with a higher-ranked control', async () => {
    const route = [{ selector: '#original', label: 'View features' }]
    const result = await walk('first-visit', 'recorded-route', undefined, route)
    expect(result.steps[1]).toMatchObject({ url: result.startUrl + 'members', elementRef: '#original',
      actionDetail: { href: result.startUrl + 'members', text: 'View features' } })
    expect(result.pageObservations).toContainEqual(expect.objectContaining({ phase: 'destination', route }))
    expect(result.requestedPaths).not.toContain('/pricing')
    expect(result.mutatingRequests).toBe(0)
  })
  it.each(['#missing', '#changed'])('does not activate an unavailable recorded link %s or pick its replacement', async selector => {
    const result = await walk('first-visit', 'recorded-route', undefined, [{ selector, label: 'View features' }])
    expect(result).toMatchObject({ status: 'ABANDONED', blockedReason: 'recorded_route_not_observed', goalAchieved: false })
    expect(result.steps).toHaveLength(1)
    expect(result.requestedPaths).not.toContain('/pricing')
    expect(result.requestedPaths).not.toContain('/other')
    expect(result.pageObservations).toContainEqual(expect.objectContaining({ phase: 'landing', pathComplete: false }))
    expect(result.pageObservations?.some(observation => observation.phase === 'destination')).toBe(false)
    expect(result.mutatingRequests).toBe(0)
  })
  it('starts the actual plan at its observed landing page and keeps expectations out of action facts', async () => {
    const result = await walk('multi-step-funnel', 'planned-signup', planned([action(1, 'navigate', 'Create account'), action(2, 'evaluate', 'Signup page')]))
    expect(result.steps.map(step => new URL(step.url).pathname)).toEqual(['/', '/signup', '/signup'])
    expect(result.requestedPaths).not.toContain('/pricing')
    expect(result.requestedPaths).not.toContain('/Create%20account')
    expect(result.steps[2].actionDetail).toEqual({ observation: 'captured_accessibility_tree' })
    expect(JSON.stringify(result.steps.map(step => step.actionDetail))).not.toContain('Unverified planner expectation')
    expect(result.goalAchieved).toBe(false)
    expect(result.status).toBe('COMPLETED')
    expect(result.mutatingRequests).toBe(0)
  })
  it('keeps an uncompleted plan partial when the walk reaches its step limit', async () => {
    const result = await walk('multi-step-funnel', 'planned-signup', planned(Array.from({ length: 10 }, (_, index) => action(index + 1, 'evaluate', 'Recorded landing page'))))
    expect(result).toMatchObject({ status: 'ABANDONED', blockedReason: 'planned_walk_incomplete', goalAchieved: false })
    expect(result.mutatingRequests).toBe(0)
  })
  it.each(['email-signup', 'username-signup'] as const)('records a completed fill only when the email control was actually filled: %s', async mode => {
    const result = await walk('signup', mode)
    const step = result.steps.find(step => step.stepNumber === 3)
    expect(step).toBeDefined()
    if (mode === 'email-signup') expect(step).toMatchObject({ actionType: 'type', actionDetail: { filled: true, field: 'email', submitted: false } })
    else {
      expect(step).toMatchObject({ actionType: 'evaluate', actionDetail: { filled: false, submitted: false } })
      expect(step?.actionDetail).not.toHaveProperty('value')
    }
    expect(result.mutatingRequests).toBe(0)
  })
  it('retains the observed prefix and stops when the next planned target is unavailable there', async () => {
    const result = await walk('multi-step-funnel', 'destination-links', planned([action(1, 'navigate', 'Equipment pricing'), action(2, 'navigate', 'Create account')]))
    expect(result).toMatchObject({ status: 'ABANDONED', blockedReason: 'planned_target_not_observed', goalAchieved: false })
    expect(result.steps.map(step => new URL(step.url).pathname)).toEqual(['/', '/pricing'])
    expect(result.requestedPaths).not.toContain('/Create%20account')
    expect(result.requestedPaths).not.toContain('/signup')
    expect(result.findings.some(finding => finding.checkId === 'journey-funnel-step-failed' || finding.checkId === 'journey-funnel-dead-end')).toBe(false)
  })
  it.each(['fill', 'submit', 'scroll'] as const)('keeps unsupported planned %s actions untested', async kind => {
    const result = await walk('multi-step-funnel', 'planned-signup', planned([action(1, kind, 'Create account')]))
    expect(result).toMatchObject({ status: 'ABANDONED', blockedReason: 'planned_action_not_supported', goalAchieved: false, mutatingRequests: 0 })
    expect(result.steps).toHaveLength(1)
    expect(result.requestedPaths).not.toContain('/signup')
  })
  it('preserves a failed activation without navigating around the selected control', async () => {
    activationFault.enabled = true
    try {
      const result = await walk('multi-step-funnel', 'planned-signup', planned([action(1, 'navigate', 'Create account')]))
      expect(result).toMatchObject({ status: 'ABANDONED', blockedReason: 'journey_control_not_activated', goalAchieved: false })
      expect(result.steps).toHaveLength(1)
      expect(result.steps[0].accessibilityTree).toContain('Create account')
      expect(result.requestedPaths).not.toContain('/signup')
      expect(result.findings.some(finding => finding.checkId === 'journey-funnel-step-failed')).toBe(false)
    } finally { activationFault.enabled = false }
  })
  it.each(['email', 'no-email'] as const)('does not call existing navigation a dead end when a contact route is not selected: %s', async mode => {
    const result = await walk('contact-support', mode)
    expect(result).toMatchObject({ status: 'ABANDONED', goalAchieved: false, blockedReason: 'contact_route_not_selected' })
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0]!.accessibilityTree).toContain('Equipment pricing')
    expect(result.steps[0]!.accessibilityTree).toContain('Create account')
    if (mode === 'email') expect(result.steps[0]!.accessibilityTree).toContain('verification@fixflags.com')
    expect(result.abandonedReason).toContain('No matching contact or help route')
    expect(result.findings).toEqual([])
    expect(nativeJourneyFlags(result.findings)).toEqual([])
  })
  it('retains independent journey observations when a font prevents optional screenshots', async () => {
    activationFault.pendingFont = true
    activationFault.fontLoading = false
    try {
      const result = await walk('contact-support', 'contact-destination')
      expect(activationFault.fontLoading).toBe(true)
      expect(result).toMatchObject({ status: 'COMPLETED', goalAchieved: false })
      expect(result.steps).toHaveLength(2)
      expect(result.steps[0]).toMatchObject({ screenshotAfterUrl: null })
      expect(result.steps[0].accessibilityTree).toContain('Equipment pricing')
      expect(result.steps[1].accessibilityTree).toContain('Office information')
      expect(result.requestedPaths).toContain('/contact')
      expect(result.findings).toContainEqual(expect.objectContaining({ checkId: 'journey-contact-not-found' }))
      expect(result.mutatingRequests).toBe(0)
    } finally { activationFault.pendingFont = false }
  })
  it('preserves actual protected-action refusal over the missing contact-route reason', async () => {
    const result = await walk('contact-support', 'safety-refusal')
    expect(result).toMatchObject({ status: 'ABANDONED', goalAchieved: false,
      blockedReason: 'protected_action_requires_fixture', mutatingRequests: 0 })
    expect(result.findings).toEqual([])
  })
  it('retains an advisory observation after actually opening a contact destination', async () => {
    const result = await walk('contact-support', 'contact-destination')
    expect(result.steps).toHaveLength(2)
    expect(result.findings).toContainEqual(expect.objectContaining({ checkId: 'journey-contact-not-found' }))
    expect(isCustomerFlag(result.findings.find(item => item.checkId === 'journey-contact-not-found')!)).toBe(false)
    expect(result.goalAchieved).toBe(false)
    expect(result.blockedReason).toBeUndefined()
  })
  it.each(['first-visit', 'pricing-evaluation'] as const)('keeps an unrecognized destination primary action advisory when navigation works: %s', async journeyType => {
    const result = await walk(journeyType, 'destination-links')
    expect(result.steps).toHaveLength(2)
    expect(result.steps[1]!.accessibilityTree).toContain('View equipment')
    expect(result.workingDestinationContinuation).toBe(result.startUrl)
    expect(result.mutatingRequests).toBe(0)
    const observation = result.findings.find(item => item.checkId === `journey-${journeyType}-destination-no-next-action`)!
    expect(observation).toMatchObject({ source: 'JOURNEY', severity: 'IMPORTANT' })
    expect(isCustomerFlag(observation)).toBe(false)
    expect(observation.problem).toBe("Review the destination's primary action")
    expect(observation.evidence).toContain('no recognized primary CTA was detected')
    expect(observation.whyItMatters).not.toMatch(/dead.end|conversion|revenue|abandon/i)
    expect(observation.fix).toContain('If a primary action is needed')
  })
  it('does not call a working unrecognized plain link a hidden action failure', async () => {
    const result = await walk('first-visit', 'plain-link')
    expect(result.workingDestinationContinuation).toBe(result.startUrl + 'equipment')
    expect(result.steps[0]?.accessibilityTree).toContain('View equipment')
    expect(result.mutatingRequests).toBe(0)
    const finding = result.findings.find(item => item.checkId === 'journey-first-visit-hidden-cta')!
    expect(finding).toBeDefined()
    expect(isCustomerFlag(finding)).toBe(false)
    expect(finding.problem).toBe("Review the entry page's primary action")
    expect(finding.fix).toContain('If a primary action is needed')
  })
  it('does not infer unusable help from unrecognized contact wording', async () => {
    const result = await walk('contact-support', 'telephone-contact')
    expect(result.steps[1]?.accessibilityTree).toContain('Call +971555555555')
    expect(result.telephoneHref).toBe('tel:+971555555555')
    expect(result.mutatingRequests).toBe(0)
    const finding = result.findings.find(item => item.checkId === 'journey-contact-not-found')!
    expect(finding).toBeDefined()
    expect(isCustomerFlag(finding)).toBe(false)
    expect(finding.problem).toBe('Review the contact mechanism')
    expect(finding.fix).toContain('If the intended contact mechanism is unavailable')
    // A rendered telephone link does not prove an answered call or completed support request.
  })
  it('does not call intentional planned URL revisits a trapped visitor', async () => {
    const result = await walk('multi-step-funnel', 'intentional-revisit')
    const finding = result.findings.find(item => item.checkId === 'journey-funnel-loop-detected')!
    expect(finding).toBeDefined()
    expect(result.steps.filter(step => step.url === finding.url)).toHaveLength(3)
    expect(result.mutatingRequests).toBe(0)
    expect(isCustomerFlag(finding)).toBe(false)
    expect(finding.problem).toBe('Review the repeated navigation')
    expect(finding.whyItMatters).not.toMatch(/traps|confusing|broken routing/i)
  })
  it.each(['oauth-route', 'inert-signup', 'no-signup-controls'] as const)('does not infer failed registration from zero editable fields: %s', async mode => {
    const result = await walk('signup', mode)
    const observation = result.pageObservations?.find(item => item.phase === 'destination')
    expect(observation).toMatchObject({ available: true, fieldCount: 0 })
    expect(result.signupControlDestination).toBe(result.startUrl + (mode === 'oauth-route' ? 'authorize' : 'signup'))
    expect(result.mutatingRequests).toBe(0)
    expect(result.goalAchieved).toBe(false)
    const finding = result.findings.find(item => item.checkId === 'journey-signup-no-form')!
    expect(finding).toBeDefined()
    expect(isCustomerFlag(finding)).toBe(false)
    expect(finding.problem).toBe('Review the signup mechanism')
    expect(finding.evidence).toContain('No visible editable fields were recorded')
    expect(finding.whyItMatters).not.toMatch(/abandon|revenue|conversion|cannot continue/i)
    expect(finding.fix).toContain('If the intended mechanism is unavailable')
    // The separate GET control check proves navigation only, not account creation or provider authentication.
    expect(journeyAssertions(observation!).find(item => item.key === 'destination-form')?.passed).toBe(false)
  })
  it('does not turn an incomplete entry control inventory into absence guidance', async () => {
    const original = discovery.observeJourneyControls
    const inventory = vi.spyOn(discovery, 'observeJourneyControls').mockImplementation(async (...args) => {
      const observation = await original(...args)
      return { ...observation, primaryAction: { ...observation.primaryAction, complete: false } }
    })
    try {
      const result = await walk('first-visit', 'plain-link')
      expect(result.steps[0]?.accessibilityTree).toContain('View equipment')
      expect(result.pageObservations?.[0]).toMatchObject({ available: true, actionComplete: false })
      expect(result.findings.some(item => item.checkId === 'journey-first-visit-hidden-cta')).toBe(false)
      expect(result.goalAchieved).toBe(false)
    } finally { inventory.mockRestore() }
  })
  it('does not turn an incomplete destination control inventory into an absence recommendation', async () => {
    const original = discovery.observeJourneyControls
    const inventory = vi.spyOn(discovery, 'observeJourneyControls').mockImplementation(async (...args) => {
      const observation = await original(...args)
      return observation.pageUrl.endsWith('/pricing')
        ? { ...observation, primaryAction: { ...observation.primaryAction, complete: false } }
        : observation
    })
    try {
      const result = await walk('first-visit', 'destination-links')
      expect(result.steps).toHaveLength(2)
      expect(result.pageObservations?.find(item => item.phase === 'destination')).toMatchObject({ available: true, actionComplete: false })
      expect(result.findings.some(item => item.checkId === 'journey-first-visit-destination-no-next-action')).toBe(false)
      expect(result.goalAchieved).toBe(false)
    } finally { inventory.mockRestore() }
  })
  it.each(['no-links', 'button-route'] as const)('keeps an unactivated control route incomplete rather than asserting no continuation: %s', async mode => {
    const result = await walk('first-visit', mode)
    expect(result).toMatchObject({ status: 'ABANDONED', goalAchieved: false, blockedReason: 'continuation_route_not_selected' })
    expect(result.findings).toEqual([])
    expect(nativeJourneyFlags(result.findings)).toEqual([])
    const observation = result.pageObservations![0]!
    expect(observation).toMatchObject({ pathVersion: 5, primaryAction: true, nextPath: false, pathComplete: false })
    expect(journeyAssertions(observation).find(assertion => assertion.key === 'landing-path')).toMatchObject({ complete: false, passed: false })
    expect(journeyAssertions(observation).find(assertion => assertion.key === 'landing-headline')).toMatchObject({ complete: true, passed: true })
    expect(journeyAssertions(observation).find(assertion => assertion.key === 'landing-action')).toMatchObject({ complete: true, passed: true })
    if (mode === 'button-route') expect(result.workingButtonDestination).toBe(result.startUrl + 'pricing')
  })
})
