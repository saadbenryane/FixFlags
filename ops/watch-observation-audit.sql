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

SELECT t."workKind", t."workErrorCode", count(DISTINCT t.id) AS exhausted_tasks
FROM run_requests r JOIN audit_execution_tasks t ON t."auditId" = r."auditId"
WHERE r.source = 'WATCH' AND r.environment = 'production'
  AND r."requestedAt" >= :'since'::timestamptz AND (r.context ? 'adminOperationId') IS NOT TRUE
  AND t."workState" = 'EXHAUSTED'
GROUP BY 1, 2
ORDER BY 3 DESC, 1, 2
LIMIT 12;

COMMIT;
