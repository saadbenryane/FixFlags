import { linkFailureSchema } from '@/lib/audit/checks/link-failure'
import { loadSiteCapacity } from '@/lib/billing/product-capacity'
import { prisma } from '@/lib/db'
import type { SiteRecord } from '@/lib/sites/types'
import { readPublicPreviewObservations } from '@/lib/audit/checks/public-site-preview'
import { isPreviewSecurityCheck, previewObservations, unconfirmedPublicPreviewChecks, type SiteResultsGateStage, type SiteResultsGateState, type SiteResultsGateView } from '../results-gate-contract'
import { canRetryPreview, privatePublicPreview, publicPreviewRetrySpecWhere, publicPreviewRoot } from '@/lib/audit/public-preview-scope'

const STAGE_BY_STATUS: Record<string, SiteResultsGateStage> = {
  QUEUED: 0, CAPTURING: 0, CHECKING: 1, JUDGING: 2, FINALIZING: 3, COMPLETED: 3, FAILED: 0,
}

export function siteResultsGateState(status: string | null | undefined): SiteResultsGateState {
  if (!status || !Object.hasOwn(STAGE_BY_STATUS, status)) return 'unavailable'
  if (status === 'COMPLETED') return 'ready'
  if (status === 'FAILED') return 'failed'
  return 'running'
}

const archiveFields = { observations: true, securityObservations: true, linkFailure: true, lastActivityAt: true } as const
const previewFields = { url: true, startedAt: true, previewArchiveAfter: true, previewArchive: { select: archiveFields } } as const

type EvidenceSource = {
  url: string
  previewArchiveAfter: Date | null
  previewArchive: { observations: unknown, securityObservations: unknown, linkFailure: unknown, lastActivityAt: Date | null } | null
}

async function readEvidence(auditId: string, audit: EvidenceSource, settled: boolean) {
  let archive = audit.previewArchive
  if (!archive) {
    const observations = await readPublicPreviewObservations(prisma, { auditId, pageUrl: audit.url })
    if (observations.length || !settled || !audit.previewArchiveAfter) return { observations, lastActivityAt: null }
    // Compaction can commit between reading the check and reading its receipts.
    archive = await prisma.previewArchive.findUnique({ where: { auditId }, select: archiveFields })
  }
  const observations = archive ? previewObservations.parse(archive.observations) : []
  if (archive?.securityObservations != null) {
    observations.push(...previewObservations.parse(archive.securityObservations).filter(item => isPreviewSecurityCheck(item.check)))
  }
  if (archive?.linkFailure != null) observations.push({
    check: 'link-failure', result: 'attention', linkFailure: linkFailureSchema.parse(archive.linkFailure),
  })
  return { observations: previewObservations.parse(observations), lastActivityAt: archive?.lastActivityAt }
}

/** Compare only the admitted retry of this exact private URL. Never return either URL or the parent ID. */
async function previousPageFailure(auditId: string, parentId: string, url: string, startedAt: Date) {
  const parent = await prisma.audit.findFirst({
    where: { ...publicPreviewRoot, id: parentId, url, status: { in: ['COMPLETED', 'FAILED'] }, startedAt: { lt: startedAt },
      monitoringAudits: { some: { ...privatePublicPreview, id: auditId, url, executionSpec: publicPreviewRetrySpecWhere } } },
    select: previewFields,
  })
  if (!parent?.startedAt) return
  const { observations } = await readEvidence(parentId, parent, true)
  const page = observations.find(row => row.check === 'page-response')
  if (page?.pageResponse && page.pageResponse.kind !== 'success')
    return { startedAt: parent.startedAt.toISOString(), response: page.pageResponse }
}

type PreviewViewer = false | { userId: string | null; anonAuditIds: string[] }

async function previewContinuation(viewer: PreviewViewer, id?: string | null, parentId?: string | null): Promise<SiteResultsGateView['continuation']> {
  if (!viewer) return 'sign_in'
  if (!id) return viewer.userId ? 'claim' : 'sign_in'
  if (!viewer.anonAuditIds.includes(id) && !(parentId && viewer.anonAuditIds.includes(parentId))) return 'preview_only'
  if (!viewer.userId) return 'sign_in'
  const capacity = await loadSiteCapacity(viewer.userId)
  return capacity.atLimit ? 'at_capacity' : 'claim'
}

/** The provisional Site read exposes a few recorded outcomes from the entered public page. */
export async function loadSiteResultsGate(site: SiteRecord, viewer: PreviewViewer): Promise<SiteResultsGateView> {
  const audit = site.primaryAuditId
    ? await prisma.audit.findUnique({ where: { id: site.primaryAuditId }, select: { ...previewFields, status: true, createdAt: true,
      userId: true, projectId: true, scanAccessEncrypted: true, auditMode: true, isPublic: true, parentId: true,
      pipelineEvents: { where: { event: 'projection_changed' }, orderBy: { sequence: 'desc' }, take: 1, select: { occurredAt: true } } } })
    : null
  // A session can expire in the browser that started the check. Once
  // claimed, its private audit cannot be previewed, retried or claimed again.
  if (audit?.userId || audit?.projectId) return {
    kind: 'results_gate', siteId: site.siteId, host: site.canonicalHost.replace(/^www\./, ''),
    state: 'saved', stage: 0, observations: [], limitedCoverage: false,
    continuation: viewer && viewer.userId ? 'claim' : 'sign_in',
  }
  const status = audit?.status ?? null
  const state = siteResultsGateState(status)
  const settled = state === 'ready' || state === 'failed'
  const previewId = site.kind === 'provisional' && status !== 'QUEUED' && state !== 'unavailable' ? site.primaryAuditId : null
  // The session can still read a preview when its signed save proof is gone.
  // The account claim transaction independently checks capacity and proof again.
  const [evidence, continuation] = await Promise.all([
    previewId && audit ? readEvidence(previewId, audit, settled) : null,
    previewContinuation(viewer, audit && site.primaryAuditId, audit?.parentId),
  ] as const)
  const observations = evidence?.observations ?? []
  const previousPage = settled && previewId && audit?.parentId && audit.startedAt
    ? await previousPageFailure(previewId, audit.parentId, audit.url, audit.startedAt) : undefined
  return {
    kind: 'results_gate',
    siteId: site.siteId,
    host: site.canonicalHost.replace(/^www\./, ''),
    state,
    stage: state !== 'unavailable' && status ? STAGE_BY_STATUS[status] : 0,
    startedAt: (status === 'QUEUED' ? audit?.createdAt : audit?.startedAt)?.toISOString() ?? null,
    lastActivityAt: (evidence?.lastActivityAt ?? audit?.pipelineEvents?.[0]?.occurredAt ?? audit?.startedAt ?? audit?.createdAt)?.toISOString() ?? null,
    queued: status === 'QUEUED',
    observations,
    limitedCoverage: settled && unconfirmedPublicPreviewChecks(observations).length > 0,
    continuation,
    ...(previousPage ? { previousPage } : {}),
    ...(continuation !== 'preview_only' && previewId && audit && canRetryPreview(audit, observations) ? { retryAuditId: previewId } : {}),
  }
}
