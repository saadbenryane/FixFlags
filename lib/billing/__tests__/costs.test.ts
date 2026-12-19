import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Prisma } from '@prisma/client'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma)),
    $queryRaw: vi.fn(async () => []),
    auditRunCost: {
      upsert: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
    },
    audit: {
      findUniqueOrThrow: vi.fn(async()=>({planAtAdmission:'FREE'})),
      findMany: vi.fn(),
    },
    auditPipelineEvent: { findMany: vi.fn(async () => []) },
    user: {
      findMany: vi.fn(),
    },
    creditPurchase: {
      findMany: vi.fn(),
    },
  },
}))

import {
  estimateLlmCostUsd,
  estimateLlmMeasurementCostUsd,
  computeInfraOverheadUsd,
  persistAuditRunCost,
  formatUsd,
  sumEstimatedCost,
  sumEstimatedCostForDomain,
  decimalCost,
  getCostOutliers,
} from '@/lib/billing/costs'
import { prisma } from '@/lib/db'
import { anthropicResponseUsage } from '@/lib/audit/provider-request'

const mockUpsert = vi.mocked(prisma.auditRunCost.upsert)
const mockUpdate = vi.mocked(prisma.auditRunCost.update)
const mockCreate = vi.mocked(prisma.auditRunCost.create)
const mockFindUnique = vi.mocked(prisma.auditRunCost.findUnique)
const mockFindMany = vi.mocked(prisma.auditRunCost.findMany)
const mockAggregate = vi.mocked(prisma.auditRunCost.aggregate)

