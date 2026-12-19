import { fromStoredWatchInterval } from '@/lib/audit/watch-interval'
import { cookies, headers } from 'next/headers'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { resolveAuditAccess } from '@/lib/audit/access'
import { resolveReviewCapabilities } from '@/lib/auth/access-policy'
import { SHARE_GRANT_COOKIE } from '@/lib/security/share-grant'
import { readAnonAuditIdsFromStore } from '@/lib/audit/usage'
import {
  stripAiPrescriptionFromRubrics,
  stripAiPrescriptionFromFlags,
  stripDeterministicFixesFromRubrics,
  stripDeterministicFixesFromFlags,
  isAutomatedReport,
  stripLegacyDeterministicAudit,
  stripSupportingObservationsFromFlags,
} from '@/lib/audit/report-access'
import {
  deriveScreenshotCaptureStatus,
  parseScreenshotCaptureStatus,
} from '@/lib/audit/screenshot-types'
import { parseLaunchReadiness } from '@/lib/audit/launch-readiness'
import { parsePipelineLog, reportPipelineEventsWhere } from '@/lib/audit/pipeline-log'
import { parsePreviewMeta } from '@/lib/audit/preview-meta'
import { parseFlowData, type FlowData } from '@/lib/audit/flow-data'
import { parseEvidenceAnchorsFromPerformanceData } from '@/lib/audit/evidence-highlights'
import { parseFlagVisualEvidence } from '@/lib/audit/persist-visual-evidence'
import { parseActionTimeline } from '@/lib/audit/action-timeline'
import { parseProductContract } from '@/lib/audit/product-contract'
import { anonymousResultsGatePath, resultsRequireSignIn } from '@/lib/audit/anonymous-results-gate'
import { parseProductIntelligence } from '@/lib/audit/product-intelligence'
import { presentationAttentionPolicy } from '@/lib/audit/search/policy'
import { progressiveAuditSelect } from '@/lib/audit/progressive-audit-select'

export type { PreviewMeta } from '@/lib/audit/preview-meta'
export type { FlowData }
import { sanitizeRubricForRead } from '@/lib/audit/sanitize-prompts'
import {
  computeShareStatusFromRubrics,
  computeRubricsFromRows,
  type RubricComputed,
  type ShareStatus,
} from '@/lib/audit/rubric'
import { loadRecordedPageSpeedCoverage } from '@/lib/audit/recorded-performance'

export const auditFullInclude = {
  rubrics: {
    include: {
      flags: {
        orderBy: { position: 'asc' as const },
      },
    },
    orderBy: { name: 'asc' as const },
  },
  flags: {
    orderBy: { position: 'asc' as const },
  },
  pages: {
    orderBy: { position: 'asc' as const },
    include: {
      flags: {
        select: { severity: true },
      },
    },
  },
  journeyReviews: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      steps: {
        orderBy: { stepNumber: 'asc' as const },
        select: {
          stepNumber: true,
          actionType: true,
          url: true,
          screenshotAfterUrl: true,
          reasoning: true,
        },
      },
      _count: { select: { findings: true } },
    },
  },
  screenshots: true,
  project: {
    select: {
      id: true,
      productIntelligence: true,
      watchInterval: true,
    },
  },
  pipelineEvents: {
    where: reportPipelineEventsWhere,
    orderBy: [
      { attempt: 'asc' as const },
      { occurredAt: 'asc' as const },
      { id: 'asc' as const },
    ],
  },
} satisfies Prisma.AuditInclude

async function fetchAuditRow(id: string) {
  return prisma.audit.findUnique({
    where: { id },
    include: auditFullInclude,
  })
}

