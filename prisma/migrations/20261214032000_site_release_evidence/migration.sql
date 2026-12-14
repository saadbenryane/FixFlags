-- CreateTable
CREATE TABLE "release_bindings" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "repository" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "lastPushAt" TIMESTAMP(3),
    "lastPushSha" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "release_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_checks" (
    "id" TEXT NOT NULL,
    "bindingId" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "reportedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "runId" TEXT,

    CONSTRAINT "release_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "release_bindings_projectId_key" ON "release_bindings"("projectId");

-- CreateIndex
CREATE INDEX "release_bindings_installationId_repositoryId_idx" ON "release_bindings"("installationId", "repositoryId");

-- CreateIndex
CREATE INDEX "release_checks_status_nextAttemptAt_idx" ON "release_checks"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "release_checks_bindingId_reportedAt_idx" ON "release_checks"("bindingId", "reportedAt");

-- CreateIndex
CREATE UNIQUE INDEX "release_checks_bindingId_deploymentId_key" ON "release_checks"("bindingId", "deploymentId");

-- AddForeignKey
ALTER TABLE "release_bindings" ADD CONSTRAINT "release_bindings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_bindings" ADD CONSTRAINT "release_bindings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_checks" ADD CONSTRAINT "release_checks_bindingId_fkey" FOREIGN KEY ("bindingId") REFERENCES "release_bindings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
