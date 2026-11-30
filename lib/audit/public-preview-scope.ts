import type { Audit, Prisma } from '@prisma/client'

export const PUBLIC_PREVIEW_RETRY = 'v1'
export const publicPreviewRetrySpecWhere = { path: ['publicPreviewRetry'], equals: PUBLIC_PREVIEW_RETRY } satisfies Prisma.JsonFilter

export const publicPreviewCapture = { scanAccessEncrypted: null, auditMode: 'SINGLE', isPublic: false } as const
export const privatePublicPreview = { ...publicPreviewCapture, userId: null, projectId: null } as const
export const failedPreviewRoot = { ...privatePublicPreview, parentId: null, status: 'FAILED' } as const

export function canRetryPreview(audit: Pick<Audit, keyof typeof failedPreviewRoot>): boolean {
  return Object.entries(failedPreviewRoot).every(([key, value]) => audit[key as keyof typeof failedPreviewRoot] === value)
}
