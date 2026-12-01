import type { Audit, Prisma } from '@prisma/client'
import { hasPublicPageFailure, type SitePreviewObservation } from '@/lib/sites/results-gate-contract'

export const PUBLIC_PREVIEW_RETRY = 'v1'
export const publicPreviewRetrySpecWhere = { path: ['publicPreviewRetry'], equals: PUBLIC_PREVIEW_RETRY } satisfies Prisma.JsonFilter

export const publicPreviewCapture = { scanAccessEncrypted: null, auditMode: 'SINGLE', isPublic: false } as const
export const privatePublicPreview = { ...publicPreviewCapture, userId: null, projectId: null } as const
export const publicPreviewRoot = { ...privatePublicPreview, parentId: null } as const

export function canRetryPreview(audit: Pick<Audit, keyof typeof publicPreviewRoot | 'status'>, observations: readonly SitePreviewObservation[]): boolean {
  return Object.entries(publicPreviewRoot).every(([key, value]) => audit[key as keyof typeof publicPreviewRoot] === value) &&
    (audit.status === 'FAILED' || audit.status === 'COMPLETED' && hasPublicPageFailure(observations))
}
