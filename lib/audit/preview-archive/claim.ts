import type { Prisma } from '@prisma/client'
import { productTransaction } from '@/lib/billing/product-transaction'
import { restoreEvidence } from './evidence'
import { downloadEvidence, PreviewUnavailable, type ArchiveRef } from './storage'

type Report = { id: string; url: string; userId: string | null; projectId: string | null; previewArchive: ArchiveRef | null }
type Transfer = { id: string; url: string; ref: ArchiveRef }
type Evidence = Awaited<ReturnType<typeof downloadEvidence>>
class NeedsEvidence extends Error {
  constructor(readonly missing: Transfer[]) { super('Private evidence required') }
}

/** A signed claim must select an eligible report before any object read.
 * Release the transaction during download. Re-run the same capacity, ownership
 * and family checks inside the transaction that publishes the restored report. */
export async function claimTransaction<T>(work: (tx: Prisma.TransactionClient,
  restore: (reports: Report[]) => Promise<void>) => Promise<T>): Promise<T> {
  const verified = new Map<string, Evidence>()
  for (let pass = 0; ; pass++) {
    try {
      return await productTransaction(tx => work(tx, async reports => {
        const transfers: Transfer[] = []
        for (const report of reports) {
          if (!report.previewArchive) continue
          if (report.userId || report.projectId) throw new PreviewUnavailable()
          transfers.push({ id: report.id, url: report.url, ref: report.previewArchive })
        }
        const missing = transfers.filter(item => !verified.has(item.ref.id))
        if (missing.length) throw new NeedsEvidence(missing)
        for (const { id, url, ref } of transfers) {
          const data = verified.get(ref.id)
          if (!data || data.auditId !== id || data.url !== url) throw new PreviewUnavailable()
          await restoreEvidence(tx, data)
          await tx.previewArchive.update({ where: { id: ref.id, auditId: id, digest: ref.digest },
            data: { auditId: null, observations: [], securityObservations: [], cleanupAt: new Date() } })
        }
      }))
    } catch (error) {
      if (!(error instanceof NeedsEvidence)) throw error
      if (pass >= 3) throw new PreviewUnavailable()
      for (const { id, url, ref } of error.missing) verified.set(ref.id, await downloadEvidence(ref, id, url))
    }
  }
}
