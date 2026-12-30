-- Existing web revisions strictly validate the original page observations.
-- Keep them readable during a rolling deployment or application rollback.
ALTER TABLE "preview_archives" ADD COLUMN "linkFailure" JSONB;