/** Remove large JSON blobs not used by the report UI. */
export function stripInternalAuditFields<T extends Record<string, unknown>>(
  audit: T
) {
  const {
    htmlMetadata,
    performanceData,
    consoleErrors,
    scanAccessEncrypted,
    watchNotificationPayload,
    gclid,
    fbclid,
    leadSyncedAt,
    referrer,
    utmSource,
    utmMedium,
    utmCampaign,
    failureMetadata,
    pipelineEvents,
    executionSpec, executionToken, executionGeneration, executionLeaseUntil, journeyPriority,
    dispatchState, dispatchAttempts, dispatchNextAt, dispatchError, dispatchLeaseUntil,
    ...rest
  } = audit
  void htmlMetadata
  void performanceData
  void consoleErrors
  void scanAccessEncrypted
  void watchNotificationPayload
  void gclid
  void fbclid
  void leadSyncedAt
  void referrer
  void utmSource
  void utmMedium
  void utmCampaign
  void failureMetadata
  void pipelineEvents
  void journeyPriority
  void executionSpec; void executionToken; void executionGeneration; void executionLeaseUntil
  void dispatchState; void dispatchAttempts; void dispatchNextAt; void dispatchError; void dispatchLeaseUntil
  return rest
}

export async function resolveSessionUser() {
  return auth.api.getSession({ headers: await headers() }).catch(() => null)
}

const MAX_ATTACHED_CHILD_HOPS = 20

const ACTIVE_ATTACHED_STATUSES = [
  'QUEUED',
  'CAPTURING',
  'CHECKING',
  'JUDGING',
  'FINALIZING',
] as const

type AttachedWorkViewer = {
  requestedAudit: { id: string; userId: string | null; isPublic: boolean }
  user: { id: string } | null | undefined
}

/**
 * Follow only an in-flight attached Update review authorized for this viewer.
 * Completed parent bookmarks stay on that parent; active work redirects to the child.
 */
