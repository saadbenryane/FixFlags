CREATE INDEX "uptime_incidents_monitorId_version_recoveredAt_idx"
  ON "uptime_incidents"("monitorId", "version", "recoveredAt");
