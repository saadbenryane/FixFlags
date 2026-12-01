import { prisma } from '@/lib/db'
import { DEFAULT_AVAILABILITY_EVALUATOR } from '@/lib/sites/domain/outcome-evaluation'
import { configuredCheckEstimateSql } from './check-cost'
import { PAGE_WATCH_SAVED, SITE_EVENT_VERSION } from './site-events'

export type PageWatchActivation = {
  awaitingSchedule: number
  awaitingResult: number
  settledWithoutProof: number
  firstClear: number
  firstFlag: number
  medianSecondsToResult: number | null
  terminalExecutions: number
  measuredExecutions: number
  medianBrowserMs: number | null
  pricedExecutions: number
  configuredCostUsd: number | null
}

/** One save per page check, one clock per scheduled duty, and one cost per physical execution.
 * Only the binding version saved by this action can establish its first result. */
export async function loadPageWatchActivation(since: Date, asOf = new Date()): Promise<PageWatchActivation> {
  const [result] = await prisma.$queryRaw<PageWatchActivation[]>`
    WITH saved AS MATERIALIZED (
      SELECT outcome.id, p.id AS "projectId", p."userId", event."createdAt" AS "savedAt",
        event.properties->>'bindingKey' AS "bindingKey", event.properties->'bindingVersion' AS "bindingVersion"
      FROM site_lifecycle_events event
      JOIN projects p ON p.id = event."projectId" AND p."userId" = event."userId" AND p."deletedAt" IS NULL
      JOIN site_outcomes outcome ON outcome.id = event.properties->>'outcomeId' AND outcome."projectId" = p.id
        AND outcome.kind = 'AVAILABILITY' AND outcome.environment = 'production'
      WHERE event.name = ${PAGE_WATCH_SAVED} AND event.version = ${SITE_EVENT_VERSION}
        AND event."idempotencyKey" = ${PAGE_WATCH_SAVED + ':'} || outcome.id
        AND event."createdAt" BETWEEN ${since} AND ${asOf}
    ), scheduled AS MATERIALIZED (
      SELECT s.*, r.id AS "requestId", observed.id AS "auditId", k."admittedAt",
        observed.status AS "auditStatus", observed."completedAt" AS "auditCompletedAt",
        observed."startedAt", r.status AS "requestStatus", r."completedAt" AS "requestCompletedAt"
      FROM saved s
      JOIN run_request_outcomes selection ON selection."outcomeId" = s.id
      JOIN run_requests r ON r.id = selection."runRequestId" AND r."projectId" = s."projectId"
        AND r.environment = 'production' AND r."requestedAt" >= s."savedAt"
        AND (r.context ? 'adminOperationId') IS NOT TRUE AND r.context#>'{scheduled,version}' = '1'::jsonb
        AND r."executionSpec"->'outcomes' @> jsonb_build_array(jsonb_build_object('id', s.id,
          'bindings', jsonb_build_array(jsonb_build_object('key', s."bindingKey", 'version', s."bindingVersion",
            'required', true, 'mechanism', 'HTTP_AVAILABILITY'))))
      JOIN LATERAL (
        SELECT min(key."createdAt") AS "admittedAt"
        FROM run_request_keys key WHERE key."runRequestId" = r.id AND key."projectId" = s."projectId"
          AND key.source = 'WATCH' AND key."requestedByUserId" = s."userId"
          AND key."createdAt" BETWEEN s."savedAt" AND ${asOf}
      ) k ON k."admittedAt" IS NOT NULL
      LEFT JOIN audits observed ON observed.id = r."auditId" AND observed."projectId" = s."projectId" AND observed."userId" = s."userId"
    ), first_duty AS (
      SELECT DISTINCT ON (id) id, "auditId", "auditStatus", "auditCompletedAt",
        bool_or("requestStatus" IN ('COMPLETED', 'FAILED') AND "requestCompletedAt" <= ${asOf})
          OVER (PARTITION BY id) AS settled
      FROM scheduled
      ORDER BY id, "admittedAt", "requestId"
    ), first_result AS (
      SELECT DISTINCT ON (d.id) d.id, observation.state,
        extract(epoch FROM (d."requestCompletedAt" - d."savedAt"))::double precision AS seconds
      FROM scheduled d
      JOIN outcome_assessments observation ON observation."outcomeId" = d.id AND observation."auditId" = d."auditId"
        AND observation."runRequestId" = d."requestId"
      WHERE d."auditStatus" = 'COMPLETED' AND d."requestStatus" = 'COMPLETED'
        AND d."requestCompletedAt" BETWEEN greatest(d."auditCompletedAt", d."admittedAt") AND ${asOf}
        AND d."auditCompletedAt" IS NOT NULL
        AND observation."assessedAt" BETWEEN d."startedAt" AND d."requestCompletedAt"
        AND observation.state IN ('CLEAR', 'FLAG') AND observation.evidence->>'supersededByAssessmentId' IS NULL
        AND observation.coverage->>'environment' = 'production'
        AND observation.coverage->'requiredBindings' = jsonb_build_array(d."bindingKey")
        AND observation.coverage->'observedBindings' @> jsonb_build_array(d."bindingKey")
        AND observation.coverage->'bindings' @> jsonb_build_array(jsonb_build_object(
          'key', d."bindingKey", 'version', d."bindingVersion", 'mechanism', 'HTTP_AVAILABILITY',
          'evaluator', ${DEFAULT_AVAILABILITY_EVALUATOR}::text,
          'result', CASE WHEN observation.state = 'CLEAR' THEN 'SUCCEEDED' ELSE 'FAILED' END))
      ORDER BY d.id, d."requestCompletedAt", d."requestId"
    ), executions AS (
      SELECT DISTINCT "auditId" FROM first_duty
      WHERE "auditStatus" IN ('COMPLETED', 'FAILED') AND "auditCompletedAt" <= ${asOf}
    ), costs AS (
      SELECT ${configuredCheckEstimateSql} AS estimate,
        CASE WHEN cost."browserCapacityComplete" THEN cost."browserCapacityMs" END AS "browserMs"
      FROM executions e LEFT JOIN audit_run_costs cost ON cost."auditId" = e."auditId"
    )
    SELECT count(*) FILTER (WHERE d.id IS NULL)::int AS "awaitingSchedule",
      count(*) FILTER (WHERE d.id IS NOT NULL AND d.settled IS NOT TRUE AND result.id IS NULL)::int AS "awaitingResult",
      count(*) FILTER (WHERE d.settled AND result.id IS NULL)::int AS "settledWithoutProof",
      count(*) FILTER (WHERE result.state = 'CLEAR')::int AS "firstClear",
      count(*) FILTER (WHERE result.state = 'FLAG')::int AS "firstFlag",
      percentile_disc(0.5) WITHIN GROUP (ORDER BY result.seconds) AS "medianSecondsToResult",
      (SELECT count(*)::int FROM costs) AS "terminalExecutions",
      (SELECT count("browserMs")::int FROM costs) AS "measuredExecutions",
      (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY "browserMs") FROM costs) AS "medianBrowserMs",
      (SELECT count(estimate)::int FROM costs) AS "pricedExecutions",
      (SELECT sum(estimate) FROM costs) AS "configuredCostUsd"
    FROM saved s LEFT JOIN first_duty d ON d.id = s.id LEFT JOIN first_result result ON result.id = s.id
  `
  return result
}