export async function resolveActiveAttachedWorkId(id: string, viewer?: AttachedWorkViewer): Promise<string> {
  const user = viewer ? viewer.user : (await resolveSessionUser())?.user
  const requested = viewer?.requestedAudit ?? await prisma.audit.findUnique({
    where: { id }, select: { id: true, userId: true, isPublic: true },
  })
  if (!requested || requested.id !== id || await resolveAccessForCookies(requested, user) === 'denied') return id
  let current = id
  for (let hop = 0; hop < MAX_ATTACHED_CHILD_HOPS; hop += 1) {
    const child = await prisma.audit.findFirst({
      where: {
        parentId: current,
        status: { in: [...ACTIVE_ATTACHED_STATUSES] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, userId: true, isPublic: true },
    })
    if (!child || await resolveAccessForCookies(child, user) === 'denied') return current
    current = child.id
  }
  return current
}

export function redactCompletedPrivateReportData<
  T extends {
    project: unknown
    pages: unknown[]
    journeyReviews: unknown[]
    pipelineLog: unknown[]
    watchInterval: unknown
    triageAt: unknown
    flowData: unknown
    actionTimeline: unknown[]
    productContract: unknown
  },
>(input: T, canAccessPrivateReportData: boolean): T {
  if (canAccessPrivateReportData) return input
  return {
    ...input,
    project: null,
    pages: [],
    journeyReviews: [],
    pipelineLog: [],
    watchInterval: null,
    triageAt: null,
    flowData: null,
    actionTimeline: [],
    productContract: null,
  }
}

/** The Site results gate for the signed anonymous creator of this check. */
export async function anonymousResultsRedirectForRequest(id: string): Promise<string | null> {
  const session = await resolveSessionUser()
  if (!resultsRequireSignIn(await resolveAccessForCookies({ id }, session?.user))) return null
  const audit = await prisma.audit.findUnique({ where: { id }, select: { id: true, projectId: true } })
  return audit ? anonymousResultsGatePath(audit) : null
}

async function resolveAccessForCookies(
  audit: { id: string; userId?: string | null; isPublic?: boolean },
  sessionUser: { id: string } | null | undefined
) {
  const store = await cookies()
  return resolveAuditAccess(
    audit,
    sessionUser,
    store.get(SHARE_GRANT_COOKIE)?.value,
    readAnonAuditIdsFromStore(store)
  )
}

/**
 * Resolve access and the minimum state needed to render an unfinished report.
 * Completed reports deliberately return only an access envelope; callers then
 * opt into the heavier completed-report graph.
 */
export async function getProgressiveAuditForRequest(id: string) {
  const session = await resolveSessionUser()
  let accessContext = await resolveAccessForCookies({ id }, session?.user)
  if (accessContext === 'denied') {
    const exists = await prisma.audit.findUnique({ where: { id }, select: { id: true } })
    if (!exists) return { kind: 'not_found' as const }
    return { kind: 'forbidden' as const }
  }
  const requested = await prisma.audit.findUnique({ where: { id }, select: progressiveAuditSelect })

  if (!requested) return { kind: 'not_found' as const }

  const workId = await resolveActiveAttachedWorkId(id, { requestedAudit: requested, user: session?.user })
  const audit =
    workId === id
      ? requested
      : await prisma.audit.findUnique({
          where: { id: workId },
          select: progressiveAuditSelect,
        })
  if (!audit) return { kind: 'not_found' as const }
  if (workId !== id) accessContext = await resolveAccessForCookies(audit, session?.user)
  if (accessContext === 'denied') return { kind: 'forbidden' as const }
  // Results require an account; the anonymous creator continues on the Site gate.
  if (resultsRequireSignIn(accessContext)) return { kind: 'forbidden' as const }
  const capabilities = resolveReviewCapabilities({
    visibility: accessContext,
    isAuthenticated: Boolean(session?.user),
  })

  if (audit.status === 'COMPLETED') {
    if (await resolveAccessForCookies(audit, session?.user) !== accessContext) return { kind: 'forbidden' as const }
    return {
      kind: 'completed' as const,
      audit: {
        url: audit.url,
        score: audit.score,
        verdict: audit.verdict,
        userId: audit.userId,
        isPublic: audit.isPublic,
        flags: audit.flags.map(({ severity, problem }) => ({
          severity,
          problem,
        })),
      },
    }
  }

  const storedCapture = parseScreenshotCaptureStatus(audit.performanceData)
  const screenshotCapture = deriveScreenshotCaptureStatus(
    audit.status,
    audit.screenshots,
    storedCapture
  )
  const { performanceData, productContract, ...publicAudit } = audit
  const publicFlags = audit.flags.map(flag => ({ ...flag, attentionPolicy: presentationAttentionPolicy(flag.attentionPolicy) }))

  if (await resolveAccessForCookies(audit, session?.user) !== accessContext) return { kind: 'forbidden' as const }
  return {
    kind: 'progressive' as const,
    accessContext,
    capabilities,
    session,
    audit: {
      ...publicAudit,
      flags: publicFlags,
      screenshotCapture,
      actionTimeline:
        capabilities.canViewPrivateProductContext
          ? parseActionTimeline(performanceData)
          : [],
      productContract:
        capabilities.canViewPrivateProductContext
          ? parseProductContract(productContract)
          : null,
    },
  }
}

export async function getGatedAuditForRequest(id: string) {
  const session = await resolveSessionUser()
  let accessContext = await resolveAccessForCookies({ id }, session?.user)
  if (accessContext === 'denied') {
    const exists = await prisma.audit.findUnique({ where: { id }, select: { id: true } })
    if (!exists) return { kind: 'not_found' as const }
    return { kind: 'forbidden' as const }
  }
  const requested = await fetchAuditRow(id)

  if (!requested) {
    return { kind: 'not_found' as const }
  }

  const workId = await resolveActiveAttachedWorkId(id, { requestedAudit: requested, user: session?.user })
  const audit = workId === id ? requested : await fetchAuditRow(workId)
  if (!audit) {
    return { kind: 'not_found' as const }
  }
  if (workId !== id) accessContext = await resolveAccessForCookies(audit, session?.user)
  if (accessContext === 'denied') return { kind: 'forbidden' as const }
  // Results require an account; the anonymous creator continues on the Site gate.
  if (resultsRequireSignIn(accessContext)) return { kind: 'forbidden' as const }
  const capabilities = resolveReviewCapabilities({
    visibility: accessContext,
    isAuthenticated: Boolean(session?.user),
  })
  const showPrescription =
    capabilities.canViewPromptBodies && Boolean(audit.aiReviewAt)
  const showDeterministicFixes = capabilities.canViewPromptBodies
  const hasTriage = Boolean(audit.triageAt)
  const isLegacyDeterministic =
    !hasTriage && !audit.aiReviewAt && !audit.failureCode && !isAutomatedReport(audit.evidenceCoverage)
  const triageDegraded =
    audit.status === 'COMPLETED' && !hasTriage && Boolean(audit.failureCode)
  const prescriptionFailed =
    hasTriage &&
    Boolean(audit.includeAi) &&
    !audit.aiReviewAt &&
    (audit.failureCode === 'AI_REVIEW_FAILED' ||
      audit.failureCode === 'AI_CONTRACT_INVALID')
  // includeAi is set at claim enqueue time (before the job starts) so pending UI works
  // immediately after signup refresh; JUDGING covers in-flight prescription.
  const aiReviewPending =
    hasTriage &&
    !audit.aiReviewAt &&
    audit.status !== 'FAILED' &&
    !prescriptionFailed &&
    (Boolean(audit.includeAi) || audit.status === 'JUDGING')

  let sanitizedRubrics = audit.rubrics.map((rubric) =>
    sanitizeRubricForRead(rubric)
  )
  let reportFlags = audit.flags

  if (isLegacyDeterministic) {
    const legacy = stripLegacyDeterministicAudit({
      ...audit,
      rubrics: sanitizedRubrics,
      flags: reportFlags,
    })
    sanitizedRubrics = legacy.rubrics as typeof sanitizedRubrics
    reportFlags = legacy.flags as typeof reportFlags
  } else if (!showDeterministicFixes) {
    sanitizedRubrics = stripDeterministicFixesFromRubrics(
      sanitizedRubrics
    ) as typeof sanitizedRubrics
    reportFlags = stripDeterministicFixesFromFlags(
      reportFlags
    ) as typeof reportFlags
  } else if (!showPrescription) {
    sanitizedRubrics = stripAiPrescriptionFromRubrics(
      sanitizedRubrics
    ) as typeof sanitizedRubrics
    reportFlags = stripAiPrescriptionFromFlags(
      reportFlags
    ) as typeof reportFlags
  }

  if (!showDeterministicFixes) {
    reportFlags = stripSupportingObservationsFromFlags(reportFlags) as typeof reportFlags
    sanitizedRubrics = sanitizedRubrics.map(rubric => ({ ...rubric,
      flags: stripSupportingObservationsFromFlags(rubric.flags),
    })) as typeof sanitizedRubrics
  }

  const stripped = stripInternalAuditFields({
    ...audit,
    rubrics: sanitizedRubrics,
    flags: reportFlags,
  })
  const canAccessPrivateReportData =
    capabilities.canViewPrivateProductContext
  const launchReadiness =
    hasTriage || showPrescription
      ? parseLaunchReadiness(audit.launchReadiness)
      : null
  const pageSpeedCoverage = await loadRecordedPageSpeedCoverage(audit)
  const ogImageBroken = audit.flags.some(
    (f) => f.checkId === 'og-image-broken' && f.status !== 'FIXED'
  )
  const previewMeta = parsePreviewMeta(audit.htmlMetadata, audit.url, {
    ogImageOk: !ogImageBroken,
  })
  const flowData = canAccessPrivateReportData
    ? parseFlowData(audit.flowData)
    : null
  const evidenceAnchors = parseEvidenceAnchorsFromPerformanceData(
    audit.performanceData
  )
  const flagVisualEvidence = parseFlagVisualEvidence(audit.performanceData)
  const actionTimeline = canAccessPrivateReportData
    ? parseActionTimeline(audit.performanceData)
    : []
  const productContract = canAccessPrivateReportData
    ? parseProductContract(audit.productContract)
    : null
  const productIntelligence = canAccessPrivateReportData
    ? parseProductIntelligence(audit.project?.productIntelligence)
    : null
  const verifiedLearnings =
    productIntelligence?.verifiedLearnings?.slice(0, 8) ?? []
  const intentionalNotes =
    productIntelligence?.intentionalNotes?.slice(0, 5) ?? []
  const knownRisks = productIntelligence?.knownRisks?.slice(0, 5) ?? []
  const watchInterval = canAccessPrivateReportData ? fromStoredWatchInterval(audit.project?.watchInterval ?? null) : null

  const rubricSources = sanitizedRubrics.map((r) => ({
    name: r.name,
    grade: r.grade,
    score: r.score,
    flags: r.flags.map((f: { severity: string; id?: string }) => ({
      severity: f.severity,
      id: f.id,
    })),
  }))
  const flatFlags = reportFlags.map((f) => ({
    severity: f.severity,
    rubric: f.rubric,
  }))
  const rubrics: RubricComputed[] = computeRubricsFromRows(
    rubricSources,
    flatFlags
  )
  const shareStatus: ShareStatus = computeShareStatusFromRubrics(
    rubricSources,
    flatFlags
  )

  const rubricRows = sanitizedRubrics.map((r) => ({
    id: r.id,
    name: r.name,
    grade: r.grade,
    score: r.score,
    status: r.status,
    summary: r.summary,
    rubricPrompt: r.rubricPrompt,
    flags: r.flags.map((f) => ({
      id: f.id,
      checkId: f.checkId,
      rubric: f.rubric,
      severity: f.severity,
      impactTag: f.impactTag,
      problem: f.problem,
      evidence: f.evidence,
      whyItMatters: f.whyItMatters,
      fix: f.fix,
      agentPrompt: f.agentPrompt,
      cursorPrompt: f.cursorPrompt,
      claudePrompt: f.claudePrompt,
      windsurfPrompt: f.windsurfPrompt,
      lovablePrompt: f.lovablePrompt,
      boltPrompt: f.boltPrompt,
      verificationRule: f.verificationRule,
      pageUrl: f.pageUrl,
      confidence: f.confidence,
      source: f.source ?? undefined,
      evidenceTargets: f.evidenceTargets,
    })),
  }))

  const storedCapture = parseScreenshotCaptureStatus(audit.performanceData)
  const screenshotCapture = deriveScreenshotCaptureStatus(
    audit.status,
    audit.screenshots,
    storedCapture
  )

  // Repository-owned samples are assembled from a versioned fixture outside
  // this live-report boundary. Live anonymous, public, and shared reports
  // never receive a demonstrated prompt payload.
  const sampleFixFlag = null

  const privateProjection = redactCompletedPrivateReportData(
    {
      project: stripped.project,
      pages: stripped.pages,
      journeyReviews: stripped.journeyReviews,
      pipelineLog: parsePipelineLog(audit.pipelineEvents),
      watchInterval,
      triageAt: audit.triageAt,
      flowData,
      actionTimeline,
      productContract,
    },
    canAccessPrivateReportData
  )

  if (await resolveAccessForCookies(audit, session?.user) !== accessContext) return { kind: 'forbidden' as const }
  return {
    kind: 'ok' as const,
    accessContext,
    capabilities,
    audit: {
      ...stripped,
      project: privateProjection.project,
      pages: privateProjection.pages,
      journeyReviews: privateProjection.journeyReviews,
      verdict: hasTriage || showPrescription ? stripped.verdict : null,
      pageJob: hasTriage || showPrescription ? stripped.pageJob : null,
      pageType: hasTriage || showPrescription ? stripped.pageType : null,
      pipelineLog: privateProjection.pipelineLog,
      screenshotCapture,
      launchReadiness,
      rubrics,
      shareStatus,
      pageSpeedCoverage,
      previewMeta,
      flowData: privateProjection.flowData,
      evidenceAnchors,
      flagVisualEvidence,
      actionTimeline: privateProjection.actionTimeline,
      productContract: privateProjection.productContract,
      verifiedLearnings,
      intentionalNotes,
      knownRisks,
      watchInterval: privateProjection.watchInterval,
      triageAt: privateProjection.triageAt,
      isLegacyDeterministic,
      rubricRows,
    },
    isLoggedIn: !!session?.user,
    showPrescription,
    showDeterministicFixes,
    aiReviewPending,
    triageDegraded,
    prescriptionFailed,
    sampleFixFlag,
    session: session?.user ? { user: { id: session.user.id } } : null,
  }
}
