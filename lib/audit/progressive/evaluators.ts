import { admittedCheckVersions } from './check-execution'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { readDiagnosticSources } from '@/lib/sites/domain/verification-source'
import { runAllChecks } from '../checks'
import { runPerformanceChecks, runInpChecks } from '../checks/performance'
import { runMobileChecks } from '../checks/mobile'
import { canonicalProductHost } from '../product-intelligence'
import { hasCurrentPageSpeedLabMeasurement, PAGESPEED_LAB_UNAVAILABLE, PAGESPEED_PUBLIC_SIGN_IN_REDIRECT } from '../performance-measurement'
import { runSecurityHeaderChecks, SECURITY_HEADER_LIMITATION, SECURITY_HEADER_WITHHELD_LIMITATION } from '../checks/security-headers'
import { recordCheckObservations, recordInpObservation } from '../checks/observations'
import { runConsoleChecks, consoleObservations } from '../checks/console'
import { readScreenshotSnapshot, captureArtifactSchema, httpArtifactSchema, hasSettledPageSpeedEvidence, readSettledPageSpeedEvidence,
  resourceArtifactSchema, readSitemapAssessments } from './snapshots'
import { serializeArtifact, readArtifact, taskInputSchema, TaskFailure } from './contracts'
import { checkArtifactSchema, commitFindings, commitCheckReceipt, flagSchema } from './results'
import type { TaskContext, TaskHandler } from './registry'
import { runSearchWorkflow, priorSearchPolicyBaseline, recordSearchVerifiers, combineSearchReceipts } from '../search/workflow'
import { runGoogleSearchForAudit } from '../search/google'
import { readRecordedSearchReceipt, searchReceiptSchema, type SitemapAssessment } from '../search/contracts'
import { hasUncoveredSearchObservations } from '../search/completeness'
import { searchFindings } from '../search/registry'
import { collectSearchEvidence, missingDocument, qualifyRecordedSiteResources } from '../search/collect'
import { SEARCH_CHECK_DEFINITIONS } from '../search/registry'
import { CHECK_MODULES } from '@/lib/audit/checks/definitions'
import { keyboardEvidenceSchema } from '../browser/keyboard-probe'
import { runKeyboardChecks } from '../checks/keyboard'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { PUBLIC_BROWSER_SIGN_IN_LIMITATION, PUBLIC_LAB_SIGN_IN_LIMITATION } from '@/lib/marketing/copy/page-evidence'
import { readExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { suppressFlagsForPageRole } from '../suppression'
import { evaluateSearchIsolated } from './cpu'
import { executionWrite } from '../execution-ownership'
import { scopeCheckEvidence, summarizeCheckAssertions, uncollectedCheckAssertions, UNCOLLECTED_CHECK_LIMITATION } from '../checks/receipt'
import { capturedPageLinks, checkPublicLinks, missingPublicLinkEvidence, originalPublicLinkContexts } from '../checks/public-links'
import { runInteractionChecks, type InteractionEvidence } from '../checks/interaction'
import { loadingDelayObservation, MOBILE_LOADING_DELAY_MS, mobileLoadingDelayFlag } from '../checks/loading-evidence'
import { applyMotionObservation, motionObservationSchema } from '../checks/motion-evidence'
import { cruxArtifactSchema, fieldInpLimitation, fieldInpMatches } from '../crux-api'
import { assessPageResponse } from '../checks/page-response'
import { isBotInterstitialDocument, isPublicSignInRedirect, PUBLIC_SIGN_IN_REDIRECT } from '../browser/page-capture'
import { renderedDocumentForSearch, renderedResponseHeadersForSearch } from '../browser/document-evidence'
import { capturedHeadMetadata } from '../checks/head-metadata'
import { usesPublicPreview } from '../checks/preview-contract'
import { capturedSectionLinks, capturedSectionScope } from '../checks/section-links'
import { capturedPublicPageSignals } from '../browser/public-page-signals'
import { nativeHttpCollection } from '../native-http-evidence'
import { readBrowserEvidence, readBrowserPageCheckEvidence } from './browser-evidence'
import { originalDestinationContexts, destinationContext, DESTINATION_VERIFICATION_RULE } from '../checks/destination-evidence'
import { actionDestinations, MAX_ACTION_DESTINATIONS } from '../checks/auth-checkout'
import { recordedMatchingContexts } from '../recorded-targets'
import { collectResourceTransportEvidence } from '../resource-transport-collection'
import { networkEngagementObservations } from '../checks/network-engagement'

function collectedDependencies(context: TaskContext, kind: string) {
  return [...context.dependencies.values()].filter(item => item.workKind === kind &&
    (item.workState === 'COMPLETED' || hasSettledPageSpeedEvidence(item)))
}
function dependency(context: TaskContext, kind: string) {
  return collectedDependencies(context, kind)[0]
}
export function browserEvidence(context: TaskContext) {
  return readBrowserEvidence(context.dependencies.values())?.data ?? null
}
export function httpEvidence(context: TaskContext) {
  const value = dependency(context, 'http')
  return value?.workResult ? httpArtifactSchema.parse(readArtifact(value.workResult, 'http').data) : null
}
export function captureEvidence(context: TaskContext) {
  const value = dependency(context, 'captures')
  return value?.workResult ? captureArtifactSchema.parse(readArtifact(value.workResult, 'captures').data) : null
}
export function speedEvidence(context: TaskContext) {
  return readSettledPageSpeedEvidence(context.dependencies.values())
}

export const searchArtifactSchema = z.object({ receipt: searchReceiptSchema, flags: z.array(flagSchema).max(500) }).strict()
const googleArtifactSchema = z.object({ receipts: z.array(searchReceiptSchema).max(24), flags: z.array(flagSchema).max(500) }).strict()

export const evaluatorHandlers: TaskHandler[] = [
  { kind: 'check', replay: 'read_only', timeoutMs: 12_000,
    validateResult: artifact => { checkArtifactSchema.parse(artifact.data) },
    async commit(context, artifact, tx) {
      const result = checkArtifactSchema.parse(artifact.data)
      await commitCheckReceipt(context, result.receipt, tx, result.receipt.module === 'network' ? ':phase:page_load' :
        context.input.device ? ':device:' + context.input.device : '')
      await commitFindings(context, artifact, tx)
    },
    async evaluate(context) {
      const checkModule = context.input.module, definition = checkModule ? CHECK_MODULES[checkModule] : null
      if (!checkModule || !definition || checkModule === 'search') throw new TaskFailure('CHECK_NOT_REGISTERED', false)
      const spec = readExecutionSpec(context.audit.executionSpec)
      const evidenceScope = spec?.category ? { area: spec.category.area, allowedCheckIds: Object.keys(spec.checks) } : undefined
      const checkVersions = admittedCheckVersions(context.audit.executionSpec, checkModule)
      const selected = Object.entries(checkVersions)
      if (!selected.length) throw new TaskFailure('CHECK_NOT_ADMITTED', false)
      const publicPreview = checkModule === 'og-image' && usesPublicPreview(checkVersions)
      const inpOnly = checkModule === 'performance' && context.input.device === 'mobile'
      const directField = inpOnly && spec?.fieldCollection === 'crux-v1'
      const sourceKind = checkModule === 'keyboard' ? 'keyboard' : definition.input === 'http' || publicPreview || checkModule === 'security-headers' ? 'http'
        : directField ? 'crux' : checkModule === 'performance' || checkModule === 'mobile' ? 'pagespeed' : 'browser'
      const { source: browserSource, desktopDiverted, mobileDiverted } = readBrowserPageCheckEvidence(context.dependencies.values())
      const browser = browserSource?.data ?? null, response = httpEvidence(context), speed = speedEvidence(context)
      const speedDevice = checkModule === 'mobile' || context.input.device === 'mobile' ? 'mobile' : 'desktop'
      const sourceTask = dependency(context, sourceKind)
      const visitorResult = directField && sourceTask?.workResult ? cruxArtifactSchema.parse(readArtifact(sourceTask.workResult, 'crux').data) : null
      const visitorMeasurement = visitorResult?.measurement
      const visitorMatches = !visitorMeasurement || fieldInpMatches(context.input.pageUrl, visitorMeasurement)
      const labRedirected = sourceKind === 'pagespeed' && !speed?.[speedDevice] && sourceTask?.workErrorCode === PAGESPEED_PUBLIC_SIGN_IN_REDIRECT
      const nativeHttp = nativeHttpCollection(context.replayHttpEvidence)
      const metadata = definition.input === 'http' ? response?.metadata : browser?.metadata
      const snapshot = browser ? readScreenshotSnapshot(browser.snapshot) : null
      const head = ['metadata', 'og-image', 'slop'].includes(checkModule) ? capturedHeadMetadata(snapshot) : undefined
      const sectionScope = checkModule === 'seo' ? capturedSectionScope(snapshot) : undefined
      const publicSignals = ['trust', 'measurement'].includes(checkModule) && !metadata ? capturedPublicPageSignals(snapshot) : undefined
      const resourceTransport = checkModule === 'security'
        ? await collectResourceTransportEvidence(context.input.pageUrl, metadata ?? null, response?.document, context.deadline) : undefined
      const actionRepair = checkModule === 'auth-checkout' && spec?.verificationTarget?.kind === 'DIAGNOSTIC'
      const actionSources = actionRepair && context.audit.projectId ? await readDiagnosticSources(prisma, spec, context.audit.projectId) : []
      const actionContexts = actionRepair ? originalDestinationContexts(actionSources, context.input.pageUrl, DESTINATION_VERIFICATION_RULE) : undefined
      const actionInventory = checkModule === 'auth-checkout' ? capturedPageLinks(snapshot, metadata ?? null, { requireLabels: true }) : undefined
      const actionUrl = snapshot?.desktopFinalUrl ?? context.input.pageUrl
      const actionCandidates = actionInventory && !actionRepair
        ? actionDestinations(actionUrl, actionInventory, nativeHttp.options.legacyActionInventory) : []
      const retainedActionContexts = actionCandidates.length > MAX_ACTION_DESTINATIONS && context.audit.projectId ? await recordedMatchingContexts({
        projectId: context.audit.projectId, environment: spec?.environment ?? 'production', excludeAuditId: context.audit.id,
        verificationRule: DESTINATION_VERIFICATION_RULE,
      }, new Set(actionCandidates.map(candidate => destinationContext(actionUrl, candidate.url)))) : undefined
      let flags: import('../flag-types').DeterministicFlag[], assertions: import('../checks/assertion').CheckAssertion[] = []
      let applicable = true, complete: boolean | undefined, limitation: string | undefined
      let collectedAt: string | undefined
      let collectedDestinations = false
      let pageResponseInterrupted = false
      let pageUrl = context.input.pageUrl
      const publicLinks = checkModule === 'seo' && spec?.verificationTarget?.kind === 'DIAGNOSTIC' && spec.verificationTarget.checkId.split('::page:')[0] === 'broken-internal-links'
      if (publicLinks) {
        const inventory = capturedPageLinks(snapshot, metadata ?? null)
        pageUrl = context.input.pageUrl
        // A capture without a link list has no destination to judge. Do not fetch or invent a broken link.
        if (!inventory) {
          const missing = missingPublicLinkEvidence()
          flags = missing.flags; assertions = missing.assertions; complete = missing.complete; limitation = missing.limitation
        } else {
          const sources = context.audit.projectId ? await readDiagnosticSources(prisma, spec, context.audit.projectId) : []
          const contexts = originalPublicLinkContexts(sources, pageUrl)
          const checked = await checkPublicLinks(pageUrl, inventory, context.deadline, nativeHttp.options.openDestination,
            contexts.length ? contexts : undefined)
          flags = checked.flags; assertions = checked.assertions; complete = checked.complete; limitation = checked.limitation
          collectedAt = nativeHttp.options.collectedAt(); collectedDestinations = true
        }
      } else if (checkModule === 'page-response') {
        const checked = assessPageResponse(pageUrl, response?.document)
        flags = checked.flags; assertions = checked.assertions; complete = checked.complete
        limitation = checked.limitation; collectedAt = checked.collectedAt
        pageResponseInterrupted = checked.interrupted
      } else if (checkModule === 'network') {
        const observed = networkEngagementObservations({ pageUrl, evidence: snapshot?.engagement,
          failures: snapshot?.networkFailures?.filter(failure => failure.engagementPhase === 'page_load') ?? [],
          probe: snapshot?.formProbe, expected: !snapshot?.engagement || spec?.scope === 'DIAGNOSTIC' })
        ;({ flags, assertions, applicable, complete, limitation } = observed)
      } else if (checkModule === 'console') {
        flags = runConsoleChecks(snapshot?.consoleErrors ?? [], snapshot?.consoleCoverage)
        assertions = consoleObservations(snapshot?.consoleCoverage)
        complete = assertions.every(assertion => assertion.complete === true)
        limitation = snapshot
          ? 'Console inspection covers recorded desktop and mobile page-load windows. Later actions and unavailable captures remain outside this evidence.'
          : 'Console collection was not captured. Page-load errors remain unknown.'
      } else if (checkModule === 'keyboard') {
        const task = dependency(context, 'keyboard')
        if (!task?.workResult) {
          flags = []
          const unknown = 'Keyboard navigation was not collected. This behavior remains unknown.'
          assertions = [
            { key: 'focus-styles', name: 'Focus indicators', expected: 'The recorded controls have an observable focus outline or style change', observed: unknown, passed: false, complete: false },
            { key: 'keyboard-exit', name: 'Keyboard navigation exit', expected: 'Tab can leave the recorded controls without an unresolved cycle', observed: unknown, passed: false, complete: false },
            { key: 'tab-sequence', name: 'Recorded keyboard order', expected: 'The exercised Tab sequence has no positive-tabindex backward jump', observed: unknown, passed: false, complete: false },
          ]
          applicable = true
          complete = false
        } else {
          const evidence = keyboardEvidenceSchema.parse(readArtifact(task.workResult, 'keyboard').data)
          const checked = runKeyboardChecks(evidence)
          flags = checked.flags; assertions = checked.assertions
          applicable = evidence.candidateCount > 0 || (evidence.interactionCount ?? 0) > 0; complete = evidence.complete; pageUrl = evidence.scope?.pageUrl ?? evidence.pageUrl
          const copy = SITE_ACTION_COPY.execution.keyboard
          const opened = evidence.interactions?.filter(item => item.openedBy !== 'none').length ?? 0
          limitation = [`${evidence.steps.length} page controls exercised.`,
            ...(evidence.interactionCount ? [`${opened} of ${evidence.interactionCount} declared popup states opened for inspection.`] : []), copy.reasons[evidence.reason as keyof typeof copy.reasons] ?? copy.incomplete,
            ...evidence.limitations.map(key => copy.limitations[key as keyof typeof copy.limitations]).filter(Boolean), copy.scope].join(' ')
        }
      } else if (checkModule === 'interaction') {
        const motion = dependency(context, 'motion')
        let interaction: InteractionEvidence | null = snapshot ? { ...snapshot.captureMetrics,
          desktopLoadExperience: snapshot.desktopLoadExperience ?? snapshot.captureMetrics?.desktopLoadExperience } : null
        if (motion?.workResult) interaction = applyMotionObservation(interaction ?? {}, motionObservationSchema.parse(readArtifact(motion.workResult, 'motion').data))
        flags = runInteractionChecks(interaction, assertion => assertions.push(assertion))
        const admitted = scopeCheckEvidence({ module: checkModule, flags, assertions, scope: evidenceScope })
        flags = admitted.flags; assertions = admitted.assertions
        complete = assertions.filter(assertion => assertion.disposition !== 'observed').every(assertion => assertion.complete === true)
        limitation = 'Recorded mobile loading and reduced-motion observations, plus available desktop loading windows. Unavailable or unmatched source conditions cannot certify recovery.'
      } else if (checkModule === 'mobile-ux-quality' && spec?.verificationTarget?.kind === 'DIAGNOSTIC' && spec.verificationTarget.checkId.split('::page:')[0] === 'mobile-load-delay-content') {
        const window = snapshot?.captureMetrics?.loadExperience
        if (!window || window.device !== 'mobile') {
          flags = []
          assertions = [{ key: 'mobile-loading-delay', name: 'Mobile loading delay', expected: 'Recorded mobile evidence supports this observation',
            observed: 'Mobile loading was not collected. The delay remains unknown.', passed: false, complete: false }]
          complete = false
        } else {
          const flag = mobileLoadingDelayFlag(window)
          flags = flag ? [flag] : []
          assertions = [loadingDelayObservation(window, MOBILE_LOADING_DELAY_MS, 'mobile-loading-delay', true)]
          complete = assertions[0].complete === true
        }
        limitation = 'This targeted execution evaluates the recorded mobile loading window. Other mobile layout responsibilities remain separate.'
      } else if (checkModule === 'performance' || checkModule === 'mobile') {
        const device = checkModule === 'mobile' || inpOnly ? 'mobile' : 'desktop'
        const recorded = speed?.[device]
        const measurement = recorded?.strategy === device ? recorded : null
        // Lab assertions belong to the admitted check IDs. The field result
        // has no repair assertion and stays with its independent evaluator.
        assertions = inpOnly ? [recordInpObservation(directField ? null : measurement, visitorMatches ? visitorMeasurement : undefined,
          directField ? fieldInpLimitation(visitorMatches ? visitorResult?.status : 'invalid_response') : undefined)]
          : recordCheckObservations(checkModule, { url: pageUrl, metadata: null,
            desktop: device === 'desktop' ? measurement : null, mobile: device === 'mobile' ? measurement : null })
        const currentLab = !inpOnly && measurement !== null && hasCurrentPageSpeedLabMeasurement(measurement, pageUrl)
        flags = []
        if (inpOnly && assertions[0].complete) flags = runInpChecks(directField ? null : measurement, visitorMeasurement)
        if (measurement && currentLab) {
          flags = device === 'mobile' ? runMobileChecks(measurement, pageUrl) : runPerformanceChecks(measurement, null, pageUrl)
        }
        const scope = inpOnly ? evidenceScope : evidenceScope && { allowedCheckIds: evidenceScope.allowedCheckIds }
        const admitted = scopeCheckEvidence({ module: checkModule, flags, assertions, scope })
        flags = admitted.flags; assertions = admitted.assertions
        complete = (inpOnly || currentLab) && assertions.length > 0 && assertions.every(assertion => assertion.complete === true)
        if (!complete) limitation = labRedirected ? PUBLIC_LAB_SIGN_IN_LIMITATION : inpOnly ? assertions[0]?.observed : measurement && !currentLab ? PAGESPEED_LAB_UNAVAILABLE
          : 'PageSpeed did not provide all required performance measurements. Missing measurements remain unknown.'
      } else if (checkModule === 'security-headers') {
        const document = response?.document
        // Judge only the requested Site's response. Keep headers already received
        // if the body read fails, but exclude responses that supply no full document.
        const withheld = Boolean(document?.status && (document.url !== pageUrl ||
          canonicalProductHost(document.finalUrl) !== canonicalProductHost(pageUrl) ||
          document.status < 200 || document.status >= 300 || [204, 205, 206].includes(document.status) ||
          document.reason === 'public_access_challenge' || document.reason === PUBLIC_SIGN_IN_REDIRECT ||
          isBotInterstitialDocument({ body: document.body ?? '', headers: document.headers, status: document.status }) ||
          isPublicSignInRedirect({ requestedUrl: context.input.pageUrl, finalUrl: document.finalUrl, status: document.status, body: document.body ?? '' })))
        if (!document?.status || withheld) {
          flags = []
          assertions = recordCheckObservations(checkModule, { url: pageUrl, metadata: null, headers: null, desktop: null, mobile: null })
          complete = false
          limitation = withheld ? SECURITY_HEADER_WITHHELD_LIMITATION : SECURITY_HEADER_LIMITATION
        } else {
          flags = runSecurityHeaderChecks(document.finalUrl, document.headers)
          assertions = recordCheckObservations(checkModule, { url: document.finalUrl,
            metadata: null, headers: document.headers, desktop: null, mobile: null })
          complete = assertions.every(assertion => assertion.complete !== false)
          if (!complete) limitation = SECURITY_HEADER_LIMITATION
        }
      } else {
        // A completed capture can omit parsed metadata or browser metrics. Record that gap.
        const observedUrl = definition.input === 'http' || publicPreview ? context.input.pageUrl : snapshot?.desktopFinalUrl ?? context.input.pageUrl
        const checked = await runAllChecks(observedUrl, metadata ?? null, null, null, snapshot?.consoleErrors ?? [], undefined,
          snapshot?.captureMetrics, response?.document.headers ?? snapshot?.responseHeaders, snapshot?.axeViolations, true, [checkModule], {
            deadline: context.deadline, destinations: { ...nativeHttp.options, originalContexts: actionContexts?.length ? actionContexts : undefined,
              retainedContexts: retainedActionContexts }, head, sectionScope,
            publicTrustSignals: publicSignals?.signals, publicTrustScope: publicSignals?.scope, publicTrustCopy: publicSignals?.copy,
            sectionLinks: checkModule === 'seo' ? capturedSectionLinks(snapshot, metadata ?? null, sectionScope) : undefined,
            pageLinks: actionInventory,
            publicDocument: response?.document, publicPreview: response?.publicPreview, checkVersions, resourceTransport, renderedCopy: snapshot?.renderedCopy,
            tracking: snapshot?.tracking,
            renderedCopyScope: snapshot?.renderedCopyScope, accessibilityEvidence: snapshot?.accessibilityEvidence, mobileAccessibility: snapshot?.mobileAccessibility, renderedScope: snapshot?.renderedScope,
            ...evidenceScope })
        if (checked.failedModules.length) throw new TaskFailure('CHECK_EVALUATION_INTERRUPTED', true, undefined, true)
        if (checked.executions.length !== 1 || checked.executions[0].module !== checkModule) throw new TaskFailure('EVALUATOR_NOT_REGISTERED', false)
        flags = checked.flags
        assertions = checked.executions[0]?.assertions ?? []
        applicable = checked.executions[0]?.applicable === true
        complete = checked.executions[0]?.complete
        limitation = checked.executions[0]?.limitation
        collectedAt = checked.executions[0]?.collectedAt
      }
      flags = suppressFlagsForPageRole(flags, context.input.role)
        .map(flag => ({ ...flag, pageUrl }))
      const source = sourceKind === 'browser' ? browserSource : sourceTask?.workResult ? readArtifact(sourceTask.workResult, sourceKind) : null
      // A missing collector result is the observation. Do not publish findings or a collection time for it.
      if (!source) {
        flags = []
        assertions = uncollectedCheckAssertions(assertions)
        complete = false
        applicable = true
        const keyboardReachedSignIn = sourceKind === 'keyboard' && [...context.dependencies.values()].some(task =>
          task.workKind === 'keyboard' && task.workState === 'BLOCKED' && task.workErrorCode === 'PAGE_' + PUBLIC_SIGN_IN_REDIRECT.toUpperCase())
        limitation = keyboardReachedSignIn ? PUBLIC_BROWSER_SIGN_IN_LIMITATION : UNCOLLECTED_CHECK_LIMITATION
      }
      if (sourceKind === 'browser' && (desktopDiverted || mobileDiverted)) {
        complete = false
        applicable = true
        const device = desktopDiverted && mobileDiverted ? 'Desktop and mobile captures' : desktopDiverted ? 'The desktop capture' : 'The mobile capture'
        limitation = device + ' reached sign-in. Browser evidence for the requested page is incomplete.'
      }
      const summary = summarizeCheckAssertions({ passed: flags.length === 0, complete, assertions })
      complete = summary.complete
      const evidenceCollectedAt = source ? [source.collectedAt, ...(collectedAt ? [collectedAt] : [])]
        .sort((left, right) => Date.parse(left) - Date.parse(right))[0] : undefined
      return serializeArtifact('check', checkArtifactSchema.parse({ flags, httpEvidence: nativeHttp.snapshot(),
        ...(pageResponseInterrupted && evidenceCollectedAt ? { pageResponseInterrupted: true } : {}), receipt: {
        kind: 'site-module-check', version: 1, module: checkModule, passed: summary.passed, applicable, pageUrl, assertions,
        ...(complete !== undefined ? { complete, limitation } : {}),
        ...(evidenceCollectedAt ? { execution: { auditId: context.audit.id, taskId: context.task.id, checkVersion: definition.version, checkVersions: Object.fromEntries(selected),
          source: labRedirected || collectedDestinations || definition.input === 'http' ? 'http' : checkModule === 'console' ? 'browser-console' : checkModule === 'keyboard' ? 'keyboard' : ['measurement', 'network'].includes(checkModule) ? 'browser-network' : ['security', 'security-headers', 'auth-checkout', 'og-image'].includes(checkModule) ? 'http' : directField ? 'crux' : checkModule === 'performance' ? `pagespeed-${speedDevice}`
            : checkModule === 'mobile' ? 'pagespeed-mobile' : checkModule === 'accessibility' ? 'browser-accessibility' : 'rendered-dom',
          collectedAt: evidenceCollectedAt } } : {}),
      } }))
    },
  },
  { kind: 'search', replay: 'read_only', timeoutMs: 35_000,
    validateResult: artifact => { searchArtifactSchema.parse(artifact.data) },
    async commit(context, artifact, tx) {
      const { receipt } = searchArtifactSchema.parse(artifact.data)
      const receiptModule = !context.input.module || context.input.module === 'summary' ? 'search' : context.input.module
      if (context.input.module !== 'summary') {
        const targetKey = 'module:' + receiptModule
        const scope = { targetKey, auditId: context.audit.id, pageUrl: context.input.pageUrl }
        if (!readRecordedSearchReceipt({ ...scope, detail: receipt })) throw new TaskFailure('SEARCH_RECEIPT_SCOPE_MISMATCH', false)
        const stored = await tx.auditVerificationReceipt.upsert({
          where: { auditId_targetKey_scopeKey: { auditId: context.audit.id, targetKey, scopeKey: 'page:' + receipt.pageUrl } },
          create: { taskId: context.task.id, auditId: context.audit.id, targetKey, scopeKey: 'page:' + receipt.pageUrl,
            pageUrl: receipt.pageUrl, source: 'SEARCH', status: 'COMPLETED', detail: receipt as Prisma.InputJsonValue,
            evidenceReference: { auditId: context.audit.id, taskId: context.task.id, module: receiptModule, pageUrl: receipt.pageUrl } },
          update: {}, select: { detail: true },
        })
        const recorded = readRecordedSearchReceipt({ ...scope, detail: stored.detail })
        if (!recorded) throw new TaskFailure('SEARCH_RECEIPT_SCOPE_MISMATCH', false)
        await recordSearchVerifiers(recorded, tx)
      }
      await commitFindings(context, artifact, tx)
    },
    async evaluate(context) {
      if (context.input.module === 'summary') {
        const results = [...context.dependencies.values()].flatMap(task => {
          if (task.workState !== 'COMPLETED' || !task.workResult) return []
          const { module } = taskInputSchema.parse(task.workInput)
          const { receipt } = searchArtifactSchema.parse(readArtifact(task.workResult, 'search').data)
          const recorded = readRecordedSearchReceipt({ targetKey: 'module:' + (module ?? 'search'),
            auditId: context.audit.id, pageUrl: context.input.pageUrl, detail: receipt })
          return recorded ? [recorded] : []
        })
        const receipt = combineSearchReceipts({ auditId: context.audit.id, pageUrl: context.input.pageUrl,
          receipts: results, expected: context.task.workDependencies.length })
        return serializeArtifact('search', { receipt, flags: searchFindings(results.flatMap(result => result.observations)) })
      }
      const evaluator = context.input.module?.replace(/^search-/, '')
      if (evaluator && !SEARCH_CHECK_DEFINITIONS.some(definition => definition.id === 'search.' + evaluator))
        throw new TaskFailure('SEARCH_EVALUATOR_NOT_REGISTERED', false)
      const response = httpEvidence(context), browser = browserEvidence(context), snapshot = browser ? readScreenshotSnapshot(browser.snapshot) : null
      const resourceTask = dependency(context, 'search-resources')
      const origin = new URL(context.input.pageUrl).origin
      const cache = new Map()
      let sitemapAssessments: SitemapAssessment[] | undefined
      if (resourceTask?.workResult) {
        const artifact = readArtifact(resourceTask.workResult, 'search-resources')
        const resources = resourceArtifactSchema.parse(artifact.data)
        if (evaluator === 'discovery') sitemapAssessments = readSitemapAssessments(resources,
          resourceTask.sitemapCheckpoint, artifact.collectedAt, resourceTask.workGeneration)
        cache.set(origin, !evaluator || ['indexing', 'discovery'].includes(evaluator)
          ? qualifyRecordedSiteResources(origin, resources) : Promise.resolve(resources))
      } else cache.set(origin, Promise.resolve({
        robots: missingDocument(new URL('/robots.txt', origin).href, 'resource_collection_incomplete'),
        sitemaps: [], sitemapUrls: [], complete: false, declaredSitemaps: [],
      }))
      const rendered = renderedDocumentForSearch(snapshot)
      const renderedHeaders = renderedResponseHeadersForSearch(snapshot)
      const input = { collectorVersion: 2 as const, auditId: context.audit.id, pageUrl: context.input.pageUrl,
        original: response?.document, renderedHtml: rendered.renderedHtml,
        renderedSearchSnapshot: rendered.renderedSearchSnapshot,
        renderedSignInRedirect: snapshot?.publicSignInRedirect,
        renderedCollectedAt: dependency(context, 'browser')?.workResult ? readArtifact(dependency(context, 'browser')!.workResult, 'browser').collectedAt : undefined,
        renderedComplete: rendered.renderedComplete, headers: renderedHeaders, renderedResponseScoped: renderedHeaders !== undefined,
        finalUrl: snapshot?.desktopFinalUrl, status: snapshot?.desktopHttpStatus, deadline: context.deadline, cache,
        renderedPrivate: Boolean(context.audit.scanAccessEncrypted), collectCanonicalTargets: !evaluator || evaluator === 'canonical',
        collectRedirectRobots: !evaluator || evaluator === 'crawl' }
      if (!evaluator) {
        const result = await runSearchWorkflow({ ...input,
          evaluate: (evidence, previous) => evaluateSearchIsolated(evidence, previous, context.deadline) })
        return serializeArtifact('search', searchArtifactSchema.parse({ receipt: result.receipt, flags: result.findings }))
      }
      const evidence = await collectSearchEvidence(input)
      const previous = await priorSearchPolicyBaseline(context.audit, evidence, evaluator)
      const parserEvidence = sitemapAssessments ? { ...evidence, sitemaps: [], sitemapAssessments } : evidence
      const observations = await evaluateSearchIsolated(parserEvidence, previous, context.deadline, [evaluator])
      const complete = !hasUncoveredSearchObservations([{ auditId: context.audit.id, observations }]) &&
        (!['indexing', 'discovery'].includes(evaluator) || evidence.sitemapsComplete)
      const result = { receipt: searchReceiptSchema.parse({ kind: 'search-checks', version: 1, auditId: context.audit.id,
        pageUrl: context.input.pageUrl, collectedAt: evidence.collectedAt, complete, observations }), findings: searchFindings(observations) }
      return serializeArtifact('search', searchArtifactSchema.parse({ receipt: result.receipt, flags: result.findings }))
    },
  },
  { kind: 'google', replay: 'read_only', timeoutMs: 35_000,
    validateResult: artifact => { googleArtifactSchema.parse(artifact.data) }, commit: commitFindings,
    async evaluate(context) {
      const local = dependency(context, 'search')
      const receipt = local?.workResult ? searchArtifactSchema.parse(readArtifact(local.workResult, 'search').data).receipt : undefined
      const result = await runGoogleSearchForAudit({ auditId: context.audit.id, userId: context.audit.userId,
        pages: [{ url: context.input.pageUrl, local: receipt }], deadline: context.deadline,
        sections: context.input.module === 'google-performance' ? ['analytics'] : ['index'],
        receiptModule: context.input.module === 'google-performance' ? 'search-google-performance' : 'search-google-index',
        requireConfiguredEvidence: readExecutionSpec(context.audit.executionSpec)?.scope === 'DIAGNOSTIC',
        deferTransient: true })
      const interruption = result.receipts.flatMap(item => item.observations).find(item => ['PROVIDER_UNAVAILABLE', 'PROVIDER_QUOTA'].includes(item.reason))
      if (interruption) {
        await executionWrite(tx => tx.auditPipelineEvent.create({ data: { auditId: context.audit.id, executionId: context.task.id,
          traceId: context.audit.id, attempt: context.task.workAttempts, stage: 'checking', event: 'provider_attempt_observed', status: 'partial',
          detail: { version: 1, receipts: result.receipts as Prisma.InputJsonValue } } }))
        throw new TaskFailure(interruption.reason, true, result.retryAfterMs || (interruption.reason === 'PROVIDER_QUOTA' ? 60_000 : undefined))
      }
      return serializeArtifact('google', googleArtifactSchema.parse({ receipts: result.receipts,
        flags: result.receipts.flatMap(item => searchFindings(item.observations)) }))
    },
  },
]