beforeEach(() => {
  vi.stubEnv('LLM_COST_INPUT_PER_MTOK', '')
  vi.stubEnv('LLM_COST_OUTPUT_PER_MTOK', '')
  vi.stubEnv('COST_PAGESPEED_PER_CALL', '')
  vi.stubEnv('COST_BROWSER_PER_SECOND', '')
  vi.clearAllMocks()
  mockFindUnique.mockResolvedValue(null)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('estimateLlmCostUsd', () => {
  it.each(['priority', 'batch', 'unknown'])('retains Anthropic %s usage without applying Standard pricing', serviceTier => {
    const usage = anthropicResponseUsage({ model: 'claude-haiku-4-5', usage: {
      input_tokens: 100, output_tokens: 20, service_tier: serviceTier,
    } }, 'claude-haiku-4-5')!
    expect(usage).toMatchObject({ inputTokens: 100, outputTokens: 20, serviceTier })
    expect(estimateLlmMeasurementCostUsd(usage)).toBeNull()
  })

  it('prices an explicitly reported Anthropic Standard response', () => {
    const usage = anthropicResponseUsage({ model: 'claude-haiku-4-5', usage: {
      input_tokens: 100, output_tokens: 20, service_tier: 'standard',
    } }, 'claude-haiku-4-5')!
    expect(estimateLlmMeasurementCostUsd(usage)).toBeCloseTo(0.0002, 10)
  })

  it('prices the observed Haiku 4.5 geography sentinel while retaining the original usage', () => {
    const model = 'claude-haiku-4-5-20251001'
    const usage = anthropicResponseUsage({ model, usage: { input_tokens: 100, output_tokens: 20,
      service_tier: 'standard', speed: 'standard', inference_geo: 'not_available',
    } }, model)!
    expect(usage.inferenceGeo).toBe('not_available')
    expect(estimateLlmMeasurementCostUsd(usage)).toBeCloseTo(0.0002, 10)
    expect(estimateLlmMeasurementCostUsd({ ...usage, model: 'claude-sonnet-5' })).toBeNull()
    expect(estimateLlmMeasurementCostUsd({ ...usage, inferenceGeo: 'us' })).toBeNull()
  })
  it('prices measured ordinary input, cache writes, reads and output without double counting', () => {
    expect(estimateLlmMeasurementCostUsd({ model: 'gpt-6-luna', provider: 'openai', api: 'chat.completions',
      serviceTier: 'default', inputTokens: 1000, cacheReadTokens: 4000, cacheWriteTokens: 7000,
      outputTokens: 1000, reasoningTokens: 300 })).toBeCloseTo(0.001515, 10)
  })

  it.each(['priority', 'flex', 'unknown', 'auto'])('leaves unsupported %s pricing unknown without losing tokens', serviceTier => {
    expect(estimateLlmMeasurementCostUsd({ model: 'gpt-6-luna', provider: 'openai', api: 'chat.completions',
      serviceTier, inputTokens: 1000, outputTokens: 20 })).toBeNull()
  })

  describe('single model pricing', () => {
    it('estimates the exact Luna alias from measured uncached, cached, written and output tokens', () => {
      expect(estimateLlmCostUsd('gpt-6-luna', 1000, 1000, 1000, 1000)).toBeCloseTo(0.000735, 10)
      expect(estimateLlmCostUsd('gpt-6-luna-unlisted', 1000, 1000)).toBeNull()
    })
    it('uses the documented long-context rates only above the actual input threshold', () => {
      expect(estimateLlmCostUsd('gpt-6-luna', 272000, 1000)).toBeCloseTo(0.0277, 10)
      expect(estimateLlmCostUsd('gpt-6-luna', 273000, 1000)).toBeCloseTo(0.05535, 10)
      expect(estimateLlmCostUsd('gpt-6-luna', 1000, 0, 272000)).toBeCloseTo(0.00564, 10)
    })
    it('calculates cost for gpt-4o-mini (input + output)', () => {
      const cost = estimateLlmCostUsd('gpt-4o-mini', 1_000_000, 1_000_000)
      expect(cost).toBeCloseTo(0.75, 10)
    })

    it('calculates cost for claude-sonnet-5', () => {
      const cost = estimateLlmCostUsd('claude-sonnet-5', 1_000_000, 1_000_000)
      expect(cost).toBeCloseTo(12, 10)
    })

    it('calculates cost for claude-haiku-4-5', () => {
      const cost = estimateLlmCostUsd('claude-haiku-4-5', 1_000_000, 1_000_000)
      expect(cost).toBeCloseTo(6, 10)
    })

    it('calculates cost for claude-opus-4-8', () => {
      const cost = estimateLlmCostUsd('claude-opus-4-8', 1_000_000, 1_000_000)
      expect(cost).toBeCloseTo(30, 10)
    })

    it('calculates cost for legacy claude-sonnet-4-20250514', () => {
      const cost = estimateLlmCostUsd('claude-sonnet-4-20250514', 1_000_000, 1_000_000)
      expect(cost).toBeCloseTo(18, 10)
    })

    it('calculates cost for legacy claude-3-5-haiku-20241022', () => {
      const cost = estimateLlmCostUsd('claude-3-5-haiku-20241022', 1_000_000, 1_000_000)
      expect(cost).toBeCloseTo(4.8, 10)
    })
  })

  describe('cache-read vs cache-write pricing', () => {
    it('charges 0.1x input rate for Claude cache reads', () => {
      const cost = estimateLlmCostUsd('claude-sonnet-5', 0, 0, 1_000_000)
      expect(cost).toBeCloseTo(0.2, 10)
    })

    it('charges 0.5x input rate for OpenAI cache reads', () => {
      const cost = estimateLlmCostUsd('gpt-4o-mini', 0, 0, 1_000_000)
      expect(cost).toBeCloseTo(0.075, 10)
    })

    it('charges 1.25x input rate for Claude cache writes', () => {
      const cost = estimateLlmCostUsd('claude-sonnet-5', 0, 0, 0, 1_000_000)
      expect(cost).toBeCloseTo(2.5, 10)
    })

    it('charges nothing for OpenAI cache writes', () => {
      const cost = estimateLlmCostUsd('gpt-4o-mini', 0, 0, 0, 1_000_000)
      expect(cost).toBeCloseTo(0, 10)
    })

    it('combines input, output, cache-read, and cache-write for Claude', () => {
      const cost = estimateLlmCostUsd(
        'claude-haiku-4-5',
        500_000,
        200_000,
        300_000,
        100_000
      )
      const inputCost = 0.5 * 1
      const outputCost = 0.2 * 5
      const cacheReadCost = 0.3 * 1 * 0.1
      const cacheWriteCost = 0.1 * 1 * 1.25
      expect(cost).toBeCloseTo(inputCost + outputCost + cacheReadCost + cacheWriteCost, 10)
    })
  })

  describe('input vs output token pricing', () => {
    it('charges input-only when output is zero', () => {
      const cost = estimateLlmCostUsd('gpt-4o-mini', 1_000_000, 0)
      expect(cost).toBeCloseTo(0.15, 10)
    })

    it('charges output-only when input is zero', () => {
      const cost = estimateLlmCostUsd('gpt-4o-mini', 0, 1_000_000)
      expect(cost).toBeCloseTo(0.6, 10)
    })

    it('output is priced at a higher rate than input for all models', () => {
      for (const model of ['gpt-4o-mini', 'claude-sonnet-5', 'claude-haiku-4-5']) {
        const inputOnly = estimateLlmCostUsd(model, 1_000_000, 0)
        const outputOnly = estimateLlmCostUsd(model, 0, 1_000_000)
        expect(outputOnly).toBeGreaterThan(inputOnly)
      }
    })
  })

  describe('unattributed models',()=>{
    it('does not fabricate a token split between models',()=>{expect(estimateLlmCostUsd('gpt-4o-mini, claude-sonnet-5',2000000,2000000)).toBeNull()})
    it('leaves unallocated cache usage unpriced',()=>{expect(estimateLlmCostUsd('gpt-4o-mini, claude-sonnet-5',0,0,2000000,2000000)).toBeNull()})
  })

  describe('edge cases', () => {
    it('returns 0 for zero tokens', () => {
      expect(estimateLlmCostUsd('gpt-4o-mini', 0, 0)).toBe(0)
    })

    it('leaves unknown models unpriced', () => {
      const cost = estimateLlmCostUsd('unknown-model-x', 1_000_000, 1_000_000)
      expect(cost).toBeNull()
    })

    it('env override replaces input rate', () => {
      vi.stubEnv('LLM_COST_INPUT_PER_MTOK', '10')
      const cost = estimateLlmCostUsd('gpt-4o-mini', 1_000_000, 0)
      expect(cost).toBeCloseTo(10, 10)
    })

    it('env override replaces output rate', () => {
      vi.stubEnv('LLM_COST_OUTPUT_PER_MTOK', '20')
      const cost = estimateLlmCostUsd('gpt-4o-mini', 0, 1_000_000)
      expect(cost).toBeCloseTo(20, 10)
    })

    it('handles fractional tokens', () => {
      const cost = estimateLlmCostUsd('gpt-4o-mini', 100, 100)
      expect(cost).toBeGreaterThan(0)
      expect(cost).toBeLessThan(0.01)
    })

    it('handles very large token counts', () => {
      const cost = estimateLlmCostUsd('claude-sonnet-5', 10_000_000, 10_000_000)
      expect(cost).toBeCloseTo(120, 10)
    })
  })
})

describe('computeInfraOverheadUsd', () => {
  it('returns 0 for zero inputs', () => {
    expect(computeInfraOverheadUsd(0, 0)).toBe(0)
  })

  it('counts quota without adding a fee for PageSpeed by default', () => {
    vi.stubEnv('COST_PAGESPEED_PER_CALL', undefined)
    expect(computeInfraOverheadUsd(2, 29_791)).toBeCloseTo(0.0029791, 10)
    expect(computeInfraOverheadUsd(2000, 0)).toBe(0)
  })

  it.each(['-1', 'NaN', 'Infinity'])('leaves invalid rates unpriced (%s)', rate => {
    vi.stubEnv('COST_PAGESPEED_PER_CALL', rate)
    expect(computeInfraOverheadUsd(1, 1000)).toBeNull()
  })

  it('respects an explicit PageSpeed price', () => {
    vi.stubEnv('COST_PAGESPEED_PER_CALL', '0.005')
    expect(computeInfraOverheadUsd(1, 0)).toBeCloseTo(0.005, 10)
    expect(computeInfraOverheadUsd(10, 0)).toBeCloseTo(0.05, 10)
  })

  it('charges per second of duration at default 0.0001/s', () => {
    expect(computeInfraOverheadUsd(0, 10_000)).toBeCloseTo(0.001, 6)
    expect(computeInfraOverheadUsd(0, 60_000)).toBeCloseTo(0.006, 6)
  })

  it('combines pagespeed and browser costs', () => {
    vi.stubEnv('COST_PAGESPEED_PER_CALL', '0.005')
    const cost = computeInfraOverheadUsd(3, 15_000)
    expect(cost).toBeCloseTo(3 * 0.005 + 15 * 0.0001, 6)
  })
})

describe('formatUsd', () => {
  it('formats values >= 0.01 with 2 decimals', () => {
    expect(formatUsd(12.5)).toBe('$12.50')
    expect(formatUsd(0.1)).toBe('$0.10')
    expect(formatUsd(100)).toBe('$100.00')
  })

  it('formats values < 0.01 with 4 decimals', () => {
    expect(formatUsd(0.001)).toBe('$0.0010')
    expect(formatUsd(0.000123)).toBe('$0.0001')
    expect(formatUsd(0)).toBe('$0.0000')
  })

  it('accepts Prisma.Decimal', () => {
    expect(formatUsd(new Prisma.Decimal(12.5))).toBe('$12.50')
    expect(formatUsd(new Prisma.Decimal(0.001))).toBe('$0.0010')
  })
})

describe('decimalCost', () => {
  it('returns a Prisma.Decimal', () => {
    const d = decimalCost(1.23)
    expect(d).toBeInstanceOf(Prisma.Decimal)
    expect(d.toNumber()).toBe(1.23)
  })
})

describe('persistAuditRunCost', () => {
  const baseMetrics = {
    durationMs: 5000,
    llmInputTokens: 1000,
    llmOutputTokens: 500,
    llmModel: 'gpt-4o-mini',
    pagespeedCalls: 2,
  }

  describe('full phase (default)', () => {
    it('upserts with computed LLM and infra costs', async () => {
      mockUpsert.mockResolvedValue({} as never)
      await persistAuditRunCost('audit-1', baseMetrics)
      expect(mockUpsert).toHaveBeenCalledTimes(1)
      const args = mockUpsert.mock.calls[0][0]
      expect(args.where.auditId).toBe('audit-1')
      expect(args.create.llmModel).toBe('gpt-4o-mini')
    })
  })

  describe('triage phase', () => {
    it('includes both journey phases once and keeps unfinished journey consumption unknown', async () => {
      const events = ['triage', 'journey_planner', 'journey_evaluator'].flatMap((phase, index) => {
        const detail = { version: 1, responseId: `${index + 1}1111111-1111-4111-8111-111111111111`, model: 'gpt-4o-mini',
          usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 } }
        const response = { event: `${phase}_provider_response`, detail }
        return [{ event: `${phase}_provider_attempt`, detail: { ...detail, usage: null } }, response, response]
      })
      vi.mocked(prisma.auditPipelineEvent.findMany).mockResolvedValueOnce(events as never)
      await persistAuditRunCost('all-initial-analysis', { ...baseMetrics, phase: 'triage' })
      expect(mockUpsert.mock.lastCall?.[0].create).toMatchObject({ triageInputTokens: 30, triageOutputTokens: 6, pricingBasis: 'CONFIGURED_ESTIMATE' })
      vi.mocked(prisma.auditPipelineEvent.findMany).mockResolvedValueOnce(events.filter(event => event.event !== 'journey_evaluator_provider_response') as never)
      await persistAuditRunCost('incomplete-initial-analysis', { ...baseMetrics, phase: 'triage' })
      expect(mockUpsert.mock.lastCall?.[0].create).toMatchObject({ triageInputTokens: 20, triageOutputTokens: 4, llmCostUsd: null, pricingBasis: 'UNPRICED' })
    })
    it('includes rejected provider responses and leaves unfinished attempts unpriced', async () => {
      const attempt = (responseId: string) => ({ event: 'triage_provider_attempt', detail: { version: 1, responseId, model: 'gpt-4o-mini', usage: null } })
      const first = attempt('11111111-1111-4111-8111-111111111111')
      const second = attempt('22222222-2222-4222-8222-222222222222')
      const events = [first, { event: 'triage_provider_response', detail: { ...first.detail,
        usage: { inputTokens: 40, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 0 } } },
      second, { event: 'triage_provider_response', detail: { ...second.detail,
        usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 7, cacheWriteTokens: 0 } } }]
      vi.mocked(prisma.auditPipelineEvent.findMany).mockResolvedValueOnce(events as never)
      await persistAuditRunCost('rejected-then-valid', { ...baseMetrics, phase: 'triage', llmInputTokens: 100, llmOutputTokens: 10 })
      expect(mockUpsert.mock.lastCall?.[0].create).toMatchObject({ triageInputTokens: 140, triageOutputTokens: 15, pricingBasis: 'CONFIGURED_ESTIMATE' })
      vi.mocked(prisma.auditPipelineEvent.findMany).mockResolvedValueOnce([...events, attempt('33333333-3333-4333-8333-333333333333')] as never)
      await persistAuditRunCost('rejected-then-valid', { ...baseMetrics, phase: 'triage' })
      expect(mockUpsert.mock.lastCall?.[0].create).toMatchObject({ triageInputTokens: 140, triageCostUsd: null, llmCostUsd: null, pricingBasis: 'UNPRICED' })
    })
    it('upserts with triage-specific fields', async () => {
      mockUpsert.mockResolvedValue({} as never)
      await persistAuditRunCost('audit-2', {
        ...baseMetrics,
        phase: 'triage',
      })
      expect(mockUpsert).toHaveBeenCalledTimes(1)
      const args = mockUpsert.mock.calls[0][0]
      expect(args.create.triageInputTokens).toBe(1000)
      expect(args.create.triageOutputTokens).toBe(500)
      expect(args.create.triageModel).toBe('gpt-4o-mini')
    })
  })

  describe('prescription phase', () => {
    it('preserves unknown initial consumption when guidance creates the first cost row', async () => {
      mockFindUnique.mockResolvedValue(null)
      mockCreate.mockResolvedValue({} as never)
      vi.mocked(prisma.auditPipelineEvent.findMany).mockResolvedValueOnce([
        { event: 'triage_provider_attempt', detail: { version: 1,
          responseId: '55555555-5555-4555-8555-555555555555', model: 'gpt-4o-mini', usage: null } },
      ] as never)
      await persistAuditRunCost('unknown-initial', { ...baseMetrics, phase: 'prescription' })
      expect(mockCreate.mock.lastCall?.[0].data).toMatchObject({ triageCostUsd: null,
        prescriptionInputTokens: 1000, llmCostUsd: null, estimatedCostUsd: null, pricingBasis: 'UNPRICED' })
    })
    it('prices separately measured responses and keeps missing consumption unpriced', async () => {
      mockFindUnique.mockResolvedValue({ triageInputTokens: 10, triageOutputTokens: 2,
        pricingBasis: 'CONFIGURED_ESTIMATE', triageCostUsd: new Prisma.Decimal(0.001),
        triageModel: 'gpt-4o-mini', durationMs: 3000, pagespeedCalls: 0 } as never)
      const measured = { ...baseMetrics, phase: 'prescription' as const,
        llmModel: 'gpt-4o-mini,claude-sonnet-5', llmInputTokens: 2_000_000, llmOutputTokens: 0,
        llmMeasurements: [{ model: 'gpt-4o-mini', inputTokens: 1_000_000, outputTokens: 0 },
          { model: 'claude-sonnet-5', inputTokens: 1_000_000, outputTokens: 0 }] }
      await persistAuditRunCost('measured', measured)
      expect(mockUpdate.mock.lastCall?.[0].data.prescriptionCostUsd?.toString()).toBe('2.15')
      await persistAuditRunCost('measured', { ...measured, llmUsageComplete: false })
      expect(mockUpdate.mock.lastCall?.[0].data).toMatchObject({ prescriptionCostUsd: null, llmCostUsd: null, pricingBasis: 'UNPRICED' })
    })

    it('accumulates tokens and costs from existing triage record', async () => {
      const existing = {
        triageInputTokens: 800,
        triageOutputTokens: 200,
        pricingBasis:'CONFIGURED_ESTIMATE',triageCostUsd: new Prisma.Decimal(0.001),
        triageModel: 'gpt-4o-mini',
        durationMs: 3000,
        pagespeedCalls: 1,
      }
      mockFindUnique.mockResolvedValue(existing as never)
      mockUpdate.mockResolvedValue({} as never)

      await persistAuditRunCost('audit-3', {
        ...baseMetrics,
        phase: 'prescription',
      })

      expect(mockUpdate).toHaveBeenCalledTimes(1)
      const data = mockUpdate.mock.calls[0][0].data
      expect(data.llmInputTokens).toBe(1800)
      expect(data.llmOutputTokens).toBe(700)
      expect(data.prescriptionInputTokens).toBe(1000)
      expect(data.prescriptionOutputTokens).toBe(500)
      expect(data.durationMs).toBe(5000)
      expect(data.pagespeedCalls).toBe(2)
    })

    it('records the prescription spend when no triage record was written', async () => {
      mockFindUnique.mockResolvedValue(null)
      mockCreate.mockResolvedValue({} as never)
      await persistAuditRunCost('audit-4', {
        ...baseMetrics,
        phase: 'prescription',
      })
      expect(mockUpdate).not.toHaveBeenCalled()
      expect(mockCreate).toHaveBeenCalledTimes(1)
      const data = mockCreate.mock.calls[0][0].data
      expect(data.auditId).toBe('audit-4')
      expect(data.prescriptionInputTokens).toBe(1000)
      expect(data.prescriptionOutputTokens).toBe(500)
      expect(data.llmInputTokens).toBe(1000)
      expect(data.llmOutputTokens).toBe(500)
      expect(data.estimatedCostUsd).not.toBeNull()
      expect(data.pricingBasis).toBe('CONFIGURED_ESTIMATE')
    })

    it('adopts the initial analysis the provider log already holds', async () => {
      mockFindUnique.mockResolvedValue(null)
      mockCreate.mockResolvedValue({} as never)
      vi.mocked(prisma.auditPipelineEvent.findMany).mockResolvedValueOnce([
        { event: 'triage_provider_attempt', detail: { version: 1, responseId: '44444444-4444-4444-8444-444444444444', model: 'gpt-4o-mini', usage: null } },
        { event: 'triage_provider_response', detail: { version: 1, responseId: '44444444-4444-4444-8444-444444444444', model: 'gpt-4o-mini',
          usage: { inputTokens: 40, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } } },
      ] as never)
      await persistAuditRunCost('audit-5', { ...baseMetrics, phase: 'prescription' })
      const data = mockCreate.mock.calls[0][0].data
      expect(data.triageInputTokens).toBe(40)
      expect(data.prescriptionInputTokens).toBe(1000)
      expect(data.llmInputTokens).toBe(1040)
      expect(data.llmOutputTokens).toBe(510)
    })
  })

  describe('phase accumulation', () => {
    it('keeps the recorded prescription spend when a later phase reports the initial analysis', async () => {
      mockFindUnique.mockResolvedValue({
        pricingBasis: 'CONFIGURED_ESTIMATE', triageInputTokens: 800, triageOutputTokens: 200, triageModel: 'gpt-4o-mini',
        triageCostUsd: new Prisma.Decimal(0.001),
        prescriptionInputTokens: 500, prescriptionOutputTokens: 100, prescriptionModel: 'claude-sonnet-5',
        prescriptionCostUsd: new Prisma.Decimal(0.002),
        durationMs: 3000, pagespeedCalls: 1,
      } as never)
      mockUpsert.mockResolvedValue({} as never)
      await persistAuditRunCost('audit-6', { ...baseMetrics, phase: 'full' })
      const data = mockUpsert.mock.lastCall?.[0].update
      expect(data.llmInputTokens).toBe(1500)
      expect(data.llmOutputTokens).toBe(600)
      expect(data.triageInputTokens).toBe(1000)
      expect(data.prescriptionInputTokens).toBeUndefined()
      expect(data.durationMs).toBe(5000)
      expect(data.pagespeedCalls).toBe(2)
    })

    it('keeps the recorded prescription spend when the initial analysis is recorded again', async () => {
      mockFindUnique.mockResolvedValue({
        pricingBasis: 'CONFIGURED_ESTIMATE', triageInputTokens: 0, triageOutputTokens: 0, triageModel: null,
        triageCostUsd: new Prisma.Decimal(0),
        prescriptionInputTokens: 500, prescriptionOutputTokens: 100, prescriptionModel: 'claude-sonnet-5',
        prescriptionCostUsd: new Prisma.Decimal(0.002),
        durationMs: 3000, pagespeedCalls: 1,
      } as never)
      mockUpsert.mockResolvedValue({} as never)
      await persistAuditRunCost('audit-7', { ...baseMetrics, phase: 'triage' })
      const data = mockUpsert.mock.lastCall?.[0].update
      expect(data.llmInputTokens).toBe(1500)
      expect(data.prescriptionInputTokens).toBeUndefined()
    })
  })
})

