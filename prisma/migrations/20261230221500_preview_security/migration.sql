-- Keep the original observations readable by older web revisions during rollout.
ALTER TABLE "preview_archives" ADD COLUMN "securityObservations" JSONB;
