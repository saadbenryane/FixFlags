import { executionTransaction } from '@/lib/audit/execution-ownership'
import { CostPricingBasis, Prisma } from '@prisma/client'
import { INITIAL_ANALYSIS_PROVIDER_PHASES, sumProviderPhases } from '@/lib/audit/provider-usage'
import { prisma } from '@/lib/db'
import { type LlmUsage } from '@/lib/audit/provider-usage-contract'
import { readExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { PAGESPEED_PUBLIC_SIGN_IN_REDIRECT } from '@/lib/audit/performance-measurement'
import { estimateLlmCostUsd, estimateLlmMeasurementCostUsd } from './provider-pricing'
export { estimateLlmCostUsd, estimateLlmMeasurementCostUsd } from './provider-pricing'

export type LlmCostPhase = 'triage' | 'prescription' | 'full'

export interface AuditRunCostMetrics {
  llmRecordedCostUsd?: number | null
  llmUsageComplete?: boolean
  llmMeasurements?: LlmUsage[]
  durationMs: number
  llmInputTokens: number
  llmOutputTokens: number
  llmModel: string
  pagespeedCalls: number
  phase?: LlmCostPhase
  pagesReviewed?: number
  openCheckRequests?: number
  /** Prompt-cache tokens served from cache this run (priced at the cache-read rate). */
  llmCacheReadTokens?: number
  /** Prompt-cache tokens written to cache this run (Anthropic 5-min write premium). */
  llmCacheWriteTokens?: number
}

function coverageCostFields(metrics: AuditRunCostMetrics) {
  return {
    ...(typeof metrics.pagesReviewed === 'number' ? { pagesReviewed: metrics.pagesReviewed } : {}),
    ...(typeof metrics.openCheckRequests === 'number'
      ? { openCheckRequests: metrics.openCheckRequests }
      : {}),
  }
}

function configuredRate(value: string | undefined, defaultRate: number) {
  const rate = value?.trim() ? Number(value) : defaultRate
  return Number.isFinite(rate) && rate >= 0 ? rate : null
}

export function computeInfraOverheadUsd(pagespeedCalls: number, browserCapacityMs: number): number | null {
  // PageSpeed uses quota. Only price a call if an explicit metered rate applies.
  const pageSpeed = configuredRate(process.env.COST_PAGESPEED_PER_CALL, 0)
  const browser = configuredRate(process.env.COST_BROWSER_PER_SECOND, 0.0001)
  if (pageSpeed === null || browser === null) return null
  return pagespeedCalls * pageSpeed + (browserCapacityMs / 1000) * browser
}

type Measurement = LlmUsage

/** One phase's recorded provider usage together with the price of that usage. */
type PhaseSpend = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  model: string | null
  costUsd: number | null
}

/** Price usage from per-model measurements. A run that used more than one
 * model cannot be priced from a joined model string. */
function priceMeasurements(measurements: readonly Measurement[]): number | null {
  const costs = measurements.map(estimateLlmMeasurementCostUsd)
  return costs.some(cost => cost === null) ? null : costs.reduce<number>((sum, cost) => sum + cost!, 0)
}

function measurementTotals(measurements: readonly Measurement[]) {
  return {
    inputTokens: measurements.reduce((sum, item) => sum + item.inputTokens, 0),
    outputTokens: measurements.reduce((sum, item) => sum + item.outputTokens, 0),
    cacheReadTokens: measurements.reduce((sum, item) => sum + (item.cacheReadTokens ?? 0), 0),
    cacheWriteTokens: measurements.reduce((sum, item) => sum + (item.cacheWriteTokens ?? 0), 0),
    model: [...new Set(measurements.map(item => item.model).filter(Boolean))].join(',') || null,
  }
}

/** The price a phase recorded. A null price means the consumption of that
 * phase is unknown, which is different from a phase that cost nothing. */
function recordedCost(value: Prisma.Decimal | null, basis: CostPricingBasis): number | null {
  return value == null || basis !== 'CONFIGURED_ESTIMATE' && basis !== 'UNPRICED' ? null : value.toNumber()
}

