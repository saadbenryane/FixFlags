import { requireExecutionReady } from '@/lib/queue/execution-readiness'
import { SiteNotFound } from '@/lib/sites/domain/site-errors'
import { productTransaction } from '@/lib/billing/product-transaction'
import { loadRunRequestByKey } from '@/lib/sites/application/run-request-keys'
import { executionTransaction } from '@/lib/audit/execution-ownership'
import { loadEffectiveEntitlements } from '@/lib/billing/effective-entitlements'
import { prisma } from '@/lib/db'
import { dispatchAudit } from './dispatch'
import { buildExecutionSpec } from '@/lib/sites/application/execution-spec'
import { resolveAuditAdmission, type AuditAdmission } from './admission'
import { encodeSiteId } from '@/lib/sites/types'
import { AuditStatus, Prisma } from '@prisma/client'
import {
  hasUnlimitedScans,
  isAdminUser,
  isUnlimitedScanLimit,
} from '@/lib/auth/permissions'
import { resolveIncludeAiForNewAudit } from '@/lib/audit/ai-report-entitlement'
import { hasRevokedSubscriptionStatus } from '@/lib/auth/entitlements'
import { wouldBlockNewCheckWithCredits } from '@/lib/billing/credits'
import { assertPublicNavigationUrl, normalizeAuditNavigationUrl } from '@/lib/audit/url'
import type { AuditAttribution } from '@/lib/leads/attribution'
import type { UsageLimitAction, UsageLimitCode } from '@/lib/audit/check-limit'
import type { AnonymousCheckLimit } from '@/lib/audit/check-limit-utils'
import { PIPELINE_PROGRESS } from '@/lib/audit/progress'
import {
  encryptScanAccess,
  type ScanAccessConfig,
} from '@/lib/audit/scan-access'
import {
  checkAnonymousAuditAllowed,
  enforceAnonymousIpSoftCeiling,
  trackAnonymousAuditId,
} from '@/lib/audit/usage'
import { ensureProductProject } from '@/lib/audit/ensure-product-project'
import { canonicalProductHost, parseProductIntelligence, type ProductIntelligence } from '@/lib/audit/product-intelligence'
import { journeyPriorityForFocus, ownerJourneyPriority } from '@/lib/audit/journey/review-scope'
import { JOURNEY_FOCUS_ADMISSION, loadObservedSiteContext } from '@/lib/sites/application/observed-site-context'
import type { SiteJourneyFocus } from '@/lib/sites/settings-contract'
import { ensureDefaultMonitoring } from '@/lib/sites/application/default-monitoring'
import { readGeneratedAvailability } from '@/lib/sites/application/default-availability-target'
import { admittedOutcomeAuthorization, snapshotOutcomeAuthorization } from '@/lib/sites/domain/outcome-authorization'
import { SiteRunRefusal } from '@/lib/sites/application/run-refusal'
import { ensureSiteForAudit } from '@/lib/sites/ensure-site'
import { admitScanAccess } from './scan-access-store'
import { resolveVisitorKey, rotateVisitorKey } from '@/lib/sites/visitor-identity'
import {
  refreshUserUsagePeriod,
  rollUserUsagePeriod,
} from '@/lib/billing/usage-period'
import { ProductLimitReached } from '@/lib/billing/product-capacity'
import { reviewDepthForPlan } from '@/lib/billing/plans'
import { OPEN_BETA_ACCESS } from '@/lib/billing/beta-policy'
import { ANONYMOUS_CHECK_LIMIT_COPY, PLAN_LIMIT_NOTICE } from '@/lib/marketing/copy/auth'
import { anonymousReviewDepth, asReviewDepth, type ReviewDepth } from '@/lib/audit/review-depth'
import type { Plan } from '@prisma/client'
import { createSiteLifecycleEvent } from '@/lib/analytics/site-events'
import { assertPreviewCapacity } from './preview-capacity'
import { anonymousClaimExpiry } from '@/lib/security/anonymous-claim'
import { PUBLIC_PREVIEW_RETRY_STARTED, PUBLIC_PREVIEW_TELEMETRY_VERSION } from '@/lib/analytics/public-preview-event'
import { PUBLIC_PREVIEW_RETRY, publicPreviewRoot, privatePublicPreview, publicPreviewRetrySpecWhere } from './public-preview-scope'
import { hasPublicPageFailure, previewObservations } from '@/lib/sites/results-gate-contract'
import { readPublicPreviewObservations } from './checks/public-site-preview'
import { assertAdminDomainActor } from '@/lib/admin/domain-actor'
import { assertScheduledClaim, staleScheduledClaim, type ScheduledClaimProject } from '@/lib/sites/application/scheduled-admission'
import { deployAllowanceReached } from '@/lib/billing/deploy-allowance'
import { RateLimitError, RateLimitUnavailableError } from '@/lib/security/rate-limit'
import { canonicalIntent } from '@/lib/sites/domain/execution-spec'
import { readRepairSources } from '@/lib/sites/domain/repair-source'
import { admittedOutcomeCoverage, comparableOutcomeCoverage } from '@/lib/sites/domain/outcome-proof'
import { loadSelectedOutcomeRepairSource } from '@/lib/sites/application/outcome-repair-source'

