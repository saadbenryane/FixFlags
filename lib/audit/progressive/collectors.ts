import { RENDERED_HTML_LIMIT } from '../browser/rendered-html'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { executionTransaction } from '../execution-ownership'
import { captureScreenshots } from '../screenshot'
import { mergeRuntimeHeadMetadata, trimMetadataForStorage } from '../metadata'
import { collectDocument, collectSiteResources, missingDocument } from '../search/collect'
import { resolveAuditScanAccess } from '../scan-access-store'
import { fetchPageSpeedData, toStoredPageSpeedResult, PAGESPEED_TASK_TIMEOUT_MS } from '../pagespeed'
import { collectFieldInp, cruxArtifactSchema } from '../crux-api'
import { DESKTOP_VIEWPORT, MOBILE_VIEWPORT } from '../viewports'
import { httpArtifactSchema, browserArtifactSchema, captureArtifactSchema, speedArtifactSchema, resourceArtifactSchema, resourceCollectionSchema,
  screenshotSnapshotSchema, sitemapCheckpointSchema } from './snapshots'
import { SITEMAP_SYNTAX_VERSION, type SitemapAssessment } from '../search/contracts'
import type { MetadataFailure } from './snapshots'
import { MAX_TASKS_PER_AUDIT, serializeArtifact, readArtifact, TaskFailure, taskInputSchema } from './contracts'
import type { TaskContext, TaskHandler } from './registry'
import { parseMetadataIsolated, parseHttpNavigationIsolated } from './cpu'
import { ExecutionOwnershipLost } from '../execution-ownership'
import { getAuditBrowser } from '../screenshot'
import { createAuditPage, PAGE_TIMEOUT_MS } from '../browser/page-session'
import { DESKTOP_CAPTURE_PROFILE, MOBILE_CAPTURE_PROFILE } from '../browser/capture-profile'
import { collectKeyboardEvidence, keyboardEvidenceSchema } from '../browser/keyboard-probe'
import { readExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { motionObservationSchema, motionRequested } from '../checks/motion-evidence'
import { collectReducedMotionWindow } from '../browser/motion-observation'
import { captureAccessKey, captureProfileKey } from '../browser/observation-scope'
import type { MetadataMode } from '../metadata'
import { observeCapturedTechnologies } from '../technology-capture'
import { persistTechnologyObservations } from '../technology-profile'
import { capturedPagePreview } from '../checks/page-preview'
import { readPublicPagePreview } from '../checks/public-page-preview'
import { corridorEvidenceSource } from '../checks/corridor-contract'
import { usesPublicPreview } from '../checks/preview-contract'
import { capturedHeadMetadata } from '../checks/head-metadata'
import { browserCollectionRequirements, httpCollectionRequirements } from './collection-requirements'
import { PAGE_COLLECTION_UNAVAILABLE, PUBLIC_LAB_SIGN_IN_LIMITATION } from '@/lib/marketing/copy/page-evidence'
import { PAGESPEED_PUBLIC_SIGN_IN_REDIRECT, publicLabRedirectsToSignIn } from '../performance-measurement'
import { dedupeConsoleErrors } from '../console-evidence'
import { hasRecordedDesktopCollection, hasRecordedDesktopSignIn } from './browser-evidence'
import { observedSiteName, SITE_NAME_OBSERVATION } from '../checks/site-name-observation'
import { displayDestination } from '../checks/destination-evidence'
import { trackingRequestKey } from '../tracking/identity'
import { isObservedPageCaptureFailure, isPublicSignInRedirect, PUBLIC_SIGN_IN_REDIRECT } from '../browser/page-capture'
import { isSuccessfulPublicGetStatus } from '../http-evidence'

/** Parsing enriches an already collected document. A bounded local retry can
 * replace a crashed parser without repeating its HTTP or browser observation.
 * Its phase must finish before the collector loses publication authority. */
const METADATA_PUBLICATION_RESERVE_MS = 2_000
async function collectMetadata(html: string, url: string, publicationDeadline: number, mode: MetadataMode = 'crawler') {
  const deadline = publicationDeadline - METADATA_PUBLICATION_RESERVE_MS
  for (let attempts = 1; ; attempts++) {
    try { return { metadata: await parseMetadataIsolated(html, url, deadline, mode) } }
    catch (error) {
      if (attempts < 2 && error instanceof TaskFailure && error.crash && error.retryable && Date.now() < deadline) continue
      const metadataFailure: MetadataFailure = { code: error instanceof TaskFailure ? error.code : 'METADATA_PARSE_FAILED', attempts }
      return { metadata: null, metadataFailure }
    }
  }
}

/** Browser and capture tasks can insert the same page together. The committed row wins. */
async function openAuditPage(auditId: string, pageUrl: string, position: number, role: string) {
  const where = { auditId_normalizedUrl: { auditId, normalizedUrl: pageUrl } }
  const create = { auditId, url: pageUrl, normalizedUrl: pageUrl, position, role, status: 'CAPTURING' as const }
  try {
    return await executionTransaction(tx => tx.auditPage.upsert({ where, create, update: {} }))
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const existing = await prisma.auditPage.findUnique({ where })
    if (!existing) throw error
    return existing
  }
}

function requestedConsoleWindow(spec: ReturnType<typeof readExecutionSpec>, pageUrl: string) {
  return spec?.consoleObservationScopes?.find(scope => new URL(scope.pageUrl).href === pageUrl)?.minimumMs ?? spec?.consoleObservationMs ?? 0
}

async function collectionConsumers(context: TaskContext) {
  const consumers = context.task.targetKey?.startsWith('task:')
    ? await prisma.auditExecutionTask.findMany({ where: { auditId: context.audit.id,
      workDependencies: { has: context.task.targetKey.slice(5) } },
      select: { workKind: true, workInput: true }, take: MAX_TASKS_PER_AUDIT + 1 }) : []
  if (consumers.length > MAX_TASKS_PER_AUDIT) throw new TaskFailure('TASK_GRAPH_LIMIT', false)
  return consumers
}

export const collectionHandlers: TaskHandler[] = [
  { kind: 'motion', replay: 'read_only', timeoutMs: 45_000,
    validateResult: artifact => { motionObservationSchema.parse(artifact.data) },
    async evaluate(context) {
      const browser = [...context.dependencies.values()].find(task => task.workKind === 'browser' && task.workState === 'COMPLETED')
      const captured = browser?.workResult ? browserArtifactSchema.parse(readArtifact(browser.workResult, 'browser').data) : null
      const before = captured?.snapshot.motionWindow
      if (!before) {
        const pageUrl = context.input.pageUrl
        const unavailable = { version: 1 as const, pageUrl, reduced: false, targets: [], complete: false, windowMs: 0, observedMs: 0, restricted: false, contentVisible: false }
        return serializeArtifact('motion', motionObservationSchema.parse({ version: 1,
          scope: { pageUrl, finalUrl: pageUrl, profile: captureProfileKey(MOBILE_CAPTURE_PROFILE), access: captureAccessKey(null, pageUrl) },
          before: unavailable, after: unavailable }))
      }
      const access = await resolveAuditScanAccess(context.audit.id)
      const after = await collectReducedMotionWindow(await getAuditBrowser(), context.input.pageUrl, { deadline: context.deadline, scanAccess: access })
      return serializeArtifact('motion', motionObservationSchema.parse({ version: 1,
        scope: { pageUrl: context.input.pageUrl, finalUrl: before.pageUrl, profile: captureProfileKey(MOBILE_CAPTURE_PROFILE), access: captureAccessKey(access, context.input.pageUrl) }, before, after }))
    },
  },
  { kind: 'keyboard', replay: 'read_only', timeoutMs: 30_000,
    validateResult: artifact => { keyboardEvidenceSchema.parse(artifact.data) },
    async evaluate(context) {
      const scanAccess = await resolveAuditScanAccess(context.audit.id)
      if (!context.input.primary && !scanAccess && hasRecordedDesktopSignIn(context.dependencies.values(), context.input.pageUrl))
        throw new TaskFailure('PAGE_' + PUBLIC_SIGN_IN_REDIRECT.toUpperCase(), false)
      let refused = 0
      const session = await createAuditPage(await getAuditBrowser(), context.input.pageUrl, {
        profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true, readOnlyInteractions: true, requirePublicLanding: true, deadline: context.deadline,
        scanAccess,
        onSafetyRefusal: () => { refused++ },
      })
      try {
        const evidence = await collectKeyboardEvidence(session.page, Math.min(context.deadline, Date.now() + 8000), { refusalCount: () => refused })
        return serializeArtifact('keyboard', keyboardEvidenceSchema.parse(evidence))
      } finally { session.disposeNetwork(); await session.page.context().close() }
    },
  },
  { kind: 'search-resources', replay: 'read_only', timeoutMs: 30_000,
    validateResult: artifact => { resourceCollectionSchema.parse(artifact.data) },
    async commit(context, artifact, tx) {
      const { sitemapAssessments, ...resources } = artifact.data
      if (sitemapAssessments === undefined) return
      const detail = sitemapCheckpointSchema.parse({ kind: 'sitemap-assessments', version: 1, detectorVersion: SITEMAP_SYNTAX_VERSION,
        generation: context.task.workGeneration, collectedAt: artifact.collectedAt, assessments: sitemapAssessments })
      // The same settlement commits the parse facts and the original resource artifact.
      // Older workers can still read its original shape.
      await tx.auditExecutionTask.update({ where: { id: context.task.id }, data: { detail }, select: { id: true } })
      return { ...artifact, data: resources }
    },
    async evaluate(context) {
      const origin = new URL(context.input.pageUrl).origin
      const robotsTask = [...context.dependencies.values()].find(task => task.workKind === 'search-resources' && task.workState === 'COMPLETED')
      const robots = robotsTask?.workResult ? resourceArtifactSchema.parse(readArtifact(robotsTask.workResult, 'search-resources').data).robots : undefined
      const sitemapAssessments: SitemapAssessment[] = []
      const resources = context.input.module === 'robots'
        ? { robots: await collectDocument(new URL('/robots.txt', origin).toString(), context.deadline, 512_000),
          sitemaps: [], sitemapUrls: [], complete: false, declaredSitemaps: [] }
        : { ...await collectSiteResources(origin, context.deadline,
          robots ?? missingDocument(new URL('/robots.txt', origin).toString(), 'resource_collection_incomplete'),
          assessment => sitemapAssessments.push(assessment)), sitemapAssessments }
      return serializeArtifact('search-resources', resourceCollectionSchema.parse(resources))
    },
  },
  { kind: 'http', replay: 'read_only', timeoutMs: 12_000,
    validateResult: artifact => { httpArtifactSchema.parse(artifact.data) },
    async evaluate(context) {
      // This collector observes only public responses. Credentialed captures remain isolated.
      // A document that never arrives is still the observation. Dependent checks
      // record that gap. Retrying the task would hide it until recovery ends.
      const document = await collectDocument(context.input.pageUrl, context.deadline)
      const checks = readExecutionSpec(context.audit.executionSpec)?.checks
      const publicPreview = corridorEvidenceSource(checks) === 'http' || usesPublicPreview(checks)
        ? readPublicPagePreview(document) : undefined
      let metadata: Awaited<ReturnType<typeof collectMetadata>> = { metadata: null }
      let navigation: Awaited<ReturnType<typeof parseHttpNavigationIsolated>> | undefined
      if (document.status !== null && isSuccessfulPublicGetStatus(document.status) && document.complete && document.body &&
        /(?:text\/html|application\/xhtml\+xml)/i.test(document.headers['content-type'] ?? '')) {
        const consumers = await collectionConsumers(context)
        if (httpCollectionRequirements(consumers).collectMetadata)
          metadata = await collectMetadata(document.body, document.finalUrl, context.deadline)
        if (!metadata.metadata && consumers.some(consumer => consumer.workKind === 'discovery')) {
          try { navigation = await parseHttpNavigationIsolated(document.body, document.finalUrl, context.deadline - METADATA_PUBLICATION_RESERVE_MS) }
          catch (error) {
            if (error instanceof ExecutionOwnershipLost) throw error
            // Unavailable navigation remains unknown, without repeating the GET.
          }
        }
      }
      return serializeArtifact('http', httpArtifactSchema.parse({ document, ...metadata, ...(navigation ? { navigation } : {}),
        ...(publicPreview ? { publicPreview } : {}) }))
    },
  },
  { kind: 'browser', replay: 'read_only', timeoutMs: (audit, input) => Math.max(90_000,
    (input.device ? 1 : 2) * (PAGE_TIMEOUT_MS + requestedConsoleWindow(readExecutionSpec(audit.executionSpec), input.pageUrl) + 5_000)),
    validateResult: artifact => { browserArtifactSchema.parse(artifact.data) },
    async evaluate(context) {
      const pageUrl = new URL(context.input.pageUrl).toString()
      const page = await openAuditPage(context.audit.id, pageUrl, context.input.position, context.input.role)
      const access = await resolveAuditScanAccess(context.audit.id)
      const spec = readExecutionSpec(context.audit.executionSpec)
      const consoleObservationMs = requestedConsoleWindow(spec, pageUrl)
      const consumers = await collectionConsumers(context)
      const requirements = browserCollectionRequirements(consumers, spec?.checks)
      const mobile = context.input.device === 'mobile'
      // DOM and semantics have no private-storage dependency. Media has its own
      // checkpoint and recovery window, so an upload outage cannot erase this input.
      const captured = await captureScreenshots(pageUrl, context.audit.id,
        `p${context.input.position}-g${context.task.workGeneration}`, { runFlow: false, scanAccess: access, deadline: context.deadline,
          collectOriginalDocument: false, captureMedia: false, consoleObservationMs, captureMotion: motionRequested(spec), deferMotionComparison: true,
          ...requirements, device: context.input.device, consoleIdentityKey: context.input.consoleIdentityKey,
          collectTracking: !mobile && consumers.some(consumer => consumer.workKind === 'check' &&
            taskInputSchema.safeParse(consumer.workInput).data?.module === 'measurement'),
          collectEngagement: !mobile && spec?.engagementCollection === 'split-v1' && consumers.some(consumer =>
            consumer.workKind === 'check' && taskInputSchema.safeParse(consumer.workInput).data?.module === 'network') })
      const htmlWithinBudget = captured.desktopHtml && Buffer.byteLength(captured.desktopHtml) <= RENDERED_HTML_LIMIT
      const { desktopFinalUrl, desktopHttpStatus, renderedSearchSnapshot } = captured
      const sections = renderedSearchSnapshot?.finalUrl === desktopFinalUrl ? renderedSearchSnapshot?.sections : undefined
      const signIn = !access && desktopFinalUrl && desktopHttpStatus != null && isPublicSignInRedirect({
        requestedUrl: pageUrl, finalUrl: desktopFinalUrl, status: desktopHttpStatus, body: captured.desktopHtml,
        fragments: sections ? [sections.metadata.html, sections.text.html] : undefined,
      })
      const snapshot = { ...captured, ...(signIn ? { publicSignInRedirect: true as const } : {}) }
      const parsed = htmlWithinBudget && !signIn ? await collectMetadata(captured.desktopHtml!, desktopFinalUrl ?? pageUrl, context.deadline, 'rendered') : { metadata: null }
      const head = capturedHeadMetadata(snapshot)
      const metadata = parsed.metadata ? mergeRuntimeHeadMetadata(parsed.metadata, head?.metadata, captured.renderedCopy) : null
      // Each native observation owns its evidence. Failure to serialize whole
      // HTML cannot discard a completed head, copy, console or Accessibility read.
      const desktopObserved = captured.desktopHtml || captured.desktopHtmlTruncated || captured.runtimeHeadScope ||
        captured.renderedSearchSnapshot || captured.renderedCopyScope || captured.publicTrustSignals?.scope ||
        captured.accessibilityEvidence?.scope || captured.consoleCoverage?.desktop.complete || captured.engagement?.requests.length || hasRecordedDesktopCollection(captured, pageUrl)
      if ((!mobile && !metadata && !desktopObserved ||
        mobile && captured.captureFailures?.some(failure => failure.device === 'mobile')) &&
        !captured.captureFailures?.some(failure => (!context.input.device || failure.device === context.input.device) &&
          isObservedPageCaptureFailure(failure.code)))
        throw new TaskFailure('BROWSER_COLLECTION_INTERRUPTED', true, undefined, true)
      // Secret-bearing original/rendered HTML never enters the durable public collector snapshot.
      delete snapshot.flowResult
      if (snapshot.engagement) {
        const probe = snapshot.formProbe
        if (probe) snapshot.formProbe = { ...probe, url: displayDestination(probe.url), requestKey: trackingRequestKey(probe.url, probe.method) }
      }
      if (metadata) delete snapshot.renderedCopy // Parsed metadata owns this observation when available.
      return serializeArtifact('browser', browserArtifactSchema.parse({ pageId: page.id, ...parsed, metadata,
        preview: corridorEvidenceSource(spec?.checks) === 'rendered-dom' ? capturedPagePreview(snapshot) : undefined,
        ...(context.input.primary && !mobile ? { technologies: observeCapturedTechnologies(snapshot) } : {}),
        snapshot: { ...snapshot, desktopBase64: null, mobileBase64: null,
          ...(!htmlWithinBudget ? { desktopHtml: null } : {}),
          ...(access ? { desktopHtml: null, originalDocument: undefined } : {}) } }))
    },
    async commit(context, artifact, tx) {
      const { pageId, metadata, snapshot, technologies } = browserArtifactSchema.parse(artifact.data)
      // The artifact and its legacy summary commit under the same audit fence.
      // Read only console facts from the already committed peer, not its HTML.
      const peers = await tx.$queryRaw<Array<{ errors: unknown }>>`
        SELECT "workResult"#>'{data,snapshot,consoleErrors}' AS errors FROM audit_execution_tasks
        WHERE "auditId" = ${context.audit.id} AND "pageUrl" = ${context.input.pageUrl}
          AND "workKind" = 'browser' AND "workState" = 'COMPLETED' AND "status" = 'COMPLETED'
          AND "workResult"#>'{data,snapshot,publicSignInRedirect}' IS DISTINCT FROM 'true'::jsonb
          AND "workResult"#>'{data,snapshot,desktopHttpStatus}' IS DISTINCT FROM '206'::jsonb
          AND "id" <> ${context.task.id} LIMIT ${MAX_TASKS_PER_AUDIT + 1}`
      if (peers.length > MAX_TASKS_PER_AUDIT) throw new TaskFailure('EXECUTION_TASK_LIMIT', false)
      const consoleErrors = dedupeConsoleErrors([...(snapshot.publicSignInRedirect ? [] : snapshot.consoleErrors),
        ...peers.flatMap(peer => screenshotSnapshotSchema.shape.consoleErrors.parse(peer.errors))]).slice(0, 500)
      const desktop = context.input.device !== 'mobile'
      const collected = Boolean(metadata) || hasRecordedDesktopCollection(snapshot, context.input.pageUrl)
      if (desktop && context.input.primary) {
        const spec = readExecutionSpec(context.audit.executionSpec)
        const { pageUrl } = context.input
        const identity = spec?.scope === 'SITE' && spec.environment === 'production' && !spec.verificationTarget &&
          spec.scanAccess?.kind === 'public' && spec.targetUrl === pageUrl ? observedSiteName(pageUrl, snapshot) : undefined
        if (identity) {
          const auditId = context.audit.id
          await tx.auditVerificationReceipt.upsert({
            where: { auditId_targetKey_scopeKey: { auditId, targetKey: SITE_NAME_OBSERVATION, scopeKey: 'product' } },
            create: { auditId, taskId: context.task.id, pageUrl, targetKey: SITE_NAME_OBSERVATION, source: 'EXECUTION',
              status: 'COMPLETED', executionGeneration: context.task.workGeneration,
              detail: { version: 1, ...identity } },
            update: {},
          })
        }
      }
      await tx.auditPage.update({ where: { id: pageId }, data: {
        consoleErrors: consoleErrors as Prisma.InputJsonValue,
        ...(desktop ? { status: collected ? 'CHECKING' : 'FAILED', title: metadata?.title,
          ...(collected ? { ...(metadata ? { htmlMetadata: trimMetadataForStorage(metadata) as never } : {}), failureCode: null, failureMessage: null }
            : { failureCode: 'BROWSER_SCOPE_UNAVAILABLE', failureMessage: PAGE_COLLECTION_UNAVAILABLE }) } : {}),
      } })
      if (context.input.primary) await tx.audit.update({ where: { id: context.audit.id }, data: {
        consoleErrors: consoleErrors as Prisma.InputJsonValue,
        ...(desktop && metadata ? { htmlMetadata: trimMetadataForStorage(metadata) as never } : {}),
      } })
      if (context.input.primary && technologies) await persistTechnologyObservations(context.audit.id,
        technologies.detections, technologies.status, technologies.detectorVersion, undefined, { tx, scope: technologies.scope })
    },
  },
  { kind: 'captures', replay: 'read_only', timeoutMs: 90_000,
    validateResult: artifact => { captureArtifactSchema.parse(artifact.data) },
    async evaluate(context) {
      const pageUrl = new URL(context.input.pageUrl).toString()
      const page = await openAuditPage(context.audit.id, pageUrl, context.input.position, context.input.role)
      const captured = await captureScreenshots(pageUrl, context.audit.id,
        `capture-p${context.input.position}-g${context.task.workGeneration}`, {
          runFlow: false, scanAccess: await resolveAuditScanAccess(context.audit.id), deadline: context.deadline,
          collectOriginalDocument: false, mediaOnly: true,
        })
      await executionTransaction(async tx => {
        for (const capture of [
          { device: 'DESKTOP' as const, url: captured.desktopUrl, viewport: DESKTOP_VIEWPORT },
          { device: 'MOBILE' as const, url: captured.mobileUrl, viewport: MOBILE_VIEWPORT },
        ]) if (capture.url) {
          const exists = await tx.screenshot.findFirst({ where: { auditId: context.audit.id, pageId: page.id,
            device: capture.device, url: capture.url }, select: { id: true } })
          if (!exists) await tx.screenshot.create({ data: { auditId: context.audit.id, pageId: page.id,
            device: capture.device, url: capture.url, width: capture.viewport.width, height: capture.viewport.height } })
        }
      })
      const snapshot = { ...captured }; delete snapshot.flowResult
      return serializeArtifact('captures', captureArtifactSchema.parse({ pageId: page.id,
        snapshot: { ...snapshot, desktopBase64: null, mobileBase64: null, desktopHtml: null } }))
    },
  },
  { kind: 'crux', replay: 'read_only', timeoutMs: 15_000,
    validateResult: artifact => { cruxArtifactSchema.parse(artifact.data) },
    async evaluate(context) {
      const spec = readExecutionSpec(context.audit.executionSpec)
      if (spec?.fieldCollection !== 'crux-v1') throw new TaskFailure('CRUX_NOT_ADMITTED', false)
      const result = spec.scanAccess && spec.scanAccess.kind !== 'public' ? { status: 'not_eligible', requests: 0 }
        : await collectFieldInp(context.input.pageUrl, { apiKey: process.env.CRUX_API_KEY, signal: context.signal })
      return serializeArtifact('crux', cruxArtifactSchema.parse(result))
    },
  },
  { kind: 'pagespeed', replay: 'read_only', timeoutMs: PAGESPEED_TASK_TIMEOUT_MS,
    validateResult: artifact => { speedArtifactSchema.parse(artifact.data) },
    async commit(context, artifact, tx) {
      if (!context.input.primary) return
      const result = speedArtifactSchema.parse(artifact.data)
      const audit = await tx.audit.findUniqueOrThrow({ where: { id: context.audit.id }, select: { performanceData: true } })
      const prior = audit.performanceData && typeof audit.performanceData === 'object' && !Array.isArray(audit.performanceData) ? audit.performanceData : {}
      const device = context.input.device ?? 'desktop', measurement = result[device]
      await tx.audit.update({ where: { id: context.audit.id }, data: {
        performanceData: { ...prior, [device]: measurement ? toStoredPageSpeedResult(measurement) : null,
          [device + 'Error']: result[`${device}Error`] ?? null } as never,
      } })
    },
    async evaluate(context) {
      const device = context.input.device ?? 'desktop'
      const http = [...context.dependencies.values()].find(task => task.workKind === 'http' && task.workState === 'COMPLETED')
      if (http?.workResult) {
        const { document } = httpArtifactSchema.parse(readArtifact(http.workResult, 'http').data)
        if (publicLabRedirectsToSignIn(context.input.pageUrl, document)) {
          const artifact = serializeArtifact('pagespeed', speedArtifactSchema.parse({ desktop: null, mobile: null,
            [`${device}Error`]: PUBLIC_LAB_SIGN_IN_LIMITATION }))
          throw new TaskFailure(PAGESPEED_PUBLIC_SIGN_IN_REDIRECT, false, undefined, false, { ...artifact, collectedAt: document.collectedAt })
        }
      }
      const { diagnostics, ...result } = await fetchPageSpeedData(context.input.pageUrl, context.signal,
        { fresh: true, strategies: [device], singleAttempt: true })
      // The worker owns the task deadline and its cancellation reason.
      context.signal?.throwIfAborted()
      const failure = result[`${device}Failure`]
      // Keep only normalized facts, not the provider's multi-megabyte trace.
      if (result.desktop) result.desktop = { ...result.desktop, raw: {} }
      if (result.mobile) result.mobile = { ...result.mobile, raw: {} }
      const artifact = serializeArtifact('pagespeed', speedArtifactSchema.parse(result))
      if (failure) {
        await executionTransaction(tx => tx.auditPipelineEvent.create({ data: { auditId: context.audit.id,
          executionId: context.task.id, traceId: context.audit.id, attempt: context.task.workAttempts,
          stage: 'checking', event: 'provider_attempt_observed', status: 'partial',
          detail: { version: 1, device, failure, ...(diagnostics?.[device] ? { diagnostic: diagnostics[device] } : {}) } } }))
        throw new TaskFailure(failure.code, failure.retryable, failure.retryAfterMs ?? (failure.code === 'PROVIDER_QUOTA' ? 60_000 : undefined), false,
          result.desktop || result.mobile ? artifact : undefined)
      }
      return artifact
    },
  },
]
