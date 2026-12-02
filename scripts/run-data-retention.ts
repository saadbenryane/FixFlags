/**
 * Runs the scheduled run data retention once against DATABASE_URL and prints
 * its summary. Used to rehearse on a restored copy and for operator runs.
 * Usage: DATABASE_URL=... npx tsx scripts/run-data-retention.ts
 */
import { prisma } from '@/lib/db'
import { runDataRetention } from '@/lib/audit/run-data-retention'
import { storagePressure } from '@/lib/health/storage-pressure'

async function main() {
  const startedAt = Date.now()
  const result = await runDataRetention()
  console.log(JSON.stringify({ ...result, databasePressure: storagePressure(result.databaseToVolumeCapRatio), elapsedMs: Date.now() - startedAt }))
}

main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
