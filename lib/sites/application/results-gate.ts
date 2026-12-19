import { prisma } from '@/lib/db'
import type { SiteRecord } from '@/lib/sites/types'
import { readPublicPreviewObservations } from '@/lib/audit/checks/public-site-preview'
import { previewObservations, unconfirmedPublicPreviewChecks, type SiteResultsGateStage, type SiteResultsGateState, type SiteResultsGateView } from '../results-gate-contract'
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
    ? await prisma.audit.findUnique({ where: { id: site.primaryAuditId }, select: { url: true, status: true, createdAt: true, startedAt: true,
      userId: true, projectId: true, scanAccessEncrypted: true, auditMode: true, isPublic: true, parentId: true,
      previewArchiveAfter: true, previewArchive: { select: { observations: true, lastActivityAt: true } },
      pipelineEvents: { where: { event: 'projection_changed' }, orderBy: { sequence: 'desc' }, take: 1, select: { occurredAt: true } } } })
    : null
  // A session can expire in the browser that started the check. Once
  // claimed, its private audit cannot be previewed, retried or claimed again.
  if (audit?.userId || audit?.projectId) return {
    kind: 'results_gate', siteId: site.siteId, host: site.canonicalHost.replace(/^www\./, ''),
    state: 'saved', stage: 0, observations: [], limitedCoverage: false,
    continuation: authenticated ? 'claim' : 'sign_in',
  }
  const status = audit?.status ?? null
  const state = siteResultsGateState(status)
  let archive = audit?.previewArchive
  const observations = await (async () => {
    if (site.kind !== 'provisional' || !site.primaryAuditId || !audit || status === 'QUEUED' || state === 'unavailable') return []
    if (archive) return previewObservations.parse(archive.observations)
    const live = await readPublicPreviewObservations(prisma, { auditId: site.primaryAuditId, pageUrl: audit.url })
    // The atomic handoff can land between the initial read and receipt lookup.
    if (!live.length && audit.previewArchiveAfter && (state === 'ready' || state === 'failed')) {
      archive = await prisma.previewArchive.findUnique({ where: { auditId: site.primaryAuditId },
        select: { observations: true, lastActivityAt: true } })
      if (archive) return previewObservations.parse(archive.observations)
    }
    return live
  })()
  return {
    kind: 'results_gate',
    siteId: site.siteId,
    host: site.canonicalHost.replace(/^www\./, ''),
    state,
    stage: state !== 'unavailable' && status ? STAGE_BY_STATUS[status] : 0,
    startedAt: (status === 'QUEUED' ? audit?.createdAt : audit?.startedAt)?.toISOString() ?? null,
    lastActivityAt: (archive?.lastActivityAt ?? audit?.pipelineEvents?.[0]?.occurredAt ?? audit?.startedAt ?? audit?.createdAt)?.toISOString() ?? null,
    queued: status === 'QUEUED',
    observations,
    limitedCoverage: (state === 'ready' || state === 'failed') && unconfirmedPublicPreviewChecks(observations).length > 0,
    continuation: authenticated ? 'claim' : 'sign_in',
    ...(site.kind === 'provisional' && site.primaryAuditId && audit && canRetryPreview(audit, observations) ? { retryAuditId: site.primaryAuditId } : {}),
  }
}
