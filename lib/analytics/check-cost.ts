import { prisma } from '@/lib/db'
import { Prisma, type CostPricingBasis } from '@prisma/client'

/**
 * Configured estimates for terminal runs created within the window.
 * Unknown and legacy costs stay unpriced.
 */
export type CostDistribution = { count: number; missing: number; medianUsd: number | null; p90Usd: number | null; totalUsd: number }
type CheckCostCohort = 'anonymousFirstCheck' | 'watchSiteCheck' | 'watchOutcomeCheck' | 'watchOtherCheck' | 'otherCheck' | 'internalCheck'
type BrowserCapacityDistribution = { medianMs: number | null; measured: number }
export type CheckCostGap = 'missingReceipt' | 'legacyEstimate' | 'browserUsage' | 'aiCost' | 'pageSpeedUsage' | 'unrecorded'
type CheckDistribution = CostDistribution & { browser: BrowserCapacityDistribution; gaps: Partial<Record<CheckCostGap, number>> }
export type CheckCostSummary = Record<CheckCostCohort | 'perActiveSite', CheckDistribution> & { windowDays: number }

const MAX_COST_RUNS = 20_000

type CostRow = { owned: boolean; projectId: string | null; cohort: CheckCostCohort; costUsd: number | null; browserCapacityMs: number | null;
  pricingBasis: CostPricingBasis | null; aiCostKnown: boolean; pagespeedUsageComplete: boolean | null }
type CostSample = Pick<CostRow, 'costUsd' | 'browserCapacityMs'> & { gaps: ReadonlySet<CheckCostGap> }

/** Reporting queries use the same cost receipt and fixed table alias. */
export const configuredCheckEstimateSql = Prisma.sql`CASE
  WHEN cost."pricingBasis" = 'CONFIGURED_ESTIMATE' AND cost."browserCapacityComplete" AND cost."browserCapacityMs" IS NOT NULL
  THEN cost."estimatedCostUsd"::double precision END`

function percentile(sorted: number[], ratio: number) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))] : null
}

export function distribution(values: readonly (number | null)[]): CostDistribution {
  const known = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value)).toSorted((a, b) => a - b)
  return {
    count: values.length,
    missing: values.length - known.length,
    medianUsd: percentile(known, 0.5),
    p90Usd: percentile(known, 0.9),
    totalUsd: known.reduce((sum, value) => sum + value, 0),
  }
}

function costGaps(row: CostRow): CheckCostGap[] {
  if (row.costUsd !== null) return []
  if (!row.pricingBasis) return ['missingReceipt']
  if (row.pricingBasis === 'LEGACY_ESTIMATE') return ['legacyEstimate']
  const gaps: CheckCostGap[] = []
  if (row.browserCapacityMs === null) gaps.push('browserUsage')
  if (!row.aiCostKnown) gaps.push('aiCost')
  if (row.pagespeedUsageComplete === false) gaps.push('pageSpeedUsage')
  return gaps.length ? gaps : ['unrecorded']
}

