ALTER TABLE "projects" ADD COLUMN "watchBroadFailureCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "watchBroadRetryAt" TIMESTAMP(3);
