import { after, NextResponse } from 'next/server'
import { recordSiteEvidenceRead } from '@/lib/analytics/site-evidence-read'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { requireSiteCapability } from '@/lib/sites/request-access'
import { loadSiteBoardFlag } from '@/lib/sites/application/queries'
import { loadSiteFlagVerification } from '@/lib/sites/application/flag-verification-state'
import { viewerRepairGuidance } from '@/lib/sites/viewer-projection'
import { flagVerificationStatusSchema, siteFlagPanelSchema } from '@/lib/sites/flag-panel'

export async function GET(request: Request, context: { params: Promise<{ siteId: string; flagId: string }> }) {
  try {
    const { siteId, flagId } = await context.params
    const access = await requireSiteCapability(siteId, 'read_results')
    if (!access.ok) return apiError(access.message, access.status)
    const verificationAuditId = new URL(request.url).searchParams.get('verification')
    if (verificationAuditId !== null) {
      if (!verificationAuditId || verificationAuditId.length > 200) return apiError('Verification not found', 404)
      const verification = await loadSiteFlagVerification(access.decision.site, flagId, verificationAuditId)
      if (!verification) return apiError('Verification not found', 404)
      return NextResponse.json(flagVerificationStatusSchema.parse({ auditId: verification.auditId, verifying: verification.verifying }),
        { headers: { 'Cache-Control': 'private, no-store' } })
    }
    const { role, site } = access.decision
    const reader = role === 'owner' || role === 'member' ? role : undefined
    const detail = await loadSiteBoardFlag(site.siteId, flagId, site, reader)
    if (!detail) return apiError('Flag not found', 404)
    const { flag, capture, missingPage } = detail
    const payload = siteFlagPanelSchema.parse({ flag: {
      id: flag.id, sourceFlagId: flag.sourceFlagId ?? null, sourceAuditId: flag.sourceAuditId,
      checkId: flag.checkId,
      ...(reader && flag.evidenceContext?.recordedAt ? { recordedAt: flag.evidenceContext.recordedAt } : {}),
      problem: flag.problem, evidence: flag.evidence, evidenceMissing: flag.evidenceMissing,
      whyItMatters: flag.whyItMatters, expectedBehavior: flag.expectedBehavior, ...viewerRepairGuidance(flag, true), pageUrl: flag.pageUrl,
      affectedPaths: flag.affectedPaths, viewport: flag.viewport,
      supportingObservations: flag.supportingObservations ?? [], supportingEvidenceUnreadable: flag.supportingEvidenceUnreadable ?? false,
      performanceEvidenceSource: flag.performanceEvidenceSource ?? null,
      verifying: flag.verifying, status: flag.status,
      activeVerificationAuditId: flag.activeVerificationAuditId ?? null,
      verificationFeedback: flag.verificationFeedback ?? null,
    }, capture, ...(reader && missingPage ? {
      missingPage: { path: missingPage.path, status: missingPage.status,
        lastPassedAt: missingPage.lastPassedAt?.toISOString(), detectedAt: missingPage.detectedAt?.toISOString() },
      ...(reader === 'owner' && detail.fromRelease ? { fromRelease: true, releaseReportedAt: detail.releaseReportedAt } : {}),
    } : {}) })
    if (site.projectId && site.userId) after(() => recordSiteEvidenceRead({ projectId: site.projectId!, userId: site.userId!,
      flagId: flag.id, auditId: flag.sourceAuditId, area: flag.area, severity: flag.severity }).catch(() => undefined))
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) { return handleRouteError(error, 'Could not load Flag') }
}