type AuditCreateContext = {
  url: string
  userId?: string | null
  auditMode?: 'SINGLE' | 'CRITICAL_PATH'
  delayMs?: number
  attribution?: AuditAttribution
  /** Abuse control only, never tenant identity. */
  clientId?: string
  /** Private anonymous Site identity. */
  visitorKey?: string
  scanAccess?: ScanAccessConfig | null
  useProjectScanAccess?: boolean
}
export type CreateAuditOptions = AuditCreateContext & (
  | { admission: Exclude<AuditAdmission, { kind: 'site-run' }> }
  | { userId: string; admission: Extract<AuditAdmission, { kind: 'site-run' }> }
)

export interface CreateAuditResult {
  auditId: string
  status: AuditStatus
  /** True when an existing foreground/manual Review was resumed. */
  reused: boolean
  /** The parent persisted on the returned Review. Comparison code must use this value. */
  parentId: string | null
  /** Customer Site id (Project id or provisional p_…). */
  siteId: string
  admittedOutcomeIds?: string[]
}

/** Internal control result for an identically admitted tenant command. */
export class RunAdmissionReplay extends Error {
  constructor(readonly runId: string, readonly auditId: string, readonly outcomeIds: string[], readonly executionSpec: unknown) {
    super('Run intent already admitted'); this.name = 'RunAdmissionReplay'
  }
}

/** Unsigned visitors reuse a public scan of the same URL instead of starting a duplicate job. */
export const ANON_URL_REUSE_WINDOW_MS = 60 * 60 * 1000

export class AuditLimitError extends Error {
  readonly code: UsageLimitCode
  readonly action: UsageLimitAction
  readonly renewalAt?: Date
  readonly anonymousLimit?: AnonymousCheckLimit

  constructor(
    code: UsageLimitCode,
    options?: { action?: UsageLimitAction; message?: string; renewalAt?: Date; anonymousLimit?: AnonymousCheckLimit }
  ) {
    const action =
      options?.action ??
      (code === 'AUTH_REQUIRED'
        ? 'signup'
        : code === 'UPGRADE_REQUIRED'
          ? 'upgrade'
          : 'buy_credits')
    const message =
      options?.message ??
      (code === 'AUTH_REQUIRED'
        ? 'You’ve used your free scan. Create a free account for fix instructions and more checks.'
        : code === 'UPGRADE_REQUIRED'
          ? 'New URL check limit reached. Upgrade to continue.'
          : 'New URL check limit reached. Buy credits or upgrade your plan to continue.')
    super(message)
    this.name = 'AuditLimitError'
    this.code = code
    this.action = action
    this.renewalAt = options?.renewalAt
    this.anonymousLimit = options?.anonymousLimit
  }
}

export class ParentAuditError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ParentAuditError'
    this.status = status
  }
}

async function assertParentAuditAllowed(
  parentId: string,
  userId: string | null | undefined,
  retryParent = false,
  recordedRepair = false,
  siteProjectId?: string,
): Promise<{ id: string; userId: string | null; projectId: string | null; status: AuditStatus; reviewDepth: number; isPublic: boolean }> {
  const parent = await prisma.audit.findUnique({
    where: { id: parentId, ...(siteProjectId !== undefined ? { projectId: siteProjectId,
      project: { userId: userId ?? '', deletedAt: null, user: { lifecycleStatus: 'ACTIVE' } } } : {}) },
    select: { id: true, userId: true, projectId: true, status: true, reviewDepth: true, isPublic: true },
  })

  if (!parent) {
    throw new ParentAuditError('Parent report not found', 404)
  }
  if (parent.status !== 'COMPLETED' && !(retryParent && parent.status === 'FAILED') && !recordedRepair) {
    throw new ParentAuditError('You can only continue from a completed report', 400)
  }
  if (!userId) {
    if (parent.userId !== null) {
      throw new ParentAuditError('Sign in to continue from an existing report', 401)
    }
    return parent
  }
  const ownedSiteSource = siteProjectId !== undefined && parent.projectId === siteProjectId
  if (parent.userId !== userId && !ownedSiteSource) {
    throw new ParentAuditError('You can only continue from your own reports', 403)
  }
  return parent
}

async function resolveStoredReviewDepth(options: {
  isAnonTeaser: boolean
  parentId?: string
  userId?: string | null
}): Promise<ReviewDepth> {
  if (options.isAnonTeaser) return anonymousReviewDepth()
  if (OPEN_BETA_ACCESS && options.userId) return 3
  if (options.parentId) {
    const parent = await prisma.audit.findUnique({
      where: { id: options.parentId },
      select: { reviewDepth: true },
    })
    return asReviewDepth(parent?.reviewDepth)
  }
  if (!options.userId) return 1
  const user = await prisma.user.findUnique({
    where: { id: options.userId },
    select: { plan: true },
  })
  return reviewDepthForPlan((user?.plan ?? 'FREE') as Plan)
}

