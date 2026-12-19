-- Only explicitly scheduled, newly admitted previews can be compacted.
ALTER TABLE "audits" ADD COLUMN "previewArchiveAfter" TIMESTAMP(3);
CREATE INDEX "audits_previewArchiveAfter_idx" ON "audits" ("previewArchiveAfter");

CREATE TABLE "preview_archives" (
    "id" TEXT PRIMARY KEY,
    "auditId" TEXT REFERENCES "audits"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "digest" TEXT NOT NULL,
    "byteLength" INTEGER NOT NULL,
    "observations" JSONB NOT NULL,
    "lastActivityAt" TIMESTAMP(3),
    "cleanupAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "preview_archives_auditId_key" ON "preview_archives" ("auditId");
CREATE INDEX "preview_archives_cleanupAt_idx" ON "preview_archives" ("cleanupAt");
