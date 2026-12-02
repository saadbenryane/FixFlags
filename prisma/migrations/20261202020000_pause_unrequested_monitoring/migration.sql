-- Preserve paid commitments and recorded activation. Pause inherited schedules
-- with no activation evidence while keeping the monitor and its history.
BEGIN;

WITH paused AS (
  UPDATE projects p
  SET "watchPausedAt" = CURRENT_TIMESTAMP,
      "watchNextRunAt" = NULL,
      "watchLeaseUntil" = NULL,
      "watchBroadRetryAt" = NULL,
      "watchBroadFailureCount" = 0,
      "watchLastError" = 'Paused. This Site is not on a check schedule.'
  FROM users u
  WHERE u.id = p."userId" AND p."deletedAt" IS NULL
    -- Automatic setup previously selected only daily or weekly.
    AND p."watchInterval" IN ('DAILY', 'WEEKLY') AND p."watchPausedAt" IS NULL
    AND NOT (u.plan <> 'FREE' AND u."subscriptionStatus" IN ('ACTIVE', 'TRIALING'))
    AND NOT EXISTS (
      SELECT FROM site_lifecycle_events e
      WHERE e."projectId" = p.id AND e."userId" = p."userId" AND e.name = 'watch_enabled'
    )
    AND NOT EXISTS (
      SELECT FROM run_requests r
      WHERE r."projectId" = p.id AND r."requestedByUserId" = p."userId"
        AND r.source = 'WEB' AND r."idempotencyKey" LIKE 'monitoring-start:%'
    )
    AND NOT EXISTS (
      SELECT FROM admin_operations a
      WHERE a."targetId" = p.id AND a."ownerId" = p."userId"
        AND a.action = 'SITE_SET_MONITORING' AND a.status = 'SUCCEEDED'
        AND a.result->>'interval' IS NOT NULL
    )
  RETURNING p.id
)
UPDATE uptime_monitors m
SET enabled = false, state = 'paused', "leaseUntil" = NULL, "leaseToken" = NULL,
    "pendingFailureAt" = NULL, "pendingSlotAt" = NULL, "confirmationDueAt" = NULL
FROM paused p WHERE m."projectId" = p.id;

COMMIT;