describe('sumEstimatedCost', () => {
  it('returns sum from aggregate', async () => {
    mockAggregate.mockResolvedValue({
      _sum: { estimatedCostUsd: new Prisma.Decimal(42.5) },
    } as never)
    const total = await sumEstimatedCost()
    expect(total).toBeCloseTo(42.5, 10)
  })

  it('returns 0 when no rows exist', async () => {
    mockAggregate.mockResolvedValue({ _sum: { estimatedCostUsd: null } } as never)
    expect(await sumEstimatedCost()).toBe(0)
  })

  it('passes where filter through', async () => {
    mockAggregate.mockResolvedValue({
      _sum: { estimatedCostUsd: new Prisma.Decimal(10) },
    } as never)
    await sumEstimatedCost({ audit: { status: 'COMPLETED' } })
    expect(mockAggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { audit: { status: 'COMPLETED' } } })
    )
  })
})

describe('sumEstimatedCostForDomain', () => {
  it('returns sum for matching completed audits', async () => {
    mockAggregate.mockResolvedValue({
      _sum: { estimatedCostUsd: new Prisma.Decimal(7.5) },
    } as never)
    const total = await sumEstimatedCostForDomain('example.com')
    expect(total).toBeCloseTo(7.5, 10)
    const where = mockAggregate.mock.calls[0][0]?.where
    expect(where?.audit?.status).toBe('COMPLETED')
  })

  it('returns 0 when no matching audits', async () => {
    mockAggregate.mockResolvedValue({ _sum: { estimatedCostUsd: null } } as never)
    expect(await sumEstimatedCostForDomain('missing.com')).toBe(0)
  })
})

