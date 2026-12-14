-- Failed, unfinished and unowned checks cannot produce a new Watch alert.
-- Keep shared observations on their existing run-request and primary-key path.
CREATE INDEX CONCURRENTLY "audits_ready_watch_alerts_idx"
ON "audits" ("watchNotificationNextAttemptAt", "updatedAt", "id")
WHERE "recheckTrigger" = 'WATCH'
  AND "status" = 'COMPLETED'
  AND "completedAt" IS NOT NULL AND "improvementProjectedAt" IS NOT NULL
  AND "projectId" IS NOT NULL AND "userId" IS NOT NULL
  AND "watchNotificationStatus" IN ('PENDING', 'FAILED', 'SENDING');
