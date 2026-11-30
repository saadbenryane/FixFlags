import type { Prisma } from '@prisma/client'

export const PUBLIC_PREVIEW_AVAILABLE = 'public_preview_available'
export const PUBLIC_PREVIEW_RETRY_STARTED = 'public_preview_retry_started'
export const PUBLIC_PREVIEW_TELEMETRY_VERSION = 1
export const publicPreviewEventKey = (auditId: string) => `${PUBLIC_PREVIEW_AVAILABLE}:${auditId}`

/** Preserve the first publication when two eligible tasks finish together. */
export async function recordPublicPreviewAvailable(db: Pick<Prisma.TransactionClient, 'siteLifecycleEvent'>, auditId: string) {
  await db.siteLifecycleEvent.createMany({ data: { name: PUBLIC_PREVIEW_AVAILABLE, version: PUBLIC_PREVIEW_TELEMETRY_VERSION,
    idempotencyKey: publicPreviewEventKey(auditId) }, skipDuplicates: true })
}
