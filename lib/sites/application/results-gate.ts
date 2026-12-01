import { prisma } from '@/lib/db'
import type { SiteRecord } from '@/lib/sites/types'
import { readPublicPreviewObservations } from '@/lib/audit/checks/public-site-preview'
import { PUBLIC_PREVIEW_REQUIRED_CHECKS, type SiteResultsGateStage, type SiteResultsGateState, type SiteResultsGateView } from '../results-gate-contract'
import { canRetryPreview } from '@/lib/audit/public-preview-scope'

const STAGE_BY_STATUS: Record<string, SiteResultsGateStage> = {
  QUEUED: 0, CAPTURING: 0, CHECKING: 1, JUDGING: 2, FINALIZING: 3, COMPLETED: 3, FAILED: 0,
}

export function siteResultsGateState(status: string | null | undefined): SiteResultsGateState {
  if (!status || !Object.hasOwn(STAGE_BY_STATUS, status)) return 'unavailable'
  if (status === 'COMPLETED') return 'ready'
  if (status === 'FAILED') return 'failed'
  return 'running'
}

/** The provisional Site read exposes a few recorded outcomes from the entered public page. */
export async function loadSiteResultsGate(site: SiteRecord, authenticated: boolean): Promise<SiteResultsGateView> {
  const audit = site.primaryAuditId
    ? await prisma.audit.findUnique({ where: { id: site.primaryAuditId }, select: { url: true, status: true, createdAt: true, startedAt: true, reportCompleteness: true,
      userId: true, projectId: true, scanAccessEncrypted: true, auditMode: true, isPublic: true, parentId: true,
      pipelineEvents: { where: { event: 'projection_changed' }, orderBy: { sequence: 'desc' }, take: 1, select: { occurredAt: true } } } })
    : null
  const status = audit?.status ?? null
  const state = siteResultsGateState(status)
  const observations = site.kind === 'provisional' && site.primaryAuditId && audit && status !== 'QUEUED' && state !== 'unavailable'
    ? await readPublicPreviewObservations(prisma, { auditId: site.primaryAuditId, pageUrl: audit.url })
    : []
  return {
    kind: 'results_gate',
    siteId: site.siteId,
    host: site.canonicalHost.replace(/^www\./, ''),
    state,
    stage: state !== 'unavailable' && status ? STAGE_BY_STATUS[status] : 0,
    startedAt: (audit?.startedAt ?? audit?.createdAt)?.toISOString() ?? null,
    lastActivityAt: (audit?.pipelineEvents?.[0]?.occurredAt ?? audit?.startedAt ?? audit?.createdAt)?.toISOString() ?? null,
    queued: status === 'QUEUED',
    observations,
    limitedCoverage: state === 'failed' || (state === 'ready' && (audit?.reportCompleteness !== 'FULL' || PUBLIC_PREVIEW_REQUIRED_CHECKS.some(check => !observations.some(observation => observation.check === check)))),
    continuation: authenticated ? 'claim' : 'sign_in',
    ...(site.kind === 'provisional' && site.primaryAuditId && audit && canRetryPreview(audit, observations) ? { retryAuditId: site.primaryAuditId } : {}),
  }
}