/** The usage a caller measured outside the provider response log. */
function callerSpend(metrics: AuditRunCostMetrics): PhaseSpend {
  const complete = metrics.llmUsageComplete !== false
  if (metrics.llmMeasurements) {
    return { ...measurementTotals(metrics.llmMeasurements),
      costUsd: complete ? metrics.llmRecordedCostUsd !== undefined ? metrics.llmRecordedCostUsd : priceMeasurements(metrics.llmMeasurements) : null }
  }
  return {
    inputTokens: metrics.llmInputTokens,
    outputTokens: metrics.llmOutputTokens,
    cacheReadTokens: metrics.llmCacheReadTokens ?? 0,
    cacheWriteTokens: metrics.llmCacheWriteTokens ?? 0,
    model: metrics.llmModel || null,
    costUsd: complete ? estimateLlmCostUsd(metrics.llmModel, metrics.llmInputTokens, metrics.llmOutputTokens,
      metrics.llmCacheReadTokens ?? 0, metrics.llmCacheWriteTokens ?? 0) : null,
  }
}

/** The provider responses an audit recorded for its initial analysis. A
 * recorded attempt without its response leaves the consumption unknown
 * rather than zero, so the phase stays unpriced. */
async function readLoggedInitialAnalysis(auditId: string): Promise<PhaseSpend | null> {
  const events = await prisma.auditPipelineEvent.findMany({ where: { auditId,
    event: { in: INITIAL_ANALYSIS_PROVIDER_PHASES.flatMap(name => [`${name}_provider_attempt`, `${name}_provider_response`]) } },
    select: { event: true, detail: true } })
  if (!events.length) return null
  const usage = sumProviderPhases(events, INITIAL_ANALYSIS_PROVIDER_PHASES)
  return { ...measurementTotals(usage.measurements), model: usage.model || null,
    costUsd: usage.complete ? usage.estimatedCostUsd : null }
}

/** Generation counters are monotonic across retry and continuation. A missing
 * settlement cannot contribute zero. Progressive finalization and prescription
 * consume retained evidence and do not allocate native browser contexts. */
async function readBrowserCapacity(tx: Prisma.TransactionClient, auditId: string) {
  const [usage] = await tx.$queryRaw<Array<{ observedMs: number; hasMeasurements: boolean; complete: boolean }>>`
    SELECT COALESCE(SUM("browserCapacityMs"), 0)::double precision AS "observedMs",
      COALESCE(BOOL_OR("browserMeteredGenerations" > 0 OR "browserCapacityMs" > 0), false) AS "hasMeasurements",
      COALESCE(BOOL_AND("workGeneration" = "browserMeteredGenerations" AND
        ("workGeneration" > 0 OR "workState" IS DISTINCT FROM 'COMPLETED' OR status = 'NOT_APPLICABLE')), false) AS complete
    FROM audit_execution_tasks
    WHERE "auditId" = ${auditId} AND "workKind" NOT IN ('finalize', 'prescription')
  `
  const measured = usage?.hasMeasurements && usage.observedMs <= 2_147_483_647
  return { browserCapacityMs: measured ? usage.observedMs : null, browserCapacityComplete: Boolean(measured && usage.complete) }
}

/** A valid provider result proves its last request. A locally withheld
 * request and a failed provider attempt each need independent evidence. */
async function readPageSpeedAttempts(tx: Prisma.TransactionClient, auditId: string) {
  const [usage] = await tx.$queryRaw<Array<{ calls: number; complete: boolean }>>`
    WITH tasks AS MATERIALIZED (
      SELECT id, "workAttempts" AS attempts, "workState" AS state,
        COALESCE("workInput"->>'device', 'desktop') AS device,
        "workResult" AS result,
        "workState" = 'BLOCKED' AND "workAttempts" > 0 AND "workErrorCode" = ${PAGESPEED_PUBLIC_SIGN_IN_REDIRECT}
          AND "workResult"->>'kind' = 'pagespeed' AND "workResult"->'version' = '1'::jsonb
          AND "workResult"->'data'->'desktop' = 'null'::jsonb AND "workResult"->'data'->'mobile' = 'null'::jsonb
          AND jsonb_typeof("workResult"->'data'->(COALESCE("workInput"->>'device', 'desktop') || 'Error')) = 'string'
          AS withheld_locally
      FROM audit_execution_tasks
      WHERE "auditId" = ${auditId} AND "workKind" = 'pagespeed'
    ), observed AS (
      SELECT id AS task_id, attempts AS attempt FROM tasks
      WHERE state = 'COMPLETED' AND attempts > 0 AND result->>'kind' = 'pagespeed'
        AND result->'version' = '1'::jsonb AND jsonb_typeof(result->'data'->device) = 'object'
      UNION
      SELECT t.id, e.attempt FROM tasks t JOIN audit_pipeline_events e ON e."executionId" = t.id
      WHERE e."auditId" = ${auditId} AND e.event = 'provider_attempt_observed' AND e.attempt BETWEEN 1 AND t.attempts
        AND e.detail->'version' = '1'::jsonb AND e.detail->>'device' = t.device
        AND (e.detail#>>'{diagnostic,kind}' IN ('request_deadline', 'connection_failed', 'response_stream_failed', 'http_response')
          OR e.detail#>>'{failure,code}' IN ('PROVIDER_QUOTA', 'PROVIDER_REFUSED', 'PROVIDER_RESPONSE_INVALID',
            'MEASUREMENT_INCOMPLETE', 'MEASUREMENT_AUTHENTICATION_REDIRECT'))
    ), counted AS (
      SELECT t.id, t.attempts, t.state, count(o.attempt) AS calls,
        CASE WHEN t.withheld_locally AND count(o.attempt) FILTER (WHERE o.attempt = t.attempts) = 0 THEN 1 ELSE 0 END AS withheld
      FROM tasks t LEFT JOIN observed o ON o.task_id = t.id GROUP BY t.id, t.attempts, t.state, t.withheld_locally
    )
    SELECT COALESCE(SUM(calls), 0)::int AS calls,
      count(*) FILTER (WHERE calls + withheld = attempts AND state IN ('COMPLETED', 'BLOCKED', 'EXHAUSTED')) = count(*) AS complete
    FROM counted
  `
  return usage
}