async function lockAnonymousCheckSite(tx: Prisma.TransactionClient, visitorKey: string, url: string) {
  const canonicalHost = canonicalProductHost(url)
  const lock = `fixflags:anon-site-admission:${visitorKey}:${canonicalHost}`
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))
  `
  return tx.provisionalSite.findUnique({
    where: { sessionKey_canonicalHost: { sessionKey: visitorKey, canonicalHost } },
    select: { id: true, primaryAuditId: true, claimedProjectId: true },
  })
}

async function reusableAnonymousCheck(tx: Prisma.TransactionClient,
  site: Awaited<ReturnType<typeof lockAnonymousCheckSite>>, url: string): Promise<CreateAuditResult | null> {
  if (!site?.primaryAuditId || site.claimedProjectId) return null
  const windowStart = new Date(Date.now() - ANON_URL_REUSE_WINDOW_MS)
  const audit = await tx.audit.findFirst({
    where: {
      id: site.primaryAuditId, userId: null, projectId: null, url,
      AND: [
        { status: { not: 'FAILED' } },
        { OR: [
          { status: { notIn: ['COMPLETED', 'FAILED'] }, createdAt: { gte: windowStart } },
          { status: 'COMPLETED', completedAt: { gte: windowStart } },
        ] },
      ],
    },
    select: { id: true, status: true, parentId: true },
  })
  if (!audit) return null
  return { auditId: audit.id, status: audit.status, parentId: audit.parentId, reused: true,
    siteId: encodeSiteId({ kind: 'provisional', provisionalSiteId: site.id }) }
}

async function continueAdmittedAudit(audit: CreateAuditResult, anonymousClaim: boolean) {
  if (anonymousClaim) await trackAnonymousAuditId(audit.auditId)
  // Recover a pending delivery after an interrupted response. The durable
  // dispatch claim also fences already sent work.
  if (audit.status === 'QUEUED') await dispatchAudit(audit.auditId)
  return audit
}

export async function createAndEnqueueAudit(
  input: CreateAuditOptions
): Promise<CreateAuditResult> {
  if (input.admission?.kind === 'site-run' && !input.userId) throw new ParentAuditError('Site run admission requires its owner.', 400)
  const options = { ...input, ...resolveAuditAdmission(input.admission) }
  const attribution = options.attribution
  const userId = options.userId ?? null

  // Anonymous teaser scans stay on one page and skip slow replay. The primary
  // page walk still runs. Parented re-checks and signed-in checks keep their
  // requested auditMode and slow replay. This choke point is shared by every
  // create path (checks, roast, MCP, watch).
  const isAnonTeaser = !userId && !options.parentId
  const previewRetry = !userId && options.retryParent

  // Identity and abuse control are separate concerns. The visitor key owns the
  // board; the client IP only bounds abuse. Resolved here so every create path
  // (web, CLI, MCP) shares one definition of "who is this anonymous visitor".
  // A claim belongs to one account. It does not reserve the website. When this
  // browser's board for the host was already saved, start a new visitor so this
  // check gets its own board instead of the claimed one.
  let visitorKey = options.visitorKey ?? (isAnonTeaser ? await resolveVisitorKey() : '')

  if (isAnonTeaser && visitorKey && !options.scanAccess) {
    const normalized = normalizeAuditNavigationUrl(options.url)
    if (normalized.ok) {
      const retained = await executionTransaction(async tx =>
        reusableAnonymousCheck(tx, await lockAnonymousCheckSite(tx, visitorKey, normalized.url), normalized.url))
      if (retained) return continueAdmittedAudit(retained, true)
    }
  }
  // Opening the visitor's exact admitted check needs no destination lookup.
  // New work still passes the full public destination check outside DB locks.
  const url = (await assertPublicNavigationUrl(options.url)).toString()

  const recordedRepair = input.admission?.kind === 'site-run' && input.admission.executionSpec.scope === 'DIAGNOSTIC' &&
    input.admission.executionSpec.verificationTarget?.kind === 'DIAGNOSTIC' &&
    Boolean(readRepairSources(input.admission.executionSpec.verificationSources))
  const parentAudit = options.parentId ? await assertParentAuditAllowed(options.parentId, userId, options.retryParent, recordedRepair,
    options.runRequestAdmission?.projectId) : null

  if (userId) {
    await refreshUserUsagePeriod(userId)
  }

  const includeAi = await resolveIncludeAiForNewAudit(userId)
  const reviewDepth = previewRetry ? parentAudit?.reviewDepth === 2 ? 2 : 1 : await resolveStoredReviewDepth({
    isAnonTeaser,
    parentId: options.parentId,
    userId,
  })

  let projectId: string | null = options.runRequestAdmission?.projectId ?? parentAudit?.projectId ?? null
  if (options.runRequestAdmission && parentAudit?.projectId && parentAudit.projectId !== projectId)
    throw new ParentAuditError('Choose a page on the same Site as the original check.', 400)
  if (userId && !projectId) {
    const existing = await prisma.project.findUnique({
      where: { userId_canonicalHost: { userId, canonicalHost: canonicalProductHost(url) } },
      select: { id: true },
    })
    projectId = existing?.id ?? null
  }

  const resolvedScanAccess = options.scanAccess ?? null
  if (resolvedScanAccess && !userId) throw new ParentAuditError('Sign in to use website access settings.', 401)

  const preparedSpec = options.executionSpec ?? await buildExecutionSpec({
    projectId: projectId ?? '', targetUrl: url, environment: 'production', scope: 'SITE', outcomes: [],
  })
  const executionSpec = { ...preparedSpec }
  // This marker describes admission, so it cannot be inherited from a prior run.
  delete executionSpec.publicPreviewRetry
  if (executionSpec.targetUrl !== url) throw new ParentAuditError('Execution target does not match admission', 400)

  if (process.env.WORKER_WAKE_ORIGIN && !['CATEGORY', 'ACCOUNT_CHECKS', 'FIXTURE_SETUP'].includes(executionSpec.scope))
    await requireExecutionReady(executionSpec.scope)

  const data = {
    url,
    userId,
    // New evidence is private from admission. Explicit retries retain an
    // existing public report's visibility without publishing new first checks.
    isPublic: Boolean(!previewRetry && options.retryParent && parentAudit?.isPublic === true &&
      !options.runRequestId && !options.runRequestAdmission && !resolvedScanAccess),
    projectId,
    scanAccessEncrypted: resolvedScanAccess ? encryptScanAccess(resolvedScanAccess) : null,
    parentId: options.parentId ?? null,
    recheckTrigger: options.recheckTrigger === 'WATCH' ? ('WATCH' as const) : options.parentId ? (options.recheckTrigger ?? 'MANUAL') : null,
    watchNotificationStatus:
      options.recheckTrigger === 'WATCH' ? ('PENDING' as const) : ('NOT_APPLICABLE' as const),
    skipUsageCount: options.skipUsageCount ?? false,
    // Capture pipeline only: SINGLE is teaser (reduced). CRITICAL_PATH is full
    // pasted-page capture. How far judgment goes is reviewDepth, not this enum.
    auditMode: isAnonTeaser || previewRetry
      ? ('SINGLE' as const)
      : (options.auditMode ?? ('CRITICAL_PATH' as const)),
    ...(options.parentId ? { monitoringMode: 'FULL' as const } : {}),
    status: 'QUEUED' as const,
    progress: PIPELINE_PROGRESS.QUEUED,
    executionSpec: { ...executionSpec, reviewDepth, scanAccess: { kind: resolvedScanAccess ? 'explicit' : 'public', origin: new URL(url).origin },
      ...(previewRetry ? { publicPreviewRetry: PUBLIC_PREVIEW_RETRY } : {}) } as Prisma.InputJsonValue,
    recoveryUntil: new Date(Date.now() + 60 * 60_000),
    dispatchState: 'PENDING' as const,
    dispatchNextAt: new Date(Date.now() + Math.max(0, options.delayMs ?? 0)),
    includeAi,
    reviewDepth,
    journeyReviewIncluded: false,
    ...(attribution
      ? {
          normalizedDomain: attribution.normalizedDomain,
          source: attribution.source,
          referrer: attribution.referrer,
          utmSource: attribution.utmSource,
          utmMedium: attribution.utmMedium,
          utmCampaign: attribution.utmCampaign,
          gclid: attribution.gclid,
          fbclid: attribution.fbclid,
        }
      : {}),
  }

  let audit: CreateAuditResult
  async function packageAudit(tx: Prisma.TransactionClient, row: { id: string; status: AuditStatus; reused: boolean; parentId: string | null;
    admittedOutcomeIds?: string[] }) {
    if (options.runRequestAdmission) {
      if (!options.runRequestId || options.runRequestAdmission.id !== options.runRequestId || options.runRequestAdmission.projectId !== projectId)
        throw new ParentAuditError('Run admission does not match this Site', 400)
      if (row.reused) throw new ParentAuditError('This verification already has an execution. Inspect its recorded result.', 409)
    }
    const site = await ensureSiteForAudit({ allowRemovedForCleanup: Boolean(options.operator && executionSpec.scope === 'ACCOUNT_CHECKS' && executionSpec.accountChecks?.mode === 'cleanup'), url, auditId: row.id, userId, projectId, sessionKey: visitorKey || null }, tx)
    if (!site.siteId?.trim()) throw new Error('Site board identity was empty after admission')
    if (!row.reused) {
      // The audit, its Site and the start receipt commit before dispatch or response cookies.
      const name = previewRetry ? PUBLIC_PREVIEW_RETRY_STARTED : 'analyze_started'
      await createSiteLifecycleEvent({
        name,
        idempotencyKey: `${name}:${row.id}`,
        userId,
        projectId: site.projectId,
        properties: {
          anonymous: !userId,
          trigger: options.recheckTrigger ?? 'manual',
          firstCheck: row.parentId === null,
          publicPreviewVersion: isAnonTeaser && executionSpec.scope === 'SITE' ? PUBLIC_PREVIEW_TELEMETRY_VERSION : undefined,
          journeyId: attribution?.journeyId,
          guideEntry: isAnonTeaser ? attribution?.guideEntry : undefined,
        },
      }, tx)
    }
    return {
      auditId: row.id, status: row.status, reused: row.reused, parentId: row.parentId, siteId: site.siteId,
      ...(row.admittedOutcomeIds ? { admittedOutcomeIds: row.admittedOutcomeIds } : {}),
    }
  }
  const isWatchReview = options.recheckTrigger === 'WATCH'
  if (userId) {
    audit = await productTransaction(async (tx) => {
      let watchTargetRevision = 1
      let monitoringSite: { id: string; url: string } | undefined
      let productIntelligence: ProductIntelligence | null = null
      let journeyFocus: SiteJourneyFocus | null = null
      const cleanup = Boolean(options.operator && executionSpec.scope === 'ACCOUNT_CHECKS' && executionSpec.accountChecks?.mode === 'cleanup')
      const policy = await loadEffectiveEntitlements(userId,tx)
      if(!policy || !policy.available && !cleanup) throw new ParentAuditError('This account cannot start new work.',403)
      if (!policy.watchIntervals.length && (isWatchReview || options.runRequestAdmission?.source === 'WATCH' ||
          options.runRequestAdmission?.source === 'INTEGRATION' || options.runRequestAdmission?.source === 'DEPLOYMENT')) {
        if (options.scheduledClaim) throw staleScheduledClaim()
        throw new ParentAuditError('Automatic monitoring requires a paid plan.', 403)
      }
      if (options.scheduledClaim && !options.runRequestAdmission) throw staleScheduledClaim()
      if (options.runRequestAdmission) {
        // An existing Site command retains its selected identity. Only new-URL
        // admission may create or restore a Site through hostname resolution.
        const [ownedProject] = await tx.$queryRaw<Array<ScheduledClaimProject & { id: string; canonicalHost: string | null;
          productIntelligence: Prisma.JsonValue; journeyFocus: SiteJourneyFocus | null }>>`
          SELECT "id", "url", "canonicalHost", "productIntelligence", "journeyFocus", "watchTargetRevision", "watchInterval", "watchEveryMinutes",
            "watchNextRunAt", "watchLastAttemptAt", "watchLeaseUntil", "watchPausedAt" FROM "projects"
          WHERE "id" = ${options.runRequestAdmission.projectId} AND "userId" = ${userId}
            AND (${cleanup} OR "deletedAt" IS NULL)
          FOR UPDATE
        `
        if (options.scheduledClaim) {
          if (!ownedProject || !isWatchReview || options.runRequestAdmission.source !== 'WATCH' ||
            !['SITE', 'OUTCOMES'].includes(executionSpec.scope) || !policy.watchIntervals.includes(options.scheduledClaim.interval))
            throw staleScheduledClaim()
          assertScheduledClaim(ownedProject, options.scheduledClaim)
        }
        if (!ownedProject) throw new SiteNotFound()
        if (['DEPLOYMENT', 'INTEGRATION'].includes(options.runRequestAdmission.source) &&
          (!ownedProject.watchInterval || ownedProject.watchPausedAt))
          throw new ParentAuditError('Turn on monitoring before sending automatic checks.', 403)
        const release = options.runRequestAdmission.context as Prisma.InputJsonObject | undefined
        if (options.runRequestAdmission.source === 'DEPLOYMENT' && typeof release?.releaseBinding === 'string') {
          const active = await tx.releaseBinding.findFirst({
            where: { id: release.releaseBinding, projectId: ownedProject.id, userId, origin: new URL(ownedProject.url).origin },
            select: { id: true },
          })
          if (!active) throw new ParentAuditError('The release connection changed.', 403)
        }
        watchTargetRevision = ownedProject.watchTargetRevision ?? 1
        if (!cleanup && canonicalProductHost(url) !== (ownedProject.canonicalHost ?? canonicalProductHost(ownedProject.url)))
          throw new ParentAuditError('Choose a page on the same Site as the original check.', 400)
        projectId = ownedProject.id
        productIntelligence = parseProductIntelligence(ownedProject.productIntelligence)
        journeyFocus = ownedProject.journeyFocus
        if (!cleanup && await ensureDefaultMonitoring(tx, projectId, userId) &&
          executionSpec.scope === 'SITE' && executionSpec.environment === 'production') monitoringSite = ownedProject
      } else if (!cleanup) {
        try {
          const ownedProject = await ensureProductProject(userId, url, tx)
          if (options.parentId && projectId && projectId !== ownedProject.id) {
            throw new ParentAuditError('Choose a page on the same Site as the original check.', 400)
          }
          projectId = ownedProject.id
          productIntelligence = ownedProject.productIntelligence
          journeyFocus = ownedProject.journeyFocus
        } catch (error) {
          if (error instanceof ProductLimitReached) throw new AuditLimitError('UPGRADE_REQUIRED', {
            action: 'upgrade', message: PLAN_LIMIT_NOTICE.copy['site-limit'].body,
          })
          throw error
        }
      }
      if(cleanup && !options.runRequestAdmission && (!projectId || !(await tx.project.findFirst({where:{id:projectId,userId},select:{id:true}})))) throw new SiteNotFound()
      const user = await rollUserUsagePeriod(tx, userId)
      if (!user) throw new Error('User not found')
      if (options.operator && projectId) await assertAdminDomainActor(options.operator, userId, projectId, tx)
      if (user.lifecycleStatus !== 'ACTIVE' && !(options.operator && executionSpec.scope === 'ACCOUNT_CHECKS' && executionSpec.accountChecks?.mode === 'cleanup'))
        throw new ParentAuditError('This account cannot start new work.', 403)

      if (options.verificationAttemptId) {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${`fixflags:verification-audit:${options.verificationAttemptId}`}, 0)
          )
        `
        const attempt = await tx.improvementAttempt.findFirst({
          where: {
            id: options.verificationAttemptId,
            sourceAuditId: options.parentId,
            improvement: {
              projectId: projectId ?? undefined,
              project: { userId },
            },
          },
          select: {
            id: true,
            improvementId: true,
            improvement: { select: { outcomeId: true } },
            handoffReference: true,
            sourceFlagIds: true,
            sourceObservations: true,
            verificationAudit: {
              select: { id: true, status: true, parentId: true },
            },
          },
        })
        if (!attempt) throw new ParentAuditError('Verification attempt not found', 404)
        const outcomeTarget = executionSpec.verificationTarget?.kind === 'OUTCOME' ? executionSpec.verificationTarget : null
        const outcome = outcomeTarget && executionSpec.scope === 'OUTCOMES' && executionSpec.outcomes.length === 1 ? executionSpec.outcomes[0] : null
        if (outcomeTarget && (!projectId || outcome?.id !== outcomeTarget.outcomeId || attempt.improvement.outcomeId !== outcomeTarget.outcomeId))
          throw new ParentAuditError('Verification must retain the original Outcome.', 409)
        if (executionSpec.scope === 'DIAGNOSTIC') {
          const original = readRepairSources(attempt.sourceObservations)
          const sourceIds = original?.flags.map(flag => flag.id) ?? attempt.sourceFlagIds ?? []
          if (canonicalIntent(sourceIds.toSorted()) !== canonicalIntent((executionSpec.verificationSourceFlagIds ?? []).toSorted()) ||
            (attempt.sourceObservations != null || executionSpec.verificationSources) &&
              (!original || canonicalIntent(original) !== canonicalIntent(executionSpec.verificationSources)))
            throw new ParentAuditError('Verification must retain every original repair capture.', 409)
        }
        if (attempt.verificationAudit && attempt.verificationAudit.status !== 'FAILED') {
          return packageAudit(tx, { ...attempt.verificationAudit, reused: true })
        }
        if (outcomeTarget && outcome && projectId) {
          const original = await loadSelectedOutcomeRepairSource(tx, { projectId,
            sourceAuditId: outcomeTarget.parentAuditId, outcomeId: outcome.id }, attempt)
          if (!original || original.kind !== outcome.kind || !comparableOutcomeCoverage(original.coverage, admittedOutcomeCoverage(executionSpec, outcome)))
            throw new ParentAuditError('The current Outcome setup could not be matched to the original finding.', 409)
        }
        if (attempt.verificationAudit?.status === 'FAILED') {
          await tx.improvementAttempt.update({
            where: { id: attempt.id },
            data: { verificationAuditId: null },
          })
        }
      }

      if (projectId && !isWatchReview) {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${`fixflags:manual-review:${projectId}`}, 0)
          )
        `
      }

      if (options.runRequestAdmission) {
        const intent = options.runRequestAdmission
        const existing = await loadRunRequestByKey({
          projectId: intent.projectId, source: intent.source!, idempotencyKey: intent.idempotencyKey,
        }, tx)
        if (existing) {
          if (existing.requestHash !== intent.requestHash || existing.keyRequestedByUserId !== (options.operator?.actorId ?? userId))
            throw new ParentAuditError('Run idempotency key belongs to another Site run', 409)
          if (!existing.auditId) throw new ParentAuditError('The previous run has no admitted execution.', 409)
          throw new RunAdmissionReplay(existing.id, existing.auditId, existing.selections.map(item => item.outcomeId).sort(), existing.executionSpec)
        }
      }

      // A Product has one foreground/manual Review at a time. This lives
      // in the serializable creation boundary so repeated clicks and
      // concurrent transports resume the same Review without spending a
      // second credit or enqueueing duplicate work. A recorded repair may
      // independently recheck its source while that source finishes collecting.
      // Other manual work and Watch leases retain their admission boundaries.
      const activeManualReview = projectId && !isWatchReview
        ? await tx.audit.findFirst({
            where: {
              projectId,
              ...(recordedRepair ? { id: { not: options.parentId } } : {}),
              status: { notIn: ['COMPLETED', 'FAILED'] },
              OR: [{ recheckTrigger: null }, { recheckTrigger: 'MANUAL' }],
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, status: true, parentId: true },
          })
        : null
      if (activeManualReview) {
        if (options.verificationAttemptId || options.reuseActiveManual === false) {
          throw new ParentAuditError(
            'Another Site check is still running. Try Verify again when it finishes.',
            409,
          )
        }
        return packageAudit(tx, { ...activeManualReview, reused: true })
      }

      if (await deployAllowanceReached(tx, user, options.runRequestAdmission?.source)) {
        throw new ParentAuditError('The Pro deploy check allowance is used for this billing period. Weekly monitoring continues.', 429)
      }

      if (
        !options.skipUsageCount &&
        !hasUnlimitedScans(user) &&
        !isAdminUser(user)
      ) {
        const limit = policy.scanLimit ?? -1
        if (!isUnlimitedScanLimit(limit)) {
          const pending = await tx.audit.count({
            where: {
              userId: user.id,
              skipUsageCount: false,
              status: { notIn: ['COMPLETED', 'FAILED'] },
            },
          })

          // Revoked paid subscriptions are treated as FREE for hard gates.
          const gateUser =
            user.plan !== 'FREE' && hasRevokedSubscriptionStatus(user.subscriptionStatus)
              ? { ...user, plan: 'FREE' as const }
              : user

          const gate = await wouldBlockNewCheckWithCredits({ ...gateUser, plan: policy.plan, auditsLimit: policy.scanLimit ?? -1 }, pending)
          if (!gate.allowed) {
            throw new AuditLimitError(
              gate.code === 'TOKEN_LIMIT' ? 'TOKEN_LIMIT' : 'UPGRADE_REQUIRED',
              {
                action:
                  gate.action === 'buy_credits' || gate.action === 'upgrade'
                    ? gate.action
                    : undefined,
                message: gate.error,
                renewalAt: user.usagePeriodEnd,
              }
            )
          }
        }
      }

      const access = await admitScanAccess(tx, { projectId, userId, targetUrl: url,
        explicit: options.scanAccess, useProject: options.useProjectScanAccess, allowRemovedForCleanup: cleanup })
      let admittedSpec = executionSpec
      let admittedOutcomeIds: string[] | undefined
      let requestContext = options.runRequestAdmission?.context
      if (monitoringSite && options.runRequestAdmission) {
        // Setup may have created or retargeted the generated default after
        // preparation. Freeze its current binding with the Site still locked.
        const automatic = await readGeneratedAvailability(tx, monitoringSite)
        const prior = automatic && executionSpec.outcomes.find(outcome => outcome.id === automatic.snapshot.id)
        if (automatic && canonicalIntent(prior) !== canonicalIntent(automatic.snapshot)) {
          if (options.preservePreparedScope) throw new SiteRunRefusal('This run’s admitted scope cannot be reproduced with the current configuration. Start a new check with its current scope.', 409, 'RETRY_SCOPE_CHANGED')
          const outcomes = prior ? executionSpec.outcomes.map(outcome => outcome.id === prior.id ? automatic.snapshot : outcome)
            : [...executionSpec.outcomes, automatic.snapshot]
          const authorizations = outcomes.map(({ id }) => {
            const revision = id === automatic.snapshot.id ? automatic.authorizationRevision : admittedOutcomeAuthorization(requestContext, id)
            if (revision === null) throw new ParentAuditError('Outcome authorization changed before admission. Run it again.', 409)
            return { id, authorizationRevision: revision }
          })
          admittedSpec = { ...executionSpec, outcomes }
          admittedOutcomeIds = outcomes.map(({ id }) => id).sort()
          requestContext = { ...requestContext as Prisma.InputJsonObject, outcomeAuthorization: snapshotOutcomeAuthorization(authorizations) }
        }
      }
      data.scanAccessEncrypted = access.config ? encryptScanAccess(access.config) : null
      // Freeze only the order for ordinary journey reviews. The owner's free
      // text stays in Site memory and never changes a comparison's scope.
      const usesJourneyPriority = admittedSpec.environment === 'production' && !options.verificationAttemptId &&
        (admittedSpec.scope === 'SITE' || admittedSpec.scope === 'CATEGORY' && admittedSpec.category?.area === 'conversion')
      const journeyPriority = usesJourneyPriority ? ownerJourneyPriority(journeyFocus, productIntelligence) : undefined
      const observed = projectId && journeyPriority?.length === 0 && access.intent.kind === 'public'
        ? (await loadObservedSiteContext(tx, { projectId, userId, pageUrl: url, now: new Date(), journey: true })).journey : null
      data.executionSpec = { ...admittedSpec, reviewDepth, scanAccess: access.intent } as Prisma.InputJsonValue
      if (access.config) data.isPublic = false
      const created = await tx.audit.create({
        data: { ...data, projectId, planAtAdmission: user.plan, journeyReviewIncluded: true,
          journeyPriority: observed ? [journeyPriorityForFocus(observed.focus)] : journeyPriority,
          ...(observed ? { verificationReceipts: { create: { targetKey: JOURNEY_FOCUS_ADMISSION,
            pageUrl: url, source: 'SYSTEM', status: 'COMPLETED', detail: observed } } } : {}),
        },
        select: { id: true, parentId: true },
      })
      if (options.runRequestAdmission) {
        if (options.runRequestAdmission.projectId !== projectId || options.runRequestAdmission.requestedByUserId !== (options.operator?.actorId ?? userId))
          throw new ParentAuditError('Run admission does not match this Site owner', 400)
        if (executionSpec.fixtureSetup) {
          const setup = executionSpec.fixtureSetup
          const admitted = await tx.outcomeFixture.updateMany({ where: { id: setup.id, projectId: projectId!,
            version: setup.version, enabled: true }, data: { authorizedAt: null, lastDryRunVersion: null,
            lastDryRunAt: null, lastDryRunResult: Prisma.DbNull } })
          if (admitted.count !== 1) throw new ParentAuditError('Signup configuration changed before admission. Run it again.', 409)
        }
        await tx.runRequest.create({ data: { ...options.runRequestAdmission, auditId: created.id,
          ...(admittedOutcomeIds ? { legacyOutcomeId: admittedOutcomeIds[0], selections: { create: admittedOutcomeIds.map(outcomeId => ({ outcomeId })) } } : {}),
          context: watchTargetRevision > 1 ? { ...requestContext as Prisma.InputJsonObject, watchTargetRevision } : requestContext,
          executionSpec: data.executionSpec } })
      }
      if (options.verificationAttemptId) {
        await tx.improvementAttempt.update({
          where: { id: options.verificationAttemptId },
          data: { verificationAuditId: created.id },
        })
      }
      return packageAudit(tx, {
        id: created.id, status: 'QUEUED' as const, reused: false, parentId: created.parentId, admittedOutcomeIds,
      })
    })
  } else {
    const admit = previewRetry ? productTransaction : executionTransaction
    audit = await admit(async (tx) => {
      const ownedSite = await lockAnonymousCheckSite(tx, visitorKey, url)
      if (previewRetry) {
        if (!visitorKey || !ownedSite || ownedSite.claimedProjectId) throw new ParentAuditError('This check is unavailable for a browser retry.', 409)
        const root = await tx.audit.findFirst({ where: { ...publicPreviewRoot, id: options.parentId, url,
          status: { in: ['COMPLETED', 'FAILED'] } },
          select: { id: true, status: true, previewArchive: { select: { observations: true } } } })
        if (!root) throw new ParentAuditError('This check is unavailable for a browser retry.', 409)
        const prior = await tx.audit.findFirst({ where: { ...privatePublicPreview, url, parentId: root.id,
          executionSpec: publicPreviewRetrySpecWhere }, select: { id: true, status: true, parentId: true } })
        if (ownedSite.primaryAuditId !== root.id && (!prior || ownedSite.primaryAuditId !== prior.id))
          throw new ParentAuditError('This website has a newer check. Refresh to see it.', 409)
        if (prior) return packageAudit(tx, { ...prior, reused: true })
        if (root.status === 'COMPLETED' && !hasPublicPageFailure(root.previewArchive
          ? previewObservations.parse(root.previewArchive.observations)
          : await readPublicPreviewObservations(tx, { auditId: root.id, pageUrl: url }))) {
          throw new ParentAuditError('This check has no recorded page failure to recheck.', 409)
        }
      }
      // Someone already saved this browser's board for the website. Leave that
      // claim on the account and continue as a new visitor with a new board.
      if (!previewRetry && ownedSite?.claimedProjectId) {
        visitorKey = await rotateVisitorKey()
      }
      if (!previewRetry) {
        // Another request may have admitted this check during DNS validation.
        const retained = await reusableAnonymousCheck(tx, ownedSite, url)
        if (retained) return retained
        const anonCheck = await checkAnonymousAuditAllowed()
        if (!anonCheck.allowed) throw new AuditLimitError(anonCheck.code ?? 'AUTH_REQUIRED', {
          action: anonCheck.action ?? 'signup', message: anonCheck.error, anonymousLimit: 'visitor',
        })
      }
      await assertPreviewCapacity(tx)
      if (!previewRetry && options.clientId) {
        try {
          await enforceAnonymousIpSoftCeiling(options.clientId)
        } catch (error) {
          if (!(error instanceof RateLimitError) || error instanceof RateLimitUnavailableError) throw error
          throw new AuditLimitError('AUTH_REQUIRED', {
            action: 'signup', message: ANONYMOUS_CHECK_LIMIT_COPY.network, anonymousLimit: 'network',
          })
        }
      }

      const created = await tx.audit.create({
        data: { ...data, ...((isAnonTeaser || previewRetry) && executionSpec.scope === 'SITE'
          ? { anonymousClaimExpiresAt: anonymousClaimExpiry(), previewArchiveAfter: new Date() } : {}) },
        select: { id: true, parentId: true },
      })
      return packageAudit(tx, {
        id: created.id, status: 'QUEUED' as const, reused: false, parentId: created.parentId,
      })
    })
  }

  return continueAdmittedAudit(audit, !userId && (!options.parentId || Boolean(options.retryParent)))
}
