import { beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ browser: {}, tree: vi.fn(), links: vi.fn(), plan: vi.fn(),
  open: vi.fn(), dispose: vi.fn(), close: vi.fn(), title: vi.fn(), evaluate: vi.fn() }))
vi.mock('@/lib/audit/screenshot', () => ({ getAuditBrowser: async () => fixture.browser }))
vi.mock('@/lib/audit/browser/journey-safety', () => ({ captureAccessibilityTree: fixture.tree }))
vi.mock('@/lib/audit/browser/page-session', () => ({ createAuditPage: fixture.open }))
vi.mock('../discover', () => ({ discoverJourneyLinks: fixture.links }))
vi.mock('../planner', () => ({ planJourney: fixture.plan }))
import { observeJourneyPlan } from '../plan-observation'

beforeEach(() => {
  vi.resetAllMocks()
  fixture.tree.mockResolvedValue('Recorded accessibility tree')
  fixture.links.mockResolvedValue([{ href: 'https://example.test/pricing', text: 'Pricing' }])
  fixture.title.mockResolvedValue('Recorded title')
  fixture.evaluate.mockResolvedValueOnce('Recorded description').mockResolvedValueOnce(['Recorded heading'])
  fixture.close.mockResolvedValue(undefined)
  fixture.open.mockResolvedValue({ page: { title: fixture.title, evaluate: fixture.evaluate,
    context: () => ({ close: fixture.close }) }, disposeNetwork: fixture.dispose })
})
describe('journey planner collection lifetime', () => {
  it('releases the context before requesting a plan from the collected facts', async () => {
    const response = { plan: { goal: 'Follow the observed path' }, usage: { inputTokens: 10 } }
    fixture.plan.mockImplementation(async () => {
      expect(fixture.dispose).toHaveBeenCalledOnce()
      expect(fixture.close).toHaveBeenCalledOnce()
      return response
    })
    const deadline = Date.now() + 1_200
    const admission = vi.fn()
    expect(await observeJourneyPlan('https://example.test/', null, undefined, deadline, admission)).toEqual(response)
    expect(fixture.open).toHaveBeenCalledWith(fixture.browser, 'https://example.test/', expect.objectContaining({ deadline }))
    expect(fixture.plan).toHaveBeenCalledWith(expect.objectContaining({ initialTree: 'Recorded accessibility tree',
      metadata: { title: 'Recorded title', description: 'Recorded description', h1s: ['Recorded heading'] },
      links: [{ href: 'https://example.test/pricing', text: 'Pricing' }] }), deadline, admission)
  })
  it('propagates collection failure while releasing its actual context and without calling the provider', async () => {
    fixture.tree.mockRejectedValue(new Error('Controlled collection interrupted'))
    await expect(observeJourneyPlan('https://example.test/', null, undefined, Date.now() + 1_200)).rejects.toThrow('Controlled collection interrupted')
    expect(fixture.plan).not.toHaveBeenCalled()
    expect(fixture.dispose).toHaveBeenCalledOnce()
    expect(fixture.close).toHaveBeenCalledOnce()
  })
  it('admits no provider work when the observation owns the entire window', async () => {
    const deadline = Date.now() + 1_200
    const now = vi.spyOn(Date, 'now')
    fixture.close.mockImplementation(async () => { now.mockReturnValue(deadline) })
    try {
      await expect(observeJourneyPlan('https://example.test/', null, undefined, deadline)).rejects.toMatchObject({ code: 'AUDIT_TIMEOUT' })
      expect(fixture.plan).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
    }
  })
})
