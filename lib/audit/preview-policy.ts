import { Prisma } from '@prisma/client'
import { PUBLIC_PREVIEW_RETRY } from './public-preview-scope'

const privateAndUnlinked = Prisma.sql`a."userId" IS NULL AND a."projectId" IS NULL AND a."planAtAdmission" IS NULL
    AND a."auditMode" = 'SINGLE' AND NOT a."includeAi" AND NOT a."isPublic" AND a."scanAccessEncrypted" IS NULL
    AND NOT EXISTS (SELECT 1 FROM share_links s WHERE s."auditId" = a.id)
    AND NOT EXISTS (SELECT 1 FROM provisional_sites p WHERE p."primaryAuditId" = a.id AND p."claimedProjectId" IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM audit_pipeline_events e WHERE e."auditId" = a.id AND starts_with(e.event, 'protected_'))
    AND NOT EXISTS (SELECT 1 FROM improvement_occurrences i WHERE i."auditId" = a.id)
    AND NOT EXISTS (SELECT 1 FROM flags f JOIN flag_feedback b ON b."flagId" = f.id WHERE f."auditId" = a.id)`

const QUIET_MS = 60_000
export const ARCHIVE_BATCH_SIZE = 6

export function canArchive(now: Date) {
  return Prisma.sql`a."anonymousClaimExpiresAt" > ${now}
    AND ${privateAndUnlinked}
    AND a.status IN ('COMPLETED', 'FAILED') AND a."updatedAt" <= ${new Date(now.getTime() - QUIET_MS)}
    AND a."executionSpec"->>'scope' = 'SITE'
    AND (a."parentId" IS NULL OR a."executionSpec"->>'publicPreviewRetry' = ${PUBLIC_PREVIEW_RETRY})
    AND (a."executionLeaseUntil" IS NULL OR a."executionLeaseUntil" <= ${now})
    AND NOT EXISTS (SELECT 1 FROM audit_execution_tasks t WHERE t."auditId" = a.id AND
      (t."workState" = 'RUNNING' OR t."workLeaseUntil" > ${now} OR
       (a.status = 'COMPLETED' AND t."workState" IN ('WAITING','READY','RETRY_WAIT'))))`
}

// Allow in-flight claims and clock skew after the last signed cookie expires.
export const CLAIM_GRACE_MS = 60 * 60_000
/** Only newly admitted, finished private previews can expire. A retry and
 * its original are reachable through either claim and must retire together. */
function eligible(cutoff: Date) {
  return Prisma.sql`
    a."anonymousClaimExpiresAt" <= ${cutoff}
    AND ${privateAndUnlinked}
    AND a.status IN ('COMPLETED', 'FAILED') AND a.id ~ '^[a-zA-Z0-9_-]+$'
    AND (a."executionLeaseUntil" IS NULL OR a."executionLeaseUntil" <= ${cutoff})
    AND NOT EXISTS (SELECT 1 FROM audit_execution_tasks t WHERE t."auditId" = a.id
      AND (t."workState" = 'RUNNING' OR t."workLeaseUntil" > ${cutoff} OR
        (a.status = 'COMPLETED' AND t."workState" IN ('WAITING','READY','RETRY_WAIT'))))`
}

export function expiryPolicy(now: Date) {
  const cutoff = new Date(now.getTime() - CLAIM_GRACE_MS)
  const allowed = eligible(cutoff)
  const retryAllowed = Prisma.sql`${allowed}
    AND a."executionSpec"->>'publicPreviewRetry' = ${PUBLIC_PREVIEW_RETRY}
    AND NOT EXISTS (SELECT 1 FROM audits c WHERE c."parentId" = a.id)`
  const rootAllowed = Prisma.sql`root."parentId" IS NULL AND root."anonymousClaimExpiresAt" <= ${cutoff}
        AND EXISTS (SELECT 1 FROM audits a WHERE a.id = root.id AND ${allowed})
        AND NOT EXISTS (SELECT 1 FROM audits a WHERE a."parentId" = root.id AND (${retryAllowed}) IS NOT TRUE)`
  return { cutoff, retryAllowed, rootAllowed }
}
