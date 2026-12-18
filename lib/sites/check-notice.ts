import { AUDIT_ERRORS } from '@/lib/marketing/copy-barrel'
import { getUserFacingAuditError } from '@/lib/audit/user-facing-errors'
import { hasEnrichmentFailure } from './analysis-completion'

/** Explain gaps in a saved report without treating the entire run as failed. */
export function siteReviewNote(audit: { status?: string | null; failureCode?: string | null }): string | undefined {
  if (audit.status !== 'COMPLETED' || !hasEnrichmentFailure(audit)) return
  return audit.failureCode === 'AI_PROVIDER_NOT_CONFIGURED'
    ? AUDIT_ERRORS.aiReviewUnavailable
    : getUserFacingAuditError(audit.failureCode)
}

export type SiteCheckNotice = {
  title: string
  body: string
  retry: boolean
}

/** Customer notice for a Site check that stopped. In-progress work is not a failure. */
export function siteCheckNotice(input: {
  status: string | null | undefined
  failureCode?: string | null
}): SiteCheckNotice | null {
  if (input.status !== 'FAILED') return null
  return {
    title: AUDIT_ERRORS.checkFailedTitle,
    body: getUserFacingAuditError(input.failureCode),
    retry: true,
  }
}
