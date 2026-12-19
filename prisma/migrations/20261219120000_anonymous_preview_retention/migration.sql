-- No backfill. A missing owner does not prove anonymous admission.
ALTER TABLE "audits" ADD COLUMN "anonymousClaimExpiresAt" TIMESTAMP(3);
CREATE INDEX "audits_anonymousClaimExpiresAt_idx" ON "audits" ("anonymousClaimExpiresAt");

CREATE TABLE "expired_preview_assets" (
  "auditId" TEXT NOT NULL PRIMARY KEY,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "expired_preview_assets_nextAttemptAt_idx" ON "expired_preview_assets" ("nextAttemptAt");