export async function persistAuditRunCost(
  auditId: string,
  metrics: AuditRunCostMetrics,
): Promise<void> {
  const phase = metrics.phase ?? 'full'
  const admission = await prisma.audit.findUniqueOrThrow({
    where: { id: auditId },
    select: { planAtAdmission: true, executionSpec: true },
  })
  const progressive = readExecutionSpec(admission.executionSpec)?.engine === 'progressive-v1'
  // The provider response log is the authoritative record of what an audit
  // spent. The initial analysis owns the triage, journey planner and journey
  // evaluator responses; the prescription phase owns the repair guidance it
  // produced. Each phase writes only its own columns and recomputes the
  // cumulative total from them, so a phase can never erase the spend another
  // phase already recorded.
  const logged = await readLoggedInitialAnalysis(auditId)
  await executionTransaction(async tx => {
    // The Audit lock serializes phase totals for worker and post-settlement writers.
    await tx.$queryRaw`SELECT id FROM audits WHERE id = ${auditId} FOR UPDATE`
    const existing = await tx.auditRunCost.findUnique({ where: { auditId } })
    const prescription = phase === 'prescription'
    const own = prescription
      ? callerSpend(metrics)
      : (logged
          ? { ...logged, costUsd: metrics.llmUsageComplete === false ? null : logged.costUsd }
          : callerSpend(metrics))
    const prior = prescription
      ? (existing
          ? { inputTokens: existing.triageInputTokens, outputTokens: existing.triageOutputTokens,
              model: existing.triageModel, costUsd: recordedCost(existing.triageCostUsd, existing.pricingBasis) }
          : (logged ?? { inputTokens: 0, outputTokens: 0, model: null, costUsd: 0 }))
      : (existing
          ? { inputTokens: existing.prescriptionInputTokens, outputTokens: existing.prescriptionOutputTokens,
              model: existing.prescriptionModel, costUsd: recordedCost(existing.prescriptionCostUsd, existing.pricingBasis) }
          : { inputTokens: 0, outputTokens: 0, model: null, costUsd: 0 })

    const totalLlmCost = prior.costUsd === null || own.costUsd === null ? null : prior.costUsd + own.costUsd
    const durationMs = Math.max(existing?.durationMs ?? 0, metrics.durationMs)
    const pageSpeed = progressive ? await readPageSpeedAttempts(tx, auditId)
      : { calls: Math.max(existing?.pagespeedCalls ?? 0, metrics.pagespeedCalls), complete: true }
    const browser = progressive
      ? prescription && existing ? { browserCapacityMs: existing.browserCapacityMs, browserCapacityComplete: existing.browserCapacityComplete }
        : await readBrowserCapacity(tx, auditId)
      : { browserCapacityMs: null, browserCapacityComplete: false }
    const pricedCapacityMs = progressive ? browser.browserCapacityComplete ? browser.browserCapacityMs : null : durationMs
    const overhead = pricedCapacityMs === null || !pageSpeed.complete ? null
      : computeInfraOverheadUsd(pageSpeed.calls, pricedCapacityMs)
    const estimatedCostUsd = totalLlmCost === null || overhead === null ? null : totalLlmCost + overhead
    const cumulative = {
      durationMs,
      ...browser,
      llmInputTokens: prior.inputTokens + own.inputTokens,
      llmOutputTokens: prior.outputTokens + own.outputTokens,
      llmModel: [prior.model, own.model].filter(Boolean).join(',') || null,
      llmCostUsd: decimalCost(totalLlmCost),
      pagespeedCalls: pageSpeed.calls,
      pagespeedUsageComplete: progressive ? pageSpeed.complete : null,
      estimatedCostUsd: decimalCost(estimatedCostUsd),
      pricingBasis: (estimatedCostUsd === null ? 'UNPRICED' : 'CONFIGURED_ESTIMATE') as CostPricingBasis,
    }
    const phaseColumns = prescription
      ? { prescriptionInputTokens: own.inputTokens, prescriptionOutputTokens: own.outputTokens,
          prescriptionModel: own.model, prescriptionCostUsd: decimalCost(own.costUsd) }
      : { triageInputTokens: own.inputTokens, triageOutputTokens: own.outputTokens,
          triageModel: own.model, triageCostUsd: decimalCost(own.costUsd) }

    if (prescription) {
      // A prescription can be settled without a recorded triage. Its own spend
      // is still recorded, and the initial analysis the log already holds is
      // adopted so that no earlier spend is lost.
      if (existing) {
        await tx.auditRunCost.update({
          where: { auditId },
          data: { ...cumulative, ...phaseColumns },
        })
      } else {
        await tx.auditRunCost.create({
          data: {
            auditId,
            planAtRun: admission.planAtAdmission,
            ...cumulative,
            triageInputTokens: prior.inputTokens, triageOutputTokens: prior.outputTokens,
            triageModel: prior.model, triageCostUsd: decimalCost(prior.costUsd),
            ...phaseColumns,
          },
        })
      }
      return
    }

    await tx.auditRunCost.upsert({
        where: { auditId },
        create: {
          auditId,
          planAtRun: admission.planAtAdmission,
          ...cumulative,
          ...coverageCostFields(metrics),
          ...phaseColumns,
        },
        update: {
          ...cumulative,
          ...coverageCostFields(metrics),
          ...phaseColumns,
        },
      })
  })
}

