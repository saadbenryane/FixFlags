\set ON_ERROR_STOP on
\if :{?since}
\else
  SELECT to_char(now() AT TIME ZONE 'UTC' - interval '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS since \gset
\endif

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '6s';
SET LOCAL TIME ZONE 'UTC';

-- This report emits counts and timing only. The lower bound refers to due uptime slots and admitted Watch requests.
SELECT :'since'::timestamptz AS window_start, now() AS sampled_at;

SELECT date_trunc('minute', "scheduledAt") AS scheduled_slot,
       count(DISTINCT "monitorId") AS monitors,
       count(*) AS probes,
       count(*) FILTER (WHERE attempt = 1 AND result = 'ONLINE') AS online_first,
       count(*) FILTER (WHERE result = 'FAILED' AND confirmed) AS confirmed_failures,
       count(*) FILTER (WHERE result = 'UNKNOWN') AS unknown,
       round(max(extract(epoch FROM "observedAt" - "scheduledAt"))) AS latest_seconds
FROM uptime_probes
WHERE "observedAt" >= :'since'::timestamptz AND "scheduledAt" >= :'since'::timestamptz
GROUP BY 1
ORDER BY 1;

WITH scheduled_requests AS (
  SELECT "executionSpec"->>'scope' AS scope, status, "auditId",
         extract(epoch FROM "requestedAt") AS admitted_epoch,
         CASE WHEN jsonb_path_exists(context->'scheduled', '$.scheduledAt ? (@.type() == "number" && @ >= 0 && @ <= 9007199254740991 && @ == @.floor())')
           THEN (context#>>'{scheduled,scheduledAt}')::numeric / 1000 END AS scheduled_epoch
  FROM run_requests
  WHERE source = 'WATCH' AND environment = 'production'
    AND "requestedAt" >= :'since'::timestamptz AND (context ? 'adminOperationId') IS NOT TRUE
)
SELECT coalesce(scope, 'unclassified') AS scope, status, count(*) AS requests,
       count("auditId") AS with_execution,
       count(*) FILTER (WHERE scheduled_epoch <= admitted_epoch) AS with_measured_delay,
       round(max(admitted_epoch - scheduled_epoch) FILTER (WHERE scheduled_epoch <= admitted_epoch)) AS latest_admission_seconds
FROM scheduled_requests
GROUP BY 1, 2
ORDER BY 1, 2;

-- A scheduled duty can join work a Site owner started earlier. Its original
-- request time describes the manual run, and its Watch key describes the join.
-- Leave the execution's cost with the original request.
WITH shared_duties AS (
  SELECT r."executionSpec"->>'scope' AS scope, r.status, r."auditId",
         extract(epoch FROM watch_key.joined_at) AS joined_epoch,
         CASE WHEN jsonb_path_exists(r.context->'scheduled', '$.scheduledAt ? (@.type() == "number" && @ >= 0 && @ <= 9007199254740991 && @ == @.floor())')
           THEN (r.context#>>'{scheduled,scheduledAt}')::numeric / 1000 END AS scheduled_epoch
  FROM run_requests r
  JOIN projects p ON p.id = r."projectId"
  JOIN LATERAL (
    SELECT min(k."createdAt") AS joined_at FROM run_request_keys k
    WHERE k."runRequestId" = r.id AND k."projectId" = r."projectId"
      AND k.source = 'WATCH' AND k."requestedByUserId" = p."userId"
  ) watch_key ON watch_key.joined_at >= :'since'::timestamptz
  WHERE r.source <> 'WATCH' AND r.environment = 'production'
    AND (r.context ? 'adminOperationId') IS NOT TRUE AND r.context#>'{scheduled,version}' = '1'::jsonb
)
SELECT coalesce(scope, 'unclassified') AS scope, status, count(*) AS shared_duties,
       count("auditId") AS with_execution,
       count(*) FILTER (WHERE scheduled_epoch <= joined_epoch) AS with_measured_delay,
       round(max(joined_epoch - scheduled_epoch) FILTER (WHERE scheduled_epoch <= joined_epoch)) AS latest_join_seconds
FROM shared_duties
GROUP BY 1, 2
ORDER BY 1, 2;

-- A settled request can have partial evidence. Count the physical execution
-- once even when several Watch requests refer to it, and keep unpriced work visible.
WITH watch_executions AS MATERIALIZED (
  SELECT DISTINCT a.id, coalesce(a."executionSpec"->>'scope', 'unclassified') AS scope,
         a.status, a."reportCompleteness"
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
    AND a.status IN ('COMPLETED', 'FAILED')
), measured AS (
  SELECT e.scope, e.status, e."reportCompleteness",
         CASE WHEN c."browserCapacityComplete" THEN c."browserCapacityMs" END AS occupied_ms,
         CASE WHEN c."pricingBasis" = 'CONFIGURED_ESTIMATE' AND c."browserCapacityComplete" AND c."browserCapacityMs" IS NOT NULL
              THEN c."estimatedCostUsd" END AS estimate_usd
  FROM watch_executions e LEFT JOIN audit_run_costs c ON c."auditId" = e.id
)
SELECT scope, status, "reportCompleteness" AS coverage,
       count(*) AS executions, count(occupied_ms) AS measured_browser_executions,
       sum(occupied_ms) AS occupied_browser_ms, count(estimate_usd) AS priced_executions,
       sum(estimate_usd) AS configured_estimate_usd
FROM measured
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;

-- Compare the coverage reasons written by finalization. Several reasons can
-- belong to one execution. Do not attribute these counts to a provider.
WITH partial_executions AS (
  SELECT DISTINCT a.id, a."failedModules" AS reasons
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
    AND a.status = 'COMPLETED' AND a."executionSpec"->>'scope' = 'SITE' AND a."reportCompleteness" = 'PARTIAL'
)
SELECT coalesce(recorded.module, 'unrecorded') AS coverage_reason, count(*) AS executions
FROM partial_executions a
LEFT JOIN LATERAL (
  SELECT DISTINCT value AS module
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(a.reasons) = 'array' THEN a.reasons ELSE '[]'::jsonb END)
  WHERE value ~ '^[a-zA-Z0-9_-]{1,56}$'
) recorded ON true
GROUP BY 1
ORDER BY 2 DESC, 1;

-- Null means the execution carries no proof of that discovery condition.
WITH watch_executions AS (
  SELECT DISTINCT a.id, a."reviewCoverage"->'discovery' AS discovery
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
    AND a.status = 'COMPLETED' AND a."executionSpec"->>'scope' = 'SITE'
)
SELECT discovery->>'limitReached' AS discovery_limit_reached,
       discovery->>'sourceIncomplete' AS discovery_source_incomplete,
       discovery->>'unfinished' AS discovery_unfinished,
       count(*) AS executions
FROM watch_executions
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;

-- A blocked task may have a definitive scope limitation. Exhausted work lost
-- its opportunity to finish. Preserve both recorded dispositions.
SELECT t."workState", t."workKind", t."workErrorCode", count(DISTINCT t.id) AS tasks
FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
JOIN audit_execution_tasks t ON t."auditId" = a.id
WHERE r.source = 'WATCH' AND r.environment = 'production'
  AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
  AND t."workState" IN ('BLOCKED', 'EXHAUSTED')
GROUP BY 1, 2, 3
ORDER BY 1 DESC, 4 DESC, 2, 3
LIMIT 24;

-- The terminal error alone cannot distinguish a queued delivery, an
-- unstarted task, and a retry after an observed failure.
WITH watch_audits AS (
  SELECT DISTINCT a.id
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
)
SELECT e.detail->>'kind' AS work_kind, e.detail->>'priorState' AS prior_state,
       e.detail->>'dispatchState' AS delivery_state, e.detail->>'priorErrorCode' AS prior_error,
       count(*) FILTER (WHERE e.attempt = 0) AS tasks_without_a_worker_claim, count(*) AS tasks
FROM watch_audits a
JOIN audit_pipeline_events e ON e."auditId" = a.id AND e.event = 'task_recovery_expired'
WHERE e.detail->'version' = '1'::jsonb
GROUP BY 1, 2, 3, 4
ORDER BY 6 DESC, 1, 2, 3, 4;

-- Preserve the original failed stage and cause without exporting task payloads.
WITH watch_audits AS (
  SELECT DISTINCT a.id
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
)
SELECT t."workKind" AS work_kind, e.detail->>'phase' AS failure_stage,
       e.detail->>'cause' AS diagnostic_cause, e.detail->'issues' AS schema_issues,
       e.detail->>'prismaCode' AS database_client_code, e.detail->>'sqlState' AS sql_state,
       count(*) AS attempts, count(DISTINCT a.id) AS executions
FROM watch_audits a
JOIN audit_pipeline_events e ON e."auditId" = a.id AND e.event = 'task_interruption_exhausted'
JOIN audit_execution_tasks t ON t.id = e."executionId" AND t."auditId" = a.id
WHERE e.detail->'version' = '1'::jsonb
GROUP BY 1, 2, 3, 4, 5, 6
ORDER BY 7 DESC, 1, 2, 3, 4, 5, 6;

-- Attribute provider failure from the original attempt receipt. Historical
-- events without a recorded boundary remain unknown.
WITH watch_audits AS (
  SELECT DISTINCT a.id
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
)
SELECT e.detail->>'device' AS device, e.detail#>>'{failure,code}' AS failure,
       e.detail#>>'{diagnostic,kind}' AS observed_boundary,
       e.detail#>>'{diagnostic,status}' AS provider_http_status, count(*) AS attempts
FROM watch_audits a
JOIN audit_pipeline_events e ON e."auditId" = a.id AND e.event = 'provider_attempt_observed'
JOIN audit_execution_tasks t ON t.id = e."executionId" AND t."auditId" = a.id AND t."workKind" = 'pagespeed'
GROUP BY 1, 2, 3, 4
ORDER BY 5 DESC, 1, 2, 3, 4;

-- Count settled visitor-data requests separately from PageSpeed. Unsettled
-- work cannot attest its actual provider usage.
WITH watch_audits AS (
  SELECT DISTINCT a.id
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
)
SELECT t."workResult"#>>'{data,status}' AS visitor_data_state,
       t."workResult"#>>'{data,measurement,scope}' AS measurement_scope,
       count(*) AS recorded_tasks, sum((t."workResult"#>>'{data,requests}')::numeric) AS settled_requests
FROM watch_audits a JOIN audit_execution_tasks t ON t."auditId" = a.id
WHERE t."workKind" = 'crux' AND t."workState" = 'COMPLETED'
  AND t."workResult"->>'kind' = 'crux' AND t."workResult"->'version' = '1'::jsonb
  AND t."workResult"#>'{data,requests}' IN ('0'::jsonb, '1'::jsonb, '2'::jsonb)
GROUP BY 1, 2 ORDER BY 1, 2;

-- Count each admitted AI request once by joining its durable settlement. A
-- failed request and a reply with unavailable usage both leave spend unknown.
WITH watch_audits AS (
  SELECT DISTINCT a.id, coalesce(a."executionSpec"->>'scope', 'unclassified') AS scope
  FROM run_requests r JOIN audits a ON a.id = r."auditId" AND a."projectId" = r."projectId"
  WHERE r.source = 'WATCH' AND r.environment = 'production'
    AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
), provider_attempts AS (
  SELECT a.scope, replace(admitted.event, '_provider_attempt', '') AS phase,
         admitted.detail->>'model' AS requested_model, response."durationMs" AS provider_duration_ms,
         CASE
           WHEN response.id IS NULL THEN 'settlement_missing'
           WHEN response.status = 'failed' THEN 'request_failed'
           WHEN response.status = 'partial' THEN 'usage_unavailable'
           WHEN jsonb_typeof(response.detail->'usage') = 'object' THEN 'usage_measured'
           ELSE 'historical_unknown'
         END AS outcome,
         CASE WHEN jsonb_typeof(admitted.detail#>'{request,bodyBytes}') = 'number'
              THEN (admitted.detail#>>'{request,bodyBytes}')::numeric END AS request_bytes,
         CASE WHEN jsonb_typeof(response.detail->'estimatedCostUsd') = 'number'
              THEN (response.detail->>'estimatedCostUsd')::numeric END AS estimated_cost
  FROM watch_audits a
  JOIN audit_pipeline_events admitted ON admitted."auditId" = a.id
    AND admitted.event IN ('triage_provider_attempt', 'prescription_provider_attempt',
                           'journey_planner_provider_attempt', 'journey_evaluator_provider_attempt')
  LEFT JOIN audit_pipeline_events response ON response.id = 'provider-response:' || (admitted.detail->>'responseId')
    AND response."auditId" = a.id AND response.event = replace(admitted.event, '_provider_attempt', '_provider_response')
)
SELECT scope, phase, requested_model, outcome, count(*) AS attempts,
       count(provider_duration_ms) AS duration_samples,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY provider_duration_ms) AS provider_p95_ms,
       sum(request_bytes) AS admitted_request_bytes, count(estimated_cost) AS priced_attempts,
       sum(estimated_cost) AS measured_estimate_usd
FROM provider_attempts
GROUP BY 1, 2, 3, 4
ORDER BY 1, 2, 3, 4;

COMMIT;