describe('getCostOutliers', () => {
  it('returns mapped outliers from recent runs', async () => {
    mockFindMany.mockResolvedValue([
      {
        auditId: 'a1',
        llmModel: 'claude-sonnet-5',
        estimatedCostUsd: new Prisma.Decimal(12.34),
        llmInputTokens: 5000,
        llmOutputTokens: 1000,
        audit: { url: 'https://example.com', normalizedDomain: 'example.com' },
      },
    ] as never)

    const outliers = await getCostOutliers(7)
    expect(outliers).toHaveLength(1)
    expect(outliers[0].auditId).toBe('a1')
    expect(outliers[0].domain).toBe('example.com')
    expect(outliers[0].model).toBe('claude-sonnet-5')
    expect(outliers[0].estimatedCostUsd).toBeCloseTo(12.34, 10)
  })

  it('falls back to url when normalizedDomain is null', async () => {
    mockFindMany.mockResolvedValue([
      {
        auditId: 'a2',
        llmModel: null,
        estimatedCostUsd: new Prisma.Decimal(1),
        llmInputTokens: 100,
        llmOutputTokens: 50,
        audit: { url: 'https://fallback.com', normalizedDomain: null },
      },
    ] as never)

    const outliers = await getCostOutliers()
    expect(outliers[0].domain).toBe('https://fallback.com')
    expect(outliers[0].model).toBeNull()
  })

  it('returns empty array when no runs found', async () => {
    mockFindMany.mockResolvedValue([] as never)
    expect(await getCostOutliers(30)).toEqual([])
  })
})