export function formatUsd(amount: number | Prisma.Decimal | null | undefined): string {
  if (amount === null || amount === undefined) return 'Not priced'
  const value = typeof amount === 'number' ? amount : amount.toNumber()
  if (value < 0.01) return `$${value.toFixed(4)}`
  return `$${value.toFixed(2)}`
}

export async function sumEstimatedCost(where?: Prisma.AuditRunCostWhereInput): Promise<number> {
  const result = await prisma.auditRunCost.aggregate({
    where,
    _sum: { estimatedCostUsd: true },
  })
  return result._sum.estimatedCostUsd?.toNumber() ?? 0
}

/** Sum estimated run cost for completed audits on a domain. */
export async function sumEstimatedCostForDomain(normalizedDomain: string): Promise<number> {
  const result = await prisma.auditRunCost.aggregate({
    where: {
      audit: {
        status: 'COMPLETED',
        normalizedDomain,
      },
    },
    _sum: { estimatedCostUsd: true },
  })
  return result._sum.estimatedCostUsd?.toNumber() ?? 0
}

export function decimalCost(value: number): Prisma.Decimal
export function decimalCost(value: number | null): Prisma.Decimal | null
export function decimalCost(value: number | null): Prisma.Decimal | null {
  return value === null ? null : new Prisma.Decimal(value)
}

export async function getCostOutliers(days: number = 7): Promise<
  Array<{
    auditId: string
    domain: string
    model: string | null
    estimatedCostUsd: number
    inputTokens: number
    outputTokens: number
  }>
> {
  const since = new Date(Date.now() - days * 86_400_000)
  const costs = await prisma.auditRunCost.findMany({
    where: { createdAt: { gte: since }, estimatedCostUsd: { not: null } },
    orderBy: { estimatedCostUsd: 'desc' },
    take: 10,
    include: {
      audit: { select: { url: true, normalizedDomain: true } },
    },
  })
  return costs.map((cost) => ({
    auditId: cost.auditId,
    domain: cost.audit.normalizedDomain ?? cost.audit.url,
    model: cost.llmModel,
    estimatedCostUsd: cost.estimatedCostUsd!.toNumber(),
    inputTokens: cost.llmInputTokens,
    outputTokens: cost.llmOutputTokens,
  }))
}
