import { Prisma } from '@prisma/client'
import { storageCapBytes } from './run-data-retention'

export class PreviewCapacityError extends Error {
  constructor() { super('Anonymous preview storage reserve reached') }
}

// The volume also contains WAL and other PostgreSQL files. Leave at least
// 20% outside the database budget and account for unfinished checks before
// accepting more work. The provider volume monitor measures actual usage.
const CHECK_RESERVE_BYTES = 2 * 1024 * 1024

export async function assertPreviewCapacity(tx: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  const ceiling = Math.floor(storageCapBytes() * 0.8)
  const [pressure] = await tx.$queryRaw<{ paused: boolean }[]>(Prisma.sql`
    SELECT true AS paused
    WHERE COALESCE(pg_database_size(current_database()), ${ceiling}) +
      (1 + (SELECT count(*) FROM audits WHERE status NOT IN ('COMPLETED', 'FAILED'))) * ${CHECK_RESERVE_BYTES}
      >= ${ceiling}`)
  if (pressure?.paused) throw new PreviewCapacityError()
}
