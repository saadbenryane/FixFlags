\set ON_ERROR_STOP on
\if :{?deep}
\else
  \set deep false
\endif
\if :{?sample}
\else
  \set sample false
\endif

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '30s';
SET LOCAL TIME ZONE 'UTC';

SELECT now() AS sampled_at, current_setting('server_version') AS postgres_version,
       current_setting('default_toast_compression') AS default_toast_compression,
       pg_database_size(current_database()) AS database_bytes;

SELECT schemaname, relname,
       pg_total_relation_size(relid) AS total_bytes,
       pg_table_size(relid) AS table_and_toast_bytes,
       pg_indexes_size(relid) AS index_bytes,
       n_live_tup AS estimated_live_rows, n_dead_tup AS estimated_dead_rows,
       last_autovacuum, last_autoanalyze
FROM pg_stat_user_tables
ORDER BY total_bytes DESC
LIMIT 30;

SELECT count(*) AS slot_count,
       count(*) FILTER (WHERE NOT active) AS inactive_slot_count,
       max(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS max_retained_wal_bytes
FROM pg_replication_slots
WHERE NOT pg_is_in_recovery();

-- Use indexed per-audit reads for live triage. These are bounded cohorts, with
-- neither payload output nor extrapolation to the whole database.
\if :sample
SET LOCAL statement_timeout = '8s';
\if :{?retention_sweep_at}
\else
  SELECT now() AS retention_sweep_at \gset
\endif
WITH settled AS NOT MATERIALIZED (
  SELECT id, "createdAt", COALESCE("finalizedAt", "completedAt", "updatedAt") AS settled_at
  FROM audits WHERE status IN ('COMPLETED', 'FAILED')
), cutoff AS (
  SELECT least(:'retention_sweep_at'::timestamptz, now()) - interval '7 days' AS swept_before,
         now() - interval '7 days' AS eligible_before
), sample_scope AS (
  SELECT 'recent' AS cohort, recent.id AS audit_id FROM (
    SELECT id FROM settled CROSS JOIN cutoff WHERE "createdAt" >= eligible_before
    ORDER BY "createdAt" DESC, id DESC LIMIT 5
  ) recent
  UNION ALL
  SELECT 'settled_7_days', older.id FROM (
    SELECT id FROM settled CROSS JOIN cutoff WHERE "createdAt" < swept_before AND settled_at < swept_before
    ORDER BY "createdAt" DESC, id DESC LIMIT 5
  ) older
  UNION ALL
  SELECT 'eligible_after_sweep', newer.id FROM (
    SELECT id FROM settled CROSS JOIN cutoff
    WHERE "createdAt" < eligible_before AND settled_at < eligible_before
      AND ("createdAt" >= swept_before OR settled_at >= swept_before)
    ORDER BY "createdAt" DESC, id DESC LIMIT 5
  ) newer
)
SELECT coalesce(jsonb_agg(sample_scope), '[]') AS sample_audits FROM sample_scope \gset

SELECT cohort, count(*) AS selected_audits
FROM jsonb_to_recordset(:'sample_audits'::jsonb) AS s(cohort text, audit_id text)
GROUP BY cohort ORDER BY cohort;

SELECT s.cohort, COALESCE(t."workKind", 'legacy') AS task_kind, count(*) AS sampled_rows,
       count(DISTINCT s.audit_id) AS sampled_audits,
       coalesce(sum(pg_column_size(t."workInput")), 0) AS stored_input_bytes,
       coalesce(sum(pg_column_size(t."workResult")), 0) AS stored_result_bytes
FROM jsonb_to_recordset(:'sample_audits'::jsonb) AS s(cohort text, audit_id text)
CROSS JOIN LATERAL (
  SELECT "workKind", "workInput", "workResult"
  FROM audit_execution_tasks WHERE "auditId" = s.audit_id
  ORDER BY "targetKey", "scopeKey"
  LIMIT 2500
) t
GROUP BY 1, 2 ORDER BY 1, 6 DESC, 2;

SELECT s.cohort, t.source, split_part(t."targetKey", ':', 1) AS receipt_family, count(*) AS sampled_rows,
       count(DISTINCT s.audit_id) AS sampled_audits,
       coalesce(sum(pg_column_size(t.detail)), 0) AS stored_detail_bytes,
       coalesce(sum(pg_column_size(t."evidenceReference")), 0) AS stored_reference_bytes
FROM jsonb_to_recordset(:'sample_audits'::jsonb) AS s(cohort text, audit_id text)
CROSS JOIN LATERAL (
  SELECT source, "targetKey", detail, "evidenceReference"
  FROM audit_verifier_executions WHERE "auditId" = s.audit_id
  ORDER BY "targetKey", "scopeKey"
  LIMIT 2500
) t
GROUP BY 1, 2, 3 ORDER BY 1, 6 DESC, 2, 3;

SELECT s.cohort, t."workKind" AS task_kind, count(*) AS sampled_rows,
       count(*) FILTER (WHERE t.markup IS NOT NULL) AS with_markup,
       count(*) FILTER (WHERE t.compacted) AS marked_compacted,
       coalesce(sum(octet_length(t.markup)), 0) AS markup_bytes_before_database_compression
FROM jsonb_to_recordset(:'sample_audits'::jsonb) AS s(cohort text, audit_id text)
CROSS JOIN LATERAL (
  SELECT "workKind",
    CASE "workKind" WHEN 'browser' THEN "workResult"#>>'{data,snapshot,desktopHtml}'
      ELSE "workResult"#>>'{data,document,body}' END AS markup,
    "workResult"#>'{data,snapshot,desktopHtmlCompacted}' = 'true'::jsonb AS compacted
  FROM audit_execution_tasks
  WHERE "auditId" = s.audit_id AND "workKind" IN ('browser', 'http') AND "workState" = 'COMPLETED'
  ORDER BY "targetKey", "scopeKey"
  LIMIT 80
) t
GROUP BY 1, 2 ORDER BY 1, 2;
SET LOCAL statement_timeout = '30s';
\endif

-- Run payload scans on a restored copy or a deliberately chosen low-traffic window.
-- Output contains only categories, row counts, and bytes.
\if :deep
-- Match the existing retention policies. Unsettled budget windows remain excluded.
SELECT 'uptime_probes' AS expiry_backlog, count(*) AS rows
FROM uptime_probes WHERE "observedAt" < now() - interval '30 days'
UNION ALL SELECT 'product_signals', count(*) FROM product_signals WHERE "expiresAt" <= now()
UNION ALL SELECT 'provider_spend_windows', count(*) FROM provider_spend_windows
WHERE "expiresAt" < now() AND "reservedMicros" = 0
UNION ALL SELECT 'site_account_messages', count(*) FROM site_account_messages WHERE "expiresAt" <= now();

SELECT event, status, count(*) AS rows, sum(pg_column_size(detail)) AS stored_detail_bytes
FROM audit_pipeline_events
GROUP BY event, status
ORDER BY stored_detail_bytes DESC NULLS LAST
LIMIT 30;

SELECT "workKind", count(*) AS rows, sum(pg_column_size("workInput")) AS stored_input_bytes,
       sum(pg_column_size("workResult")) AS stored_result_bytes
FROM audit_execution_tasks
GROUP BY "workKind"
ORDER BY stored_result_bytes DESC NULLS LAST
LIMIT 30;

SELECT source, split_part("targetKey", ':', 1) AS receipt_family,
       count(*) AS rows, sum(pg_column_size(detail)) AS stored_detail_bytes,
       sum(pg_column_size("evidenceReference")) AS stored_reference_bytes
FROM audit_verifier_executions
GROUP BY 1, 2
ORDER BY stored_detail_bytes DESC NULLS LAST
LIMIT 30;

-- An exact match is a candidate, not a deletion instruction. Earlier or
-- partial generations can contain observations absent from the current task.
SELECT count(*) AS duplicate_terminal_payloads,
       coalesce(sum(pg_column_size(event.detail) - pg_column_size(event.detail - 'observations')), 0)
         AS estimated_duplicate_detail_bytes
FROM audit_pipeline_events event
JOIN audit_execution_tasks task ON task.id = event."executionId" AND task."auditId" = event."auditId"
WHERE event.event = 'task_observation_committed' AND event.status = 'completed'
  AND task."workState" = 'COMPLETED'
  AND event.detail->>'taskId' = task.id
  AND event.detail->>'kind' = task."workKind"
  AND event.detail->'generation' = to_jsonb(task."workGeneration")
  AND event.detail->'observations' = task."workResult"->'data';
\endif

ROLLBACK;