export function summarizeCheckCosts(rows: readonly CostRow[], windowDays: number): CheckCostSummary {
  const cohorts: Record<CheckCostCohort, CostSample[]> = {
    anonymousFirstCheck: [], watchSiteCheck: [], watchOutcomeCheck: [], watchOtherCheck: [], otherCheck: [], internalCheck: [],
  }
  const perSite = new Map<string, CostSample>()
  for (const row of rows) {
    const gaps = new Set(costGaps(row))
    cohorts[row.cohort].push({ costUsd: row.costUsd, browserCapacityMs: row.browserCapacityMs, gaps })
    if (row.cohort === 'internalCheck' || !row.owned || !row.projectId) continue
    const current = perSite.get(row.projectId) ?? { costUsd: 0, browserCapacityMs: 0, gaps: new Set<CheckCostGap>() }
    // A Site with any unmeasured run has an unknown total for that dimension.
    perSite.set(row.projectId, {
      costUsd: current.costUsd === null || row.costUsd === null ? null : current.costUsd + row.costUsd,
      browserCapacityMs: current.browserCapacityMs === null || row.browserCapacityMs === null ? null : current.browserCapacityMs + row.browserCapacityMs,
      gaps: new Set([...current.gaps, ...gaps]),
    })
  }
  const summary = (cohort: readonly CostSample[]): CheckDistribution => {
    const browser = cohort.flatMap(row => row.browserCapacityMs === null ? [] : [row.browserCapacityMs]).toSorted((a, b) => a - b)
    const gaps: CheckDistribution['gaps'] = {}
    for (const row of cohort) for (const gap of row.gaps) gaps[gap] = (gaps[gap] ?? 0) + 1
    return { ...distribution(cohort.map(row => row.costUsd)), browser: { medianMs: percentile(browser, 0.5), measured: browser.length }, gaps }
  }
  return {
    anonymousFirstCheck: summary(cohorts.anonymousFirstCheck),
    watchSiteCheck: summary(cohorts.watchSiteCheck),
    watchOutcomeCheck: summary(cohorts.watchOutcomeCheck),
    watchOtherCheck: summary(cohorts.watchOtherCheck),
    otherCheck: summary(cohorts.otherCheck),
    internalCheck: summary(cohorts.internalCheck),
    perActiveSite: summary([...perSite.values()]),
    windowDays,
  }
}

export async function loadCheckCostSummary(since: Date, windowDays: number, until = new Date()): Promise<CheckCostSummary | null> {
  // Attribute each physical execution once. A Watch key may attach a duty to
  // an execution already requested elsewhere without starting a second check.
  const rows = await prisma.$queryRaw<CostRow[]>`
    WITH cohort AS MATERIALIZED (
      SELECT id, "userId", "parentId", "projectId", "recheckTrigger", "auditMode", source,
        "executionSpec"->>'scope' AS scope, "executionSpec"->>'environment' AS environment
      FROM audits WHERE "createdAt" >= ${since} AND "createdAt" < ${until} AND status IN ('COMPLETED', 'FAILED')
      LIMIT ${MAX_COST_RUNS + 1}
    )
    SELECT a."userId" IS NOT NULL AS owned, a."projectId",
      CASE WHEN a.source = 'SEED' OR a.environment <> 'production' OR admission.environment <> 'production' OR admission.source = 'INTERNAL'
          OR admission.context ? 'adminOperationId' THEN 'internalCheck'
        WHEN admission.source = 'WATCH' OR (admission.source IS NULL AND a."recheckTrigger" = 'WATCH' AND a."projectId" IS NOT NULL)
          THEN CASE a.scope WHEN 'SITE' THEN 'watchSiteCheck' WHEN 'OUTCOMES' THEN 'watchOutcomeCheck' ELSE 'watchOtherCheck' END
        WHEN a."parentId" IS NULL AND a."auditMode" = 'SINGLE' AND (a."userId" IS NULL OR EXISTS (
          SELECT 1 FROM provisional_sites p WHERE p."primaryAuditId" = a.id AND p."claimedProjectId" = a."projectId"
        )) THEN 'anonymousFirstCheck'
        ELSE 'otherCheck'
      END AS cohort,
      CASE WHEN cost."browserCapacityComplete" THEN cost."browserCapacityMs" END AS "browserCapacityMs",
      cost."pricingBasis", cost."llmCostUsd" IS NOT NULL AS "aiCostKnown", cost."pagespeedUsageComplete",
      ${configuredCheckEstimateSql} AS "costUsd"
    FROM cohort a LEFT JOIN audit_run_costs cost ON cost."auditId" = a.id
    LEFT JOIN LATERAL (
      SELECT r.source, r.environment, r.context FROM run_requests r
      WHERE r."auditId" = a.id AND r."projectId" = a."projectId"
      ORDER BY r."requestedAt", r.id LIMIT 1
    ) admission ON TRUE
  `
  return rows.length > MAX_COST_RUNS ? null : summarizeCheckCosts(rows, windowDays)
}
