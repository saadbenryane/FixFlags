import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderUsageAdmission } from '../../provider-usage'

const provider = vi.hoisted(() => ({ name: 'openai', create: vi.fn(), budget: vi.fn(), run: vi.fn() }))
vi.mock('../../judge-runner', () => ({
  openai: { chat: { completions: { create: provider.create } } },
  anthropic: { messages: { create: provider.create } },
  isProviderConfigured: () => true,
  runLlmWithRetry: provider.run,
}))
vi.mock('../../judge-config', () => ({ getTriageProviderConfig: (name: string, remainingMs: number) => {
  provider.budget(name, remainingMs)
  return { model: 'requested-model', timeoutMs: remainingMs, maxTokens: 1000 }
} }))
import { planJourney } from '../planner'
import { evaluateJourney } from '../evaluator'

const calls = [
  { name: 'planner', run: (admit: ProviderUsageAdmission, deadline = Date.now() + 1_000) => planJourney({ url: 'https://example.com/', contract: null,
    initialTree: 'Recorded page', metadata: { title: 'Recorded', description: '', h1s: [] }, links: [] }, deadline, admit) },
  { name: 'evaluator', run: (admit: ProviderUsageAdmission, deadline = Date.now() + 1_000) => evaluateJourney({ url: 'https://example.com/',
    journeyType: 'multi-step-funnel', goalAchieved: false, steps: [], summary: 'Recorded walk', purpose: null }, deadline, admit) },
]

describe.each(calls)('$name provider consumption custody', ({ run }) => {
  beforeEach(() => {
    provider.name = 'openai'
    provider.create.mockReset()
    provider.budget.mockClear()
    provider.run.mockReset().mockImplementation(({ attemptFn, input }) => attemptFn(provider.name, input))
  })

  it('uses only the time remaining under the original deadline on every attempt', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    provider.create.mockRejectedValue(Error('Provider response unavailable'))
    provider.run.mockImplementation(async ({ attemptFn, input, deadline }) => {
      expect(deadline).toBe(11_000)
      await expect(attemptFn(provider.name, input)).rejects.toThrow('Provider response unavailable')
      now.mockReturnValue(10_850)
      await expect(attemptFn(provider.name, input)).rejects.toThrow('Provider response unavailable')
      now.mockReturnValue(11_000)
      return attemptFn(provider.name, input)
    })
    const admit = vi.fn(async () => async () => undefined)
    try {
      await expect(run(admit, 11_000)).rejects.toMatchObject({ code: 'AUDIT_TIMEOUT' })
      expect(provider.budget.mock.calls).toEqual([['openai', 1_000], ['openai', 150]])
      expect(admit).toHaveBeenCalledTimes(2)
      expect(provider.create).toHaveBeenCalledTimes(2)
    } finally {
      now.mockRestore()
    }
  })

  it('refuses the external request when durable admission fails', async () => {
    await expect(run(async () => { throw Error('Admission refused') })).rejects.toThrow('Admission refused')
    expect(provider.create).not.toHaveBeenCalled()
  })

  it.each(['openai', 'anthropic'])('records %s consumption before generated content is parsed', async name => {
    provider.name = name
    const consumed = vi.fn(async () => undefined)
    provider.create.mockResolvedValue(name === 'openai'
      ? { model: 'actual-openai-model', choices: [{ message: { tool_calls: [{ type: 'function', function: { arguments: '{invalid' } }] } }],
        usage: { prompt_tokens: 20, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 7 } } }
      : { model: 'actual-anthropic-model', content: [{ type: 'tool_use', input: {} }],
        usage: { input_tokens: 13, output_tokens: 5, cache_read_input_tokens: 7, cache_creation_input_tokens: 2 } })
    await expect(run(async () => consumed)).rejects.toThrow()
    expect(consumed).toHaveBeenCalledExactlyOnceWith({ outcome: 'response', durationMs: expect.any(Number),
      usage: { inputTokens: 13, outputTokens: 5, cacheReadTokens: 7,
        cacheWriteTokens: name === 'anthropic' ? 2 : 0, model: `actual-${name}-model`, provider: name,
        api: name === 'anthropic' ? 'messages' : 'chat.completions', serviceTier: 'unknown' } })
  })

  it('records unknown consumption when the response is lost', async () => {
    provider.create.mockRejectedValue(Error('Connection interrupted'))
    const consumed = vi.fn(async () => undefined)
    await expect(run(async () => consumed)).rejects.toThrow('Connection interrupted')
    expect(consumed).toHaveBeenCalledExactlyOnceWith({ outcome: 'request_failed', usage: null, durationMs: expect.any(Number) })
  })

  it.each([['missing', undefined], ['contradictory', { prompt_tokens: 10, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 11 } }]])(
    'keeps %s consumption unknown', async (_consumption, usage) => {
      provider.create.mockResolvedValue({ choices: [], usage })
      const consumed = vi.fn(async () => undefined)
      await expect(run(async () => consumed)).rejects.toThrow('No function call')
      expect(consumed).toHaveBeenCalledExactlyOnceWith({ outcome: 'response', usage: null, durationMs: expect.any(Number) })
    })

  it('cannot publish parsed content after response ownership is lost', async () => {
    provider.create.mockResolvedValue({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })
    await expect(run(async () => async () => { throw Error('Ownership expired') })).rejects.toThrow('Ownership expired')
  })
})
