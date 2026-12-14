ALTER TABLE "release_bindings"
  ADD COLUMN "acceptAfter" TIMESTAMP(3),
  ADD COLUMN "nextSyncAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "syncFailedAt" TIMESTAMP(3);
CREATE INDEX "release_bindings_nextSyncAt_idx" ON "release_bindings" ("nextSyncAt");
CREATE INDEX "release_checks_receivedAt_idx" ON "release_checks" ("receivedAt");
CREATE INDEX "run_requests_release_alert_idx" ON "run_requests" ("projectId", "auditId")
  WHERE "source" = 'DEPLOYMENT' AND "environment" = 'production' AND "context"->'releaseNotification' = '1'::jsonb;
