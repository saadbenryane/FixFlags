import { CHECK_REGISTRY } from '../../check-registry'
import { ACCESSIBILITY_VERIFICATION_RULE } from '../../checks/accessibility-rules'
import { FAVICON_HREF_VERSION } from '../../checks/favicon-declaration'
import { TASK_QUEUES, queueForTask } from '../queues'
import { readBrowserEvidence } from '../browser-evidence'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Worker as ParserWorker } from 'node:worker_threads'
import { chromium, type Route } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { requestSiteRun } from '@/lib/sites/application/run-requests'
import { createAndEnqueueAudit } from '@/lib/audit/create-audit'
import * as auditUsage from '@/lib/audit/usage'
import { PUBLIC_PREVIEW_RETRY_STARTED, publicPreviewEventKey } from '@/lib/analytics/public-preview-event'
import { loadSiteFirstValueFunnel } from '@/lib/analytics/site-first-value-funnel'
import { resolveSiteAccess } from '@/lib/sites/access'
import { loadSiteResultsGate } from '@/lib/sites/application/results-gate'
import { readSitePreview } from '@/lib/sites/results-gate-contract'
import { buildExecutionSpec } from '@/lib/sites/application/execution-spec'
import { retryAudit } from '@/lib/audit/retry-audit'
import { getOwnedRun } from '@/lib/sites/application/run-queries'
import { loadSiteHome } from '@/lib/sites/application/queries'
import { loadSiteSummaries } from '@/lib/sites/application/list-sites'
import { SECTION_LINK_VERIFICATION_RULE } from '@/lib/audit/checks/section-links'
import { authorizeOutcomeFixture, listOutcomeFixtures } from '@/lib/sites/application/outcome-fixtures'
import { startWorker } from '@/lib/queue/worker'
import { getAuditQueue, getAuditTaskQueue } from '@/lib/queue/client'
import { clearWorkerHeartbeat, readWorkerHeartbeat, touchWorkerHeartbeat } from '@/lib/queue/worker-heartbeat'
import { getAuditBrowser, getBrowserDiagnostics, closeBrowser, captureScreenshots } from '@/lib/audit/screenshot'
import { encryptSecret } from '@/lib/security/crypto'
import { reconcileTasks, dispatchReadyTasks, persistTaskPlan } from '../engine'
import { initialTaskPlan, pageTaskPlan } from '../graph'
import { searchArtifactSchema } from '../evaluators'
import { searchVerifierSchema, searchReceiptSchema } from '@/lib/audit/search/contracts'
import { readArtifact, serializeArtifact, taskInputSchema, taskKindSchema } from '../contracts'
import { executionWrite, withExecutionOwnership, ExecutionOwnershipLost } from '@/lib/audit/execution-ownership'
import { SEARCH_LOCAL_MODULES } from '@/lib/audit/search/definitions'
import * as cpu from '../cpu'
import * as pageSessions from '@/lib/audit/browser/page-session'
import { applyJourneyRouteGuards } from '@/lib/audit/browser/journey-safety'
import { recordSiteFlagFix } from '@/lib/sites/application/flag-verification'
import { checkVerifierSchema, scopedAssertionForTarget } from '@/lib/audit/checks/verification'
import { classifyTrackingEndpoint } from '@/lib/audit/tracking/endpoints'
import { MAX_TRACKING_REQUESTS } from '@/lib/audit/tracking/contracts'
import { loadTechnologyProfile } from '@/lib/audit/technology-profile'
import { projectCheckResults } from '@/lib/sites/check-results'
import { setProjectWatch } from '@/lib/sites/application/monitoring-settings'
import { ensureDefaultMonitoring } from '@/lib/sites/application/default-monitoring'
import { updateOwnedSiteIdentity } from '@/lib/sites/application/settings-commands'
import { listSiteOutcomes, loadSiteOutcomeDetail } from '@/lib/sites/application/outcome-queries'
import { confirmPageAvailability } from '@/lib/sites/application/outcome-commands'
import { productTransaction } from '@/lib/billing/product-transaction'
import { ensureSiteForAudit, loadSiteRecord } from '@/lib/sites/ensure-site'
import { loadMonitoringHistory } from '@/lib/sites/application/monitoring-history'
import { classifyWatchResult, notifyWatchRegression, retryPendingWatchNotifications } from '@/lib/audit/project-watch'
import { fetchPageSpeedData } from '@/lib/audit/pagespeed'
import { runInpChecks, runPerformanceChecks } from '@/lib/audit/checks/performance'
import { runMobileChecks } from '@/lib/audit/checks/mobile'
import { persistControlledNativeSource } from './controlled-native-source'
import { mergeSupportingObservations, readSupportingObservations } from '../../flag-observations'
import { materializeAttentionForAudit } from '@/lib/improvements/service'
import { hasRecordedRecoveryEvidence } from '@/lib/audit/recovery-evidence'
import { probeFormValidation } from '@/lib/audit/flow/form-probes'
import { checkFormValidation } from '@/lib/audit/checks/form-validation'
import { DESKTOP_CAPTURE_PROFILE } from '@/lib/audit/browser/capture-profile'
import { runSecurityHeaderChecks } from '@/lib/audit/checks/security-headers'
import { collectDocument } from '@/lib/audit/search/collect'
import { requestScheduledSiteRun } from '@/lib/sites/application/scheduled-runs'
import { watchRecordedPage } from '@/lib/sites/application/outcome-commands'
import { loadPageWatchActivation } from '@/lib/analytics/page-watch-activation'
import { getFlagDiffSummary } from '@/lib/audit/diff-flags'
import { loadCompletedTaskOutcome } from '@/lib/audit/task-contracts'
import { readExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { FLAG_COMPARISON_TARGET, type FlagDiffSummary } from '@/lib/audit/flag-comparison'
import { parseMetadataFromHtml } from '@/lib/audit/metadata'
import { RESOURCE_TRANSPORT_CONTEXT } from '@/lib/audit/resource-transport'
import { loadSiteFlags, loadSiteRecommendations, loadSiteResolvedFlags } from '@/lib/sites/flags'
import { outcomeMonitoringDiff } from '@/lib/sites/application/outcome-monitoring'
import { runConsoleChecks } from '@/lib/audit/checks/console'
import { consoleObservationMinimum } from '@/lib/audit/console-evidence'
import { runAllChecks } from '@/lib/audit/checks'
import { executeSiteCommand } from '@/lib/sites/application/commands'
import { loadSiteFlagDetail } from '@/lib/sites/flags'
import { loadSiteFlagCopyTask } from '@/lib/sites/application/flag-copy-task'
import { PRIMARY_ACTION_VERIFICATION_RULE, PRIMARY_ACTION_CHECKS } from '@/lib/audit/flow/primary-action-evidence'
import { createAuditPage } from '@/lib/audit/browser/page-session'
import { runJourneyTemplate } from '@/lib/audit/journey/run-template'
import { persistJourneyResult } from '@/lib/audit/journey/run-journey-reviews'
import { outcomeArtifactNamespace } from '@/lib/integrity/artifact-namespace'
import { createOverlayInteractionRecorder } from '@/lib/audit/browser/overlay-interaction'
import { runFlowScan, type FlowScanResult } from '@/lib/audit/flow/run-flow-scan'
import { JOURNEY_FOCUS_OBSERVATION } from '@/lib/audit/flow/journey-focus-observation'
import { SITE_NAME_OBSERVATION } from '@/lib/audit/checks/site-name-observation'
import { runFlowChecks } from '@/lib/audit/checks/flow'
import { POST_CLICK_VERIFICATION_RULE } from '@/lib/audit/checks/flow-post-click'
import { Resend } from 'resend'
import { watchAlertDelivery } from '@/lib/audit/watch-notification'
import { watchEmailPayloadSchema } from '@/lib/email/watch-payload'
import { watchEmailProviderBody } from '@/lib/email/watch-delivery'
import { NextRequest } from 'next/server'
import { POST as handleMcpPost } from '@/app/api/mcp/route'
import { generateApiKey } from '@/lib/security/api-keys'
import { getAppUrl } from '@/lib/get-app-url'
import { MCP_PROTOCOL_VERSION, MCP_TOOLS } from '@/lib/mcp/tool-manifest'
import { repairBriefSchema } from '@/lib/sites/repair-brief-contract'
import { runSlowReplay } from '@/lib/audit/flow/slow-replay-probe'
import { runSlowReplayChecks } from '@/lib/audit/checks/slow-replay'
import { runInteractionChecks } from '@/lib/audit/checks/interaction'
import { runMobileUXQualityChecks } from '@/lib/audit/checks/mobile-ux-quality'
import { slowReplayResultSchema, SLOW_REPLAY_PROFILE } from '@/lib/audit/flow/slow-replay-contract'
import { OBSERVATION_TARGET, OBSERVATION_COHORT_TARGET } from '../observation-progress'
import { DISCOVERY_BATCH_SIZE, discoveryMemberSchema } from '../discovery'
import { publicLinkContext } from '@/lib/audit/checks/destination-evidence'
import { asReviewDepth, openCheckCeilingForDepth } from '@/lib/audit/review-depth'
import { recordedPageEvidence } from '../lifecycle'
import { MOTION_VERIFICATION_RULE, motionAssertions } from '@/lib/audit/checks/motion-evidence'
import { collectOverlayObservation } from '@/lib/audit/browser/overlay-observation'
import { runObservedOverlayChecks, overlayAssertions, OVERLAY_VERIFICATION_RULE, scopedOverlayResult } from '@/lib/audit/checks/overlay-evidence'
import { JOURNEY_VERIFICATION_RULE, nativeJourneyFlags } from '@/lib/audit/checks/journey-evidence'
import { collectMobileNavigation } from '@/lib/audit/flow/mobile-navigation'
import { mobileNavigationFlags, MOBILE_NAVIGATION_RULE } from '@/lib/audit/flow/mobile-navigation-evidence'
import { MOBILE_CAPTURE_PROFILE } from '@/lib/audit/browser/capture-profile'
import { captureProfileKey } from '@/lib/audit/browser/observation-scope'
import { auditPageObservation } from '@/lib/audit/browser/observation-scope'
import { persistProjectScanAccess } from '@/lib/audit/scan-access-store'
import { buildCoverageFacts } from '@/lib/sites/coverage'
import { probeUptime } from '@/lib/uptime/probe'
import { KEYBOARD_FOCUS_POLICY, keyboardEvidenceSchema } from '@/lib/audit/browser/keyboard-probe'
import { checkReceiptSchema } from '@/lib/audit/checks/receipt'
import { checkArtifactSchema } from '../results'
import { ENGAGEMENT_VERIFICATION_RULE } from '@/lib/audit/network-engagement-evidence'
import { browserArtifactSchema } from '../snapshots'
import type { CaptureMetrics } from '@/lib/audit/capture-metrics'
import * as nativeCaptureMetrics from '@/lib/audit/capture-metrics'
import * as screenshotStorage from '@/lib/storage/screenshots'
import * as integrityStorage from '@/lib/integrity/storage'
import { uploadScreenshot as uploadToS3 } from '@/lib/storage/r2'
import { StorageUploadError } from '@/lib/audit/pipeline-errors'
import { persistAuditRunCost } from '@/lib/billing/costs'
import { PAGESPEED_PUBLIC_SIGN_IN_REDIRECT } from '@/lib/audit/performance-measurement'
import { PUBLIC_LAB_SIGN_IN_LIMITATION } from '@/lib/marketing/copy/page-evidence'

const externalQueues = ['provider', 'pagespeed', 'google'] as const
async function pauseExternalQueues() { await Promise.all(externalQueues.map(resource => getAuditTaskQueue(resource).pause())) }
async function resumeExternalQueues() { await Promise.all(externalQueues.map(resource => getAuditTaskQueue(resource).resume())) }

const notificationBoundary = vi.hoisted(() => ({ provider: null as Resend | null }))
vi.mock('@/lib/email/client', () => ({ get resend() { return notificationBoundary.provider } }))

const run = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip

run('migrated progressive execution', () => {
  const suffix = randomUUID()
  const userId = 'execution-user-' + suffix
  const projectId = 'execution-project-' + suffix
  const origin = 'https://example.com'
  const destinationOrigin = 'https://example.net'
  let releaseResources!: () => void
  const resources = new Promise<void>(resolve => { releaseResources = resolve })
  const requests: string[] = []
  let focusRing: 'missing' | 'covered' | 'repaired' = 'missing'
  let componentKeyboard: 'failed' | 'partial' | 'closed' | 'covered' | 'healthy' = 'failed'
  let inputSizing: 'failed' | 'removed' | 'changed' | 'expanded' | 'restored' = 'failed'
  let mobilePlacement: 'failed' | 'replaced' | 'restored' = 'failed'
  let actionHierarchy: 'competing' | 'secondary' | 'complex' = 'competing'
  let actionHierarchyBound: 'none' | 'bytes' | 'records' = 'none'
  let independentCopy: 'failed' | 'unavailable' | 'healthy' = 'failed'
  let restorationRepaired = false
  let trackingRepaired = false
  let extraTrackingLibrary = false
  let trackingUnusableResponse: 'html' | 'empty' | 'script_mime' | 'network-authentication' | null = null
  let trackingEnabled = true
  let trackingFlood = false
  let markupMode: 'missing' | 'prose' | 'ga' | 'unavailable' | 'late-tag' | 'large-prose' = 'missing'
  let trackingProject = 'PRIVATE_ORIGINAL'
  let trackingActionProject = 'PRIVATE_ORIGINAL'
  let trackingActionAfterNavigation = false
  let trackingAlternateControl = false
  let structuredPhase: 'failed' | 'changed' | 'repaired' | 'different-property' | 'missing-property' = 'failed'
  let structuredLarge = false
  let destinationsRepaired = false
  let destinationSignIn = false
  let destinationBasePath = '/nested/'
  let destinationLarge = false
  let destinationExtraActions = false
  let independentActions: 'failed' | 'missing' | 'healthy' = 'failed'
  let independentInventoryBound = false
  let publicLinksMode: 'failed' | 'soft-missing' | 'body-limited' | 'blocked' | 'auth-redirect' | 'auth-peer' | 'removed' | 'healthy' = 'failed'
  let extraPublicLink = false
  let engagementMode: 'failed' | 'partial' | 'missing' | 'changed' | 'restricted' | 'challenge' | 'unexpected-html' | 'truncated' | 'healthy' = 'failed'
  let engagementFailureStatus = 503
  let engagementBeforeClick = false
  let engagementDocument: 'failed' | 'challenge' | 'challenge-error' | 'healthy' = 'failed'
  let sectionLinksMode: 'failed' | 'partial' | 'inert' | 'challenge' | 'changed' | 'removed' | 'healthy' = 'failed'
  let sectionOversizedMetadata = false
  let discoveryPauseAtCheckpoint = false, discoveryRepaired = false, discoveryUnrelatedLinks = false
  let categoryLinkNoise = false
  let discoveryTailGate: Promise<void> | undefined
  let primaryActionMode: 'failed' | 'blocked' | 'challenge' | 'blank' | 'loading' | 'competing' | 'changed' | 'removed' | 'rerouted' | 'healthy' = 'failed'
  let destinationContentMode: 'failed' | 'blank' | 'repaired' = 'failed'
  let destinationContentIssue: 'actions-and-privacy' | 'headline' | 'next-action' | 'promise' = 'actions-and-privacy'
  let primaryControlMode: 'missing' | 'disabled' | 'deadend' | 'healthy' = 'missing'
  let primaryControlDeclared = true
  let primaryControlKind: 'button' | 'link' | 'role' | 'input-button' | 'input-submit' = 'button'
  let availabilityChallenged = false
  let availabilityStatus = 200
  let availabilityRedirect: 'sign-in' | 'challenge' | null = null
  let availabilityInterrupted = false
  let availabilityHeading: 'normal' | 'late-missing' | 'late-challenge' | 'oversized-label' | 'article' = 'normal'
  let showSiteName = false
  let checkoutJourneyHealthy = false
  let checkoutJourneyAlternateControl = false
  let checkoutJourneyOriginalHidden = false
  let checkoutJourneyOriginalAlsoHealthy = false
  let checkoutJourneyDestination = '/checkout'
  let unavailableCheckoutDestination: string | null = null
  let otherAvailabilityStatus = 200
  let signupMode: 'success' | 'missing' | 'preexisting' = 'success'
  let signupCleanupOk = true
  let signupSubmissions = 0
  let pageSpeedMode: 'failed' | 'poor-score' | 'missing' | 'healthy' | 'different-resources' | 'refused' | 'unavailable' | 'failed-vitals' | 'missing-vitals' | 'wrong-vital-evidence' | null = null
  let malformedPageSpeedAudit = false
  let pageSpeedRuntime: 'PROTOCOL_TIMEOUT' | 'ERRORED_DOCUMENT_REQUEST' | null = null
  let mobileProfileGate: Promise<void> | null = null
  let mobileProfileWaiting = false
  let fieldDataMode: 'failed' | 'healthy' | 'foreign-page' | 'foreign-origin' | null = null
  let mobileResourceMode: 'failed' | 'missing' | 'different' | 'healthy' | null = null
  let resourcePeerCriteria = false
  let resourceImageMode: 'original' | 'partial-failed' | 'partial-healthy' | 'different-failure' | 'healthy' | null = null
  let mobileTapMode: 'failed' | 'missing' | 'different' | 'healthy' | 'swap' | 'both' | null = null
  let performanceScopeMode: 'original' | 'engine' | 'redirect' | 'document-redirect' | 'auth-redirect' | 'profile' | 'missing' | 'stale' | 'future' | 'undated' | 'device-conflict' = 'original'
  let publicFormMode: 'broken' | 'blocked' | 'socket' | 'peer' | 'popup' | 'hidden' | 'unrelated' | 'outside' | 'slow' | 'healthy' | 'native' | 'prefilled' | 'inventory' | 'replacement' = 'broken'
  let publicFormSubmissions = 0
  let formInventoryCount = 7
  let literalIdsRepaired = false
  let headerMode: 'failed' | 'partial' | 'challenge' | 'forbidden' | 'rate-limited' | 'unavailable' | 'redirected' | 'external' | 'no-content' | 'healthy' = 'failed'
  let transportMode: 'http' | 'https' | 'unavailable' = 'http'
  let resourceTransportMode: 'failed' | 'incomplete' | 'challenge' | 'healthy' = 'failed'
  let headerTitleMissing = false
  let headerCanonicalBroken = false
  let headerSearchRedirect = false
  let repairSiteHeaders = false
  let headerPolicyOverrides: Record<string, string | string[]> | null = null
  let slowReplayMode: 'delayed' | 'healthy' | 'challenge' | 'competing' = 'delayed'
  let slowReplayEntryPopulated = false
  let slowCohortMode: 'all' | 'first' | 'last' | 'healthy' = 'all'
  let loadingUiClearMs: number | null = 1000
  let loadingUiReturns = false
  let loadingUiReloadMs: number | undefined
  let loadingUiDesktopMs: number | null | undefined
  let loadingUiMode: 'page' | 'blank' | 'challenge' | 'desktop-challenge' | 'mobile-unavailable' = 'page'
  let motionMode: 'ignored' | 'honored' | 'mixed' | 'paused' | 'hidden' | 'intro' | 'script-ignored' | 'script-honored' | 'transition-ignored' | 'transition-honored' | 'padding' | 'blank' | 'challenge' | 'refused-side-action' = 'ignored'
  let motionWriteRequests = 0
  let publicFormExternal = false
  let extraPublicForm = false
  let metadataPresenceMode: 'missing' | 'healthy' | 'incomplete' | 'healthy-large' | 'unavailable' | 'oversized' = 'missing'
  let parserFixtureRepaired = false
  let parserFixtureHeaders = false
  let overlayMode: 'covered' | 'healthy' | 'desktop-healthy' | 'transient' | 'consent' | 'hidden' | 'blank' | 'challenge' | 'hover-primary' | 'hover-navigation' | 'hover-form' = 'covered'
  let journeyMode: 'missing' | 'hidden' | 'reranked' | 'disabled' | 'changed' | 'blank' | 'challenge' | 'healthy' = 'missing'
  let journeyCohortMode: 'missing' | 'blocked-first' | 'partial' | 'healthy' = 'missing'
  let journeySubmissions = 0
  let journeyCtaMode: 'missing' | 'hidden' | 'visible' = 'visible'
  let postClickDelayMs = 3300
  let postClickEarly = false
  let pricingMode: 'broken' | 'healthy' | 'missing' | 'changed' | 'competing' | 'challenge' | 'redirect' | 'wrong-plan' | 'missing-section' = 'broken'
  let pricingPrimaryLabel = 'Get started'
  let postClickReplayMode: 'normal' | 'missing' | 'changed' | 'competing' | 'challenge' | 'blank' | 'redirect' | 'reload' = 'normal'
  const postClickPendingRoutes = new Set<Route>()
  let mobileNavigationMode: 'missing' | 'noop' | 'removed' | 'changed' | 'blank' | 'challenge' | 'healthy' = 'missing'
  let monitoredTitleMissing = true
  let monitoredUnavailable = false
  let monitoredChallenge: 'header' | 'title' | null = null
  let trustHydration: 'none' | 'data' | 'dom' = 'none'
  let trustPrivacy = false, trustContact = false, trustConsent = false, trustUnavailable = false, trustConsoleErrors = false, trustAnalytics = true
  let consoleRootErrors = 3, consoleLinkedErrors = 3, consoleDelayMs = 3500
  let consoleDesktopUnavailable = false, consoleMobileUnavailable = false, consoleRedirected = false, consoleFlood = false
  let consoleRedirectDelayMs = 0
  let accessibilityNames = false, accessibilityOtherNames = false, accessibilityContrast = false, accessibilityAria = false
  let accessibilitySelectName = false, accessibilityOtherSelectName = false
  let accessibilityEmbeddedLink: 'failed' | 'missing' | 'passed' = 'failed'
  let structureHealthy = false, structureUnavailable = false
  let accessibilityUncertain = false, accessibilityOtherUnavailable = false, accessibilityOtherPartial = false
  const healthyHeaders = {
    'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'",
    'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
    'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin', 'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'x-permitted-cross-domain-policies': 'none',
  }
  const server = createServer(async (req, res) => {
    requests.push(req.url!)
    if (req.url === '/sitemap.xml' || req.url === '/canonical') await resources
    if (res.destroyed) return
    if (req.url === '/' && showSiteName) {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Northside Bookkeeping | Small business services</title><meta property="og:site_name" content="Northside Bookkeeping"></head><body><main><h1>Bookkeeping for small businesses</h1></main></body></html>')
    } else if (req.url === '/journey-focus' || req.url === '/journey-focus/contact') {
      res.setHeader('content-type', 'text/html')
      res.end(req.url === '/journey-focus'
        ? '<!doctype html><title>Northside bookkeeping</title><main><h1>Bookkeeping for teams</h1><a href="/journey-focus/contact">Contact us</a></main>'
        : '<!doctype html><title>Contact Northside</title><main><h1>Tell us about your team</h1><p>Our bookkeeping team can discuss your business needs.</p></main>')
    } else if (req.url === '/pricing-navigation') {
      res.setHeader('content-type', 'text/html')
      const pricingHandler = pricingMode === 'wrong-plan' ? ' onclick="event.preventDefault();location.assign(\'/pricing-page?plan=free#plans\')"' : ''
      res.end('<!doctype html><title>Project planning</title><header><nav>' +
        (pricingMode === 'competing' ? '<a id="other-pricing" href="/pricing-page-other">Pricing</a>' : '') +
        (pricingMode === 'missing' ? '' : '<a id="original-pricing" href="' + (pricingMode === 'changed' ? '/pricing-page-other' : '/pricing-page?plan=pro#plans') + '"' + pricingHandler + '>Pricing</a>') +
        '</nav></header><main><h1>Useful project planning for your team</h1><p>Organize projects and work with your team.</p><a id="start" href="#start-step">' + pricingPrimaryLabel +
        '</a><section id="start-step" style="height:150px">Create your first project.</section></main>')
    } else if (req.url === '/pricing-page?plan=pro' || req.url === '/pricing-page?plan=free' || req.url === '/pricing-page-other' || req.url === '/navigation-home') {
      res.setHeader('content-type', 'text/html')
      if (req.url === '/pricing-page?plan=pro') {
        if (pricingMode === 'redirect') { res.end('<!doctype html><title>Planning</title><script>location.replace("/navigation-home")</script>'); return }
        if (pricingMode === 'challenge') { res.setHeader('cf-mitigated', 'challenge'); res.end('<!doctype html><title>Just a moment...</title><h1>Verify you are human</h1>'); return }
      }
      const failed = req.url === '/pricing-page?plan=pro' && (pricingMode === 'broken' || pricingMode === 'competing')
      const section = pricingMode === 'missing-section' ? '' : '<section id="plans" style="margin-top:1600px;height:300px">Compare team plans.</section>'
      res.statusCode = failed ? 503 : 200
      res.end('<!doctype html><title>Planning service</title><main><h1>' + (failed ? 'Service unavailable' : req.url === '/navigation-home' ? 'Welcome to our service' : 'Plans for your team') + '</h1><p>Useful information for your whole team.</p>' + section + '</main>')
    } else if (req.url === '/mobile-navigation') {
      res.setHeader('content-type', 'text/html')
      if (mobileNavigationMode === 'challenge') { res.setHeader('cf-mitigated', 'challenge'); res.end('<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>'); return }
      if (mobileNavigationMode === 'blank') { res.end('<html><head><title>Website</title></head><body></body></html>'); return }
      const links = Array.from({ length: mobileNavigationMode === 'removed' ? 5 : 6 }, (_, index) => '<a href="/mobile-feature-' +
        (mobileNavigationMode === 'changed' && index === 0 ? 'different' : index) + '">Feature ' + index + '</a>').join('')
      res.end('<html><head><title>Useful website service</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><header>' +
        (mobileNavigationMode === 'missing' ? '' : '<button type="button" id="mobile-opener" aria-controls="mobile-panel" aria-expanded="false">Menu</button>') +
        '<nav id="mobile-panel" aria-label="Main" hidden>' + links + '</nav></header><main><h1>Useful service for teams</h1><p>Choose the feature you need to keep your website working.</p></main>' +
        '<script>document.getElementById("mobile-opener")?.addEventListener("click",()=>{' +
        (mobileNavigationMode === 'noop' ? '' : 'const panel=document.getElementById("mobile-panel");panel.hidden=!panel.hidden;document.getElementById("mobile-opener").setAttribute("aria-expanded",String(!panel.hidden));') +
        '})</script></body></html>')
    } else if (req.url === '/post-click-entry') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><title>Useful team planning</title><main><h1>Plan projects with your team</h1><p>Choose the next step for your team.</p>' +
        (postClickReplayMode === 'competing' ? '<a id="competing-post-click" href="/post-click-other">Get started free</a>' : '') +
        (postClickReplayMode === 'missing' ? '' : '<a id="post-click-primary" href="' + (postClickReplayMode === 'changed' ? '/post-click-other' : '/post-click-destination') + '">Get started</a>') + '</main>')
    } else if (req.url === '/post-click-other') {
      res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Other destination</title><main><h1>Another useful service</h1><p>Choose an available next step.</p><button>Continue</button></main>')
    } else if (req.url === '/post-click-destination') {
      res.setHeader('content-type', 'text/html')
      if (postClickReplayMode === 'redirect') { res.writeHead(302, { location: '/post-click-other' }); res.end(); return }
      if (postClickReplayMode === 'challenge') { res.setHeader('cf-mitigated', 'challenge'); res.end('<!doctype html><title>Just a moment...</title><h1>Verify you are human</h1>'); return }
      if (postClickReplayMode === 'blank') { res.end('<!doctype html><title>Team planning</title><main></main>'); return }
      if (postClickReplayMode === 'reload') {
        res.end('<!doctype html><title>Team planning</title><main></main><script>' +
          'if(sessionStorage.getItem("post-click-reloaded")){document.querySelector("main").textContent="Start using our useful service with your whole team."}' +
          'else{sessionStorage.setItem("post-click-reloaded","yes");document.querySelector("main").innerHTML=' +
          '\'<div class="spinner" style="width:200px;height:200px">Loading account</div>\';setTimeout(()=>location.reload(),600)}</script>'); return
      }
      res.end('<!doctype html><title>Start team planning</title><script defer src="/post-click-script.js"></script><main>' +
        (postClickEarly ? '<h1>Start using our useful service</h1><p>Plan projects with your whole team.</p>' : '<div class="spinner" style="width:200px;height:200px">Loading account</div>') + '</main>')
    } else if (req.url === '/post-click-script.js') {
      await new Promise(resolve => setTimeout(resolve, postClickDelayMs))
      res.setHeader('content-type', 'application/javascript')
      res.end('document.querySelector("main").innerHTML="<h1>Start using our useful service</h1><p>Plan projects with your whole team.</p><button>Continue</button><footer><a href=\\\"/privacy\\\">Privacy policy</a><a href=\\\"mailto:support@example.com\\\">Contact support</a></footer>"')
    } else if (req.url === '/journey-cohort') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Original signup routes</title></head><body><main>' +
        '<h1>A useful service for website owners</h1><a id="first-route" href="/journey-cohort/first">Start free</a>' +
        '<a id="second-route" href="/journey-cohort/second">Create account</a></main></body></html>')
    } else if (req.url === '/journey-cohort/first' || req.url === '/journey-cohort/second') {
      res.setHeader('content-type', 'text/html')
      if (journeyCohortMode === 'blocked-first' && req.url.endsWith('/first')) {
        res.setHeader('cf-mitigated', 'challenge'); res.end('<html><title>Just a moment...</title><body>Checking your browser</body></html>'); return
      }
      const form = journeyCohortMode === 'healthy' || journeyCohortMode === 'blocked-first' || journeyCohortMode === 'partial' && req.url.endsWith('/first')
        ? '<form action="/journey-submit" method="post"><label>Email <input type="email" name="email"></label><button>Create account</button></form>' : ''
      res.end('<!doctype html><html lang="en"><head><title>Start using our service</title></head><body><main>' +
        '<h1>Start using our useful service</h1><p>Review the information you need to create your account.</p>' + form + '</main></body></html>')
    } else if (req.url === '/journey-entry') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Useful service for teams</title></head><body><nav hidden>' + '<a href="/journey-signup">Get started</a>'.repeat(85) + '</nav><main><h1>Useful service for teams</h1><p>Choose a public signup path to get started.</p>' +
        (journeyMode === 'reranked' || journeyMode === 'disabled' ? '<a id="other-signup" href="' + (journeyMode === 'disabled' ? '/journey-signup' : '/journey-other-signup') + '">Get started free</a>' : '') +
        (journeyCtaMode === 'missing' ? '' : '<a id="signup-entry"' + (journeyCtaMode === 'hidden' ? ' hidden' : '') + (journeyMode === 'disabled' ? ' aria-disabled="true"' : '') + ' href="' + (journeyMode === 'changed' ? '/journey-other-signup' : '/journey-signup') + '">Get started</a>') + '</main></body></html>')
    } else if (req.url === '/journey-signup' || req.url === '/journey-other-signup') {
      res.setHeader('content-type', 'text/html')
      if (journeyMode === 'challenge') res.setHeader('cf-mitigated', 'challenge')
      const form = journeyMode === 'healthy' || journeyMode === 'hidden' || journeyMode === 'disabled' || req.url === '/journey-other-signup'
        ? '<div' + (journeyMode === 'hidden' ? ' hidden' : '') + '><form action="/journey-submit" method="post"><label>Email <input type="email" name="email"></label><button type="submit">Create account</button></form></div>' : ''
      res.end('<!doctype html><html><head><title>Signup for our service</title></head><body><main>' +
        (journeyMode === 'blank' ? '' : '<h1 hidden>Verify you are human</h1><div style="visibility:hidden"><h1 style="visibility:visible">Start using our useful service</h1></div><p>Review the information you need to create your account.</p>' + form) + '</main></body></html>')
    } else if (req.url === '/journey-submit') {
      journeySubmissions++; res.end('Account created')
    } else if (req.url === '/performance-member') {
      res.writeHead(302, { location: origin + '/performance/login?next=%2Fperformance-member' }); res.end()
    } else if (req.url === '/performance/login?next=%2Fperformance-member') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Member portal</title></head><body><main></main></body></html>')
    } else if (req.url === '/performance-fixture') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful information about our service</title>' +
        '<meta name="description" content="Read clear information about our service and the next steps available to you.">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="canonical" href="' + origin + '/performance-fixture"></head>' +
        '<body><main><h1>Useful information about our service</h1><p>Read how our service helps you manage your work and decide what to do next.</p>' +
        '<a href="#details">Learn more</a><section id="details"><h2>How the service works</h2><p>Review clear information about the service before choosing your next step.</p></section></main></body></html>')
    } else if (req.url === '/primary-control') {
      res.setHeader('content-type', 'text/html')
      const declared = primaryControlDeclared ? ' aria-controls="completion"' : ''
      const control = primaryControlKind === 'button' ? '<button id="primary-action"' + declared + (primaryControlMode === 'disabled' ? ' disabled' : '') + '>Get started</button>'
        : primaryControlKind === 'role' ? '<div id="primary-action" role="button"' + declared + (primaryControlMode === 'disabled' ? ' aria-disabled="true"' : '') + '>Get started</div>'
          : primaryControlKind.startsWith('input-') ? '<input id="primary-action" type="' + primaryControlKind.slice(6) + '" value="Get started"' + declared + (primaryControlMode === 'disabled' ? ' disabled' : '') + '>'
          : '<a id="primary-action"' + declared + ' href="/primary-control-target">Get started</a>'
      res.end('<!doctype html><html lang="en"><head><title>Useful service for teams</title></head><body><main><h1>Useful service for teams</h1><p>Choose your next step.</p>' +
        '<section style="opacity:0"><a href="/pricing">Pricing</a></section><section inert><a href="/pricing">Pricing</a></section>' +
        (primaryControlMode === 'missing' ? '' : control) + '<div id="completion" hidden role="dialog" aria-label="Next step"><h2>Choose your next step</h2>' +
        '<form><label>Email<input type="email" required></label><button>Continue</button></form></div>' +
        '<script>document.getElementById("primary-action")?.addEventListener("click",event=>{event.preventDefault();' +
        (primaryControlMode === 'healthy' ? 'document.getElementById("completion").hidden=false;' : '') + '});</script></main></body></html>')
    } else if (req.url === '/destination-content-entry' || req.url === '/destination-content-target') {
      res.setHeader('content-type', 'text/html')
      const landing = req.url === '/destination-content-entry'
      const failed = destinationContentMode === 'failed'
      const actionLabel = destinationContentIssue === 'promise' ? 'Subscribe' : 'Get started'
      const headline = failed && destinationContentIssue === 'headline' ? '<h1 hidden>Retired heading</h1>'
        : '<h1>' + (failed && destinationContentIssue === 'promise' ? 'Discover garden equipment'
          : destinationContentIssue === 'promise' ? 'Subscribe to team planning' : 'Get started with team planning') + '</h1>'
      const content = landing
        ? '<h1>Useful website service for teams</h1><p>Organize the work you do with your team.</p><a href="/destination-content-target">' + actionLabel + '</a>'
        : destinationContentMode === 'blank' ? '' : headline + '<p>Choose how to start using the service with your whole team today.</p>' +
          (failed && destinationContentIssue === 'next-action' ? '' : '<form><label>Email <input type="email" required></label><button>Get started</button></form>') +
          (failed ? destinationContentIssue === 'actions-and-privacy'
            ? '<button>Buy now</button><button>Subscribe</button><button>Request demo</button><button>Upgrade</button><button>Checkout</button>' : ''
            : '<footer><a href="/privacy">Privacy policy</a><a href="mailto:help@example.com">Contact support</a></footer>')
      res.end('<!doctype html><html lang="en"><head><title>Useful website service for teams</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main>' + content + '</main></body></html>')
    } else if (req.url === '/primary-action' || req.url === '/checkout-entry') {
      const checkout = req.url === '/checkout-entry'
      const label = checkout ? 'Checkout' : 'Get started'
      const target = checkout ? '/checkout/public-action' : '/primary-action-target'
      const reroute = checkout && primaryActionMode === 'rerouted'
        ? ` onclick="event.preventDefault();location.assign('/checkout/another-action')"` : ''
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful website service for teams</title><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
        '<body><main><h1>Useful website service for teams</h1><p>Get useful information about our service and choose the next step.</p>' +
        (primaryActionMode === 'competing' ? '<a id="other-action" href="/unrelated-action-target">' + label + '</a>' : '') +
        (primaryActionMode === 'removed' ? '' : '<a id="primary-action" href="' +
          (primaryActionMode === 'changed' ? '/unrelated-action-target' : target + '?token=PRIVATE_ACTION_VALUE') + '"' + reroute + '>' + label + '</a>') +
        '</main></body></html>')
    } else if (['/primary-action-target', '/checkout/public-action', '/checkout/another-action', '/unrelated-action-target'].includes(req.url?.split('?')[0] ?? '')) {
      const checkout = req.url?.startsWith('/checkout/')
      const healthy = primaryActionMode === 'healthy' || req.url === '/unrelated-action-target' || req.url === '/checkout/another-action'
      if (!healthy && (primaryActionMode === 'blank' || primaryActionMode === 'loading')) {
        res.setHeader('content-type', 'text/html')
        res.end('<!doctype html><title>Choose your next step</title><main>' +
          (primaryActionMode === 'loading' ? '<div aria-busy="true">Loading account</div>' : '') + '</main>')
        return
      }
      res.statusCode = healthy || primaryActionMode === 'challenge' ? 200 : primaryActionMode === 'blocked' ? 429 : checkout ? 503 : 404
      if (primaryActionMode === 'challenge' && !healthy) res.setHeader('cf-mitigated', 'challenge')
      res.setHeader('content-type', 'text/html')
      const label = primaryActionMode === 'challenge' && !healthy ? 'Just a moment...' : healthy ? checkout ? 'Checkout' : 'Choose your next step' : 'This page is unavailable'
      res.end('<!doctype html><html lang="en"><head><title>' + label + '</title></head><body><main>' +
        (healthy ? '<h1 hidden>Verify you are human</h1>' : '') + '<h1>' + label + '</h1>' +
        (healthy ? checkout ? '<p>Review the items in your cart.</p><label>Email <input type="email"></label>' :
          '<a href="/primary-action">Review service details</a>' : '<div class="spinner" style="width:200px;height:200px">Loading account</div>') + '</main></body></html>')
    } else if (req.url === '/sections' || req.url === '/sections-peer') {
      const peer = req.url === '/sections-peer'
      if (sectionLinksMode === 'challenge') res.setHeader('cf-mitigated', 'challenge')
      res.setHeader('content-type', 'text/html')
      const target = peer ? 'café' : 'Pricing', repaired = sectionLinksMode === 'healthy' || sectionLinksMode === 'partial' && !peer
      res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + (sectionLinksMode === 'challenge' ? 'Just a moment...' : 'Useful service sections') + '</title></head>' +
        '<body><main><h1>Useful service sections</h1>' +
        (sectionLinksMode === 'removed' ? '' : '<a href="#' + (sectionLinksMode === 'changed' ? 'other' : encodeURIComponent(target)) + '">Section details</a>') +
        '<section id="' + (repaired ? target : 'other') + '"><h2>Section details</h2></section>' +
        (sectionLinksMode === 'inert' ? '<noscript><section id="' + target + '"></section></noscript><template><a name="' + target + '"></a></template>' : '') +
        '<noscript><a href="#fallback-only">Fallback</a></noscript><template><a href="#template-only">Template</a></template>' +
        '<a href="#Help%20center">Help</a><section id="Help center">Help information</section>' +
        '<a href="#Contact">Contact</a><a name="Contact">Contact information</a>' +
        (peer ? '' : '<a href="/sections-peer">Other information</a>') +
        (sectionOversizedMetadata ? '<div hidden>' + 'x'.repeat(1_100_000) + '</div>' : '') + '</main></body></html>')
    } else if (req.url === '/engagement-document') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Contact service</title></head><body><main><h1>Contact service</h1>' +
        '<a href="/contact-network-document">Get started</a></main></body></html>')
    } else if (req.url === '/contact-network-document') {
      const challenge = engagementDocument.startsWith('challenge')
      res.statusCode = engagementDocument === 'failed' || engagementDocument === 'challenge-error' ? 503 : 200
      res.setHeader('content-type', 'text/html')
      const title = challenge ? 'Verify you are human' : 'Contact details'
      res.end('<!doctype html><html><head><title>' + title + '</title></head><body><main><h1>' + title + '</h1>' +
        '<p>Contact our support team with questions about your account.</p></main></body></html>')
    } else if (req.url === '/engagement-same-document') {
      const request = 'fetch(\'/api/contact?phase=action&key=PRIVATE_ORIGINAL_REQUEST\').then(r=>r.text())'
      const load = 'details.setAttribute(\'aria-busy\',\'true\');setTimeout(()=>{' + request +
        '.finally(()=>details.removeAttribute(\'aria-busy\'));},1200)'
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Contact service</title></head><body><main><h1>Contact service</h1>' +
        '<button id="begin" aria-controls="details" onclick="const details=document.querySelector(\'#details\');details.hidden=false;' +
        (engagementBeforeClick ? '' : load) + '">Get started</button><section id="details" hidden><h2>Contact details</h2></section></main>' +
        (engagementBeforeClick ? '<div role="dialog" data-state="open"><button aria-label="Close" onclick="this.parentElement.remove();' + request + '">Close</button></div>' : '') +
        '</body></html>')
    } else if (req.url === '/engagement-network' || req.url === '/engagement-network-next') {
      const next = req.url === '/engagement-network-next'
      const key = next && engagementMode === 'changed' ? 'PRIVATE_CHANGED_REQUEST' : 'PRIVATE_ORIGINAL_REQUEST'
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful engagement service</title></head><body><main><h1>Useful engagement service</h1>' +
        (next ? '<p>Your next step is ready.</p>' : '<button id="begin" onclick="location.href=\'/engagement-network-next\'">Get started</button>') +
        (next && engagementMode === 'missing' ? '' : '<script>fetch("/api/contact?phase=' + (next ? 'action' : 'initial') + '&key=' + key + '").then(r=>r.text())</script>') +
        (next && engagementMode === 'truncated' ? '<script>for(let i=0;i<64;i++) fetch("/api/contact?phase=extra&index="+i).then(r=>r.text())</script>' : '') +
        '</main></body></html>')
    } else if (req.url?.startsWith('/api/contact?phase=')) {
      const action = req.url.includes('phase=action')
      res.statusCode = engagementMode === 'failed' || engagementMode === 'partial' && action ? engagementFailureStatus
        : engagementMode === 'restricted' && action ? engagementFailureStatus === 503 ? 403 : 503 : 200
      if (engagementMode === 'challenge' && action) {
        res.statusCode = engagementFailureStatus
        res.setHeader('cf-mitigated', 'Challenge')
      }
      if (engagementMode === 'unexpected-html' && action) {
        res.setHeader('content-type', 'text/html')
        res.end('<!doctype html><html><head><title>Sign in</title></head><body>Sign in to continue</body></html>')
        return
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ available: res.statusCode === 200 }))
    } else if (req.url === '/category-links' || req.url === '/category-links-peer') {
      const peer = req.url === '/category-links-peer'
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful category links</title></head><body><main><h1>Useful category links</h1>' +
        (categoryLinkNoise ? Array.from({ length: 130 }, (_, index) => '<a href="/aaa-category-noise/' + index + '">New information</a>').join('') : '') +
        (publicLinksMode === 'removed' ? '' : '<a href="/category-destination?variant=original">Shared details</a>' +
          Array.from({ length: 11 }, (_, index) => '<a href="/category-ready/' + index + '">Useful information</a>').join('') +
          (peer ? '<a href="/category-destination?variant=peer">Other details</a>' : '')) +
        '<a href="/category-new-page">New information</a></main></body></html>')
    } else if (req.url?.startsWith('/category-destination?')) {
      res.statusCode = publicLinksMode === 'healthy' ? 200 : publicLinksMode === 'blocked' ? 429 : 404
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Useful destination</title>' +
        (publicLinksMode === 'healthy' ? '<script>/*' + 'x'.repeat(300_000) + '*/</script>' : '') +
        '</head><body><h1>Useful destination</h1></body></html>')
    } else if (req.url === '/discovery-cohort') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful discovery service</title></head><body><main><h1>Useful discovery service</h1>' +
        (discoveryUnrelatedLinks ? Array.from({ length: 130 }, (_, index) => '<a href="/discovery-unrelated/' + index + '">New information</a>').join('') : '') +
        Array.from({ length: 13 }, (_, index) => '<a href="/discovery-probe/' + String(index).padStart(2, '0') + '">Useful details</a>').join('') + '</main></body></html>')
    } else if (req.url?.startsWith('/discovery-probe/')) {
      if (req.url === '/discovery-probe/04' && discoveryPauseAtCheckpoint) {
        discoveryPauseAtCheckpoint = false
        await getAuditTaskQueue('http').pause()
      }
      if (req.url === '/discovery-probe/05') await discoveryTailGate
      if (res.destroyed) return
      res.statusCode = !discoveryRepaired && ['/discovery-probe/00', '/discovery-probe/12'].includes(req.url) ? 404 : 200
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Useful destination</title></head><body><h1>Useful destination</h1></body></html>')
    } else if (req.url === '/discovery-independent') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Independent response</title></head><body><h1>Independent response</h1></body></html>')
    } else if (req.url === '/public-links' || req.url === '/public-links-peer') {
      const peer = req.url === '/public-links-peer'
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Public link fixture</title><base href="/resolved/"></head><body><main><h1>Public link fixture</h1>' +
        (publicLinksMode === 'removed' ? '' : '<a href="' + (peer ? 'public-links-other-gone' : 'public-links-gone') + '">Useful details</a>') +
        (extraPublicLink && !peer ? '<a href="public-links-new-gone">Additional details</a>' : '') +
        (peer ? '' : '<a href="/public-links-peer">Other information</a>') +
        '<noscript><a href="/inactive-fallback">Inactive fallback</a></noscript><template><a href="/inert-template">Inert template</a></template>' +
        '<div hidden>' + 'x'.repeat(1_100_000) + '</div></main></body></html>')
    } else if (req.url === '/resolved/public-links-new-gone') {
      res.writeHead(404, { 'content-type': 'text/html' }); res.end('<h1>Additional details are unavailable</h1>')
    } else if (req.url === '/resolved/public-links-gone' || req.url === '/resolved/public-links-other-gone') {
      if (publicLinksMode === 'auth-redirect' || publicLinksMode === 'auth-peer' && req.url === '/resolved/public-links-other-gone') {
        res.writeHead(302, { location: '/login?public-links' }); res.end(); return
      }
      if (publicLinksMode === 'body-limited') {
        res.setHeader('content-type', 'text/html')
        res.end('<!doctype html><html><head><title>Useful details</title><script>/*' + 'x'.repeat(550_000) +
          '*/</script></head><body><h1>Page not found</h1></body></html>'); return
      }
      res.statusCode = ['healthy', 'soft-missing', 'auth-peer'].includes(publicLinksMode) ? 200 : publicLinksMode === 'blocked' ? 429 : 404
      res.setHeader('content-type', 'text/html')
      const title = ['healthy', 'failed'].includes(publicLinksMode) ? '' : '<title>' +
        (publicLinksMode === 'auth-peer' ? 'Useful details' : 'Page not found') + '</title>'
      res.end('<!doctype html><html><head>' + title + '</head><body>' +
        '<script type="application/json">{"fallback":"<h1>Page not found</h1>","status":404}</script>' +
        '<template><h1>Page not found</h1></template><noscript><h1>Page not found</h1></noscript><svg><title>Access denied</title></svg>' +
        (publicLinksMode === 'healthy' ? '<script>/*' + 'x'.repeat(150_000) + '*/</script>' : '') +
        '<h1>' + (publicLinksMode === 'soft-missing' ? 'Page not found' : 'Useful details') + '</h1></body></html>')
    } else if (req.url === '/login?public-links' || req.url === '/login?destinations') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Sign in</title></head><body><h1>Sign in to continue</h1></body></html>')
    } else if (req.url === '/structure' || req.url === '/structure-missing') {
      if (req.url === '/structure-missing' && structureUnavailable) { res.writeHead(503); res.end('Unavailable'); return }
      const missing = req.url === '/structure-missing'
      const header = '<header><nav aria-label="Primary"><a href="/structure-missing">More information</a></nav></header>'
      const controls = '<button id="option">First option</button><button id="' + (structureHealthy ? 'other-option' : 'option') + '">Second option</button>'
      const main = '<main id="main"><h1>Useful service information</h1><h2>How the service works</h2><h3>Getting started</h3><p>Review useful information for your team.</p>' + controls + '</main>'
      const footer = '<footer><p>Service information and contact details.</p></footer>'
      const failed = missing ? header + '<article id="main"><h1>More service information</h1><p>Read the next step.</p></article>' + footer
        : header + '<section role="region" aria-label="Service overview"><header role="banner"><p>Another service banner</p></header>' +
          '<main id="main"><h2>Useful service information</h2><h4>Getting started</h4><p>Review useful information for your team.</p>' + controls + '</main>' +
          '<footer role="contentinfo"><p>Service information and contact details.</p></footer></section>'
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Page structure fixture</title><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<style>body{background:white;color:black;font:18px Arial}a{display:inline-block;padding:12px}</style></head><body><a href="#main">Skip to content</a>' +
        (structureHealthy ? header + main + footer : failed) + '</body></html>')
    } else if (req.url === '/accessibility' || req.url === '/accessibility-linked') {
      const linked = req.url === '/accessibility-linked', names = linked ? accessibilityOtherNames : accessibilityNames
      const embeddedLink = linked || accessibilityEmbeddedLink === 'missing' ? '' : '&lt;a href=&quot;#details&quot;&gt;' +
        (accessibilityEmbeddedLink === 'passed' ? 'Embedded details' : '') + '&lt;/a&gt;'
      if (linked && accessibilityOtherUnavailable) res.statusCode = 503
      res.setHeader('content-type', 'text/html')
      const body = '<!doctype html><html lang="en"><head><title>Accessibility fixture</title><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<style>body{background:white;color:black;font-family:Arial}button{width:100px;height:40px}p{font-size:16px}</style></head><body><main><h1>Accessibility fixture</h1>' +
        '<button id="submit"' + (names ? ' aria-label="Submit"' : '') + '><svg aria-hidden="true" width="10" height="10"><rect width="10" height="10"/></svg></button>' +
        '<label' + (names ? ' for="email"' : '') + '>Email</label><input id="email" type="email">' +
        '<select id="' + (linked ? 'linked-plan' : 'plan') + '"' +
        ((linked ? accessibilityOtherSelectName : accessibilitySelectName) ? ' aria-label="Plan"' : '') + '><option>Basic</option><option>Plus</option></select>' +
        '<iframe id="embed"' + (names ? ' title="Example embedded information"' : '') + ' srcdoc="&lt;html lang=&quot;en&quot;&gt;&lt;head&gt;&lt;title&gt;Embedded information&lt;/title&gt;&lt;/head&gt;&lt;body&gt;&lt;p id=&quot;details&quot;&gt;Embedded information&lt;/p&gt;' + embeddedLink + '&lt;/body&gt;&lt;/html&gt;"></iframe>' +
        '<div' + (accessibilityAria ? '' : ' aria-hidden="true"') + '><button id="hidden-action">Hidden action</button></div>' +
        (linked ? '' : '<p id="contrast" style="color:' + (accessibilityContrast ? '#111' : '#bbb') + ';background:' +
          (accessibilityUncertain ? 'linear-gradient(90deg,white,black)' : 'white') + '">Useful service information</p>') +
        '<a href="/accessibility-linked">Details</a></main></body></html>'
      if (linked && accessibilityOtherPartial) {
        res.statusCode = 206
        res.setHeader('content-range', `bytes 0-${body.length - 1}/${body.length * 2}`)
      }
      res.end(body)
    } else if (req.url === '/console' || req.url === '/console-linked' || req.url === '/console-redirect') {
      const mobile = /Mobile/i.test(req.headers['user-agent'] ?? '')
      if (consoleRedirected && req.url === '/console') {
        res.setHeader('content-type', 'text/html')
        res.end('<!doctype html><html><head><title>Redirect fixture</title><script>setTimeout(()=>location.replace("/console-redirect"),' + consoleRedirectDelayMs + ')</script></head><body>Redirecting</body></html>')
        return
      }
      if (consoleDesktopUnavailable && !mobile || consoleMobileUnavailable && mobile && req.url === '/console-linked') res.statusCode = 503
      res.setHeader('content-type', 'text/html')
      const count = req.url === '/console-linked' ? consoleLinkedErrors : consoleRootErrors
      const script = consoleFlood ? 'for(let i=0;i<505;i++)console.error("Flood "+i);console.error("' + 'x'.repeat(2100) + 'first");console.error("' + 'x'.repeat(2100) + 'second");'
        : 'setTimeout(()=>{' + Array.from({ length: Math.max(0, count - 1) }, (_, index) => 'console.error("Console failure ' + index + '");').join('') +
          (count ? 'throw new Error("Unhandled page failure")' : '') + '},' + consoleDelayMs + ');'
      res.end('<!doctype html><html lang="en"><head><title>Console fixture</title><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '</head><body><main><h1>Console fixture</h1><a href="/console-linked">Details</a><script>' + script + '</script></main></body></html>')
    } else if (req.url === '/trust') {
      res.setHeader('content-type', 'text/html')
      if (trustUnavailable) res.statusCode = 503
      res.end('<!doctype html><html lang="en"><head><title>Public trust fixture | Useful website information</title>' +
        '<meta name="viewport" content="width=device-width,initial-scale=1"><script>' +
        (trustAnalytics ? 'window.gtag=function(){};gtag("config","G-LOCAL123");' : '') +
        (trustConsoleErrors ? 'console.error("Unrelated first error");console.error("Unrelated second error");console.error("Unrelated third error");' : '') +
        '</script>' + (trustHydration === 'data' ? '<script type="application/json" id="__NEXT_DATA__">' + JSON.stringify({ content: 'x'.repeat(1_100_000), analytics: 'googletagmanager', consent: 'cookie' }) + '</script>' : '') + '</head><body><main><h1>Useful website information</h1><p>Read useful information about our services.</p>' +
        (trustHydration === 'dom' ? '<p>' + 'x'.repeat(1_100_000) + '</p>' : '') +
        (trustPrivacy ? '<a href="/privacy">Privacy policy</a>' : '') + (trustContact ? '<a href="mailto:help@example.com">Email support</a>' : '') +
        (trustConsent ? '<aside id="cookie-settings"><button>Cookie settings</button></aside>' : '') + '</main></body></html>')
    } else if (req.url === '/overlay-observation') {
      res.setHeader('content-type', 'text/html')
      if (overlayMode === 'challenge') {
        res.setHeader('cf-mitigated', 'challenge'); res.end('<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>'); return
      }
      if (overlayMode === 'blank') { res.end('<html><head><title>Overlay fixture</title></head><body><main></main></body></html>'); return }
      res.end('<!doctype html><html lang="en"><head><title>Overlay fixture</title><style>' +
        'body{margin:16px}nav{height:40px}a{display:inline-block;padding:10px}form{margin-top:24px}input{display:block;margin:10px 0}button{padding:10px}' +
        '.overlay{position:fixed;inset:0;background:rgba(0,0,0,.8);z-index:1000}</style></head><body>' +
        '<header><nav><a id="navigation" href="#details">Pricing</a></nav></header><main><h1>Useful website information</h1><p>Read about our services.</p>' +
        '<a id="original-action" href="/signup"' + (overlayMode === 'hidden' ? ' style="visibility:hidden"' : '') + '>Get started free</a>' +
        '<form><label for="email">Email address</label><input id="email" name="email" type="email" required><button id="submit" type="submit">Send request</button></form><section id="details">Pricing details</section>' +
        (['covered', 'transient', 'consent'].includes(overlayMode) || overlayMode === 'desktop-healthy' && /Mobile|Android|iPhone/i.test(String(req.headers['user-agent'])) ? '<aside id="cover" class="overlay" role="dialog">' +
          (overlayMode === 'consent' ? 'Cookie preferences<button>Accept</button><button>Reject</button>' : 'Advertisement without a dismiss control') + '</aside>' : '') +
        (overlayMode === 'transient' ? '<script>setTimeout(()=>document.getElementById("cover").remove(),950)</script>' : '') +
        (overlayMode.startsWith('hover-') ? '<script>document.getElementById(' + JSON.stringify(overlayMode === 'hover-primary' ? 'original-action' : overlayMode === 'hover-navigation' ? 'navigation' : 'submit') +
          ').addEventListener("pointerover",()=>{if(document.getElementById("cover"))return;const cover=document.createElement("aside");cover.id="cover";cover.className="overlay";cover.setAttribute("role","dialog");cover.textContent="Persistent advertisement after hover";document.body.append(cover)});</script>' : '') +
        '</main></body></html>')
    } else if (req.url === '/motion-observation/write') {
      if (req.method === 'POST') motionWriteRequests++
      res.writeHead(204).end()
    } else if (req.url === '/motion-observation') {
      res.setHeader('content-type', 'text/html')
      if (motionMode === 'challenge') {
        res.setHeader('cf-mitigated', 'challenge'); res.end('<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>'); return
      }
      if (motionMode === 'blank') { res.end('<html><head><title>Motion fixture</title></head><body><main></main></body></html>'); return }
      const scriptMotion = motionMode.startsWith('script-')
      const transitionMotion = motionMode.startsWith('transition-')
      res.end('<!doctype html><html lang="en"><head><title>Motion fixture</title><style>' +
        '@keyframes moving{from{transform:translateX(0)}to{transform:translateX(20px)}}' +
        '.moving{width:60px;height:60px;background:#000;animation:moving ' + (motionMode === 'intro' ? '1s 1' : '1s infinite') + ';}' +
        '.box{width:60px;height:60px;background:#000;transition:transform 1s}' +
        (motionMode === 'transition-honored' ? '@media(prefers-reduced-motion:reduce){.box{transition:none}}' : '') +
        (['honored', 'refused-side-action'].includes(motionMode) ? '@media(prefers-reduced-motion:reduce){.moving{animation:none}}' : '') +
        (motionMode === 'mixed' || motionMode === 'padding' ? '@media(prefers-reduced-motion:reduce){.honors{animation:none}}' : '') +
        (motionMode === 'paused' ? '.moving{animation-play-state:paused}' : '') +
        '</style></head><body><main><h1>Useful product information</h1><p>Read about our product and services.</p>' +
        (motionMode === 'mixed' ? '<section class="hero"><div id="honoring" class="moving honors"></div></section>' : '') +
        '<section style="' + (motionMode === 'hidden' ? 'opacity:0' : '') + '"><div id="original" class="' + (scriptMotion || transitionMotion ? 'box' : 'moving') + '"></div></section>' +
        (motionMode === 'mixed' ? '<div id="other" class="moving"></div>' : '') +
        (motionMode === 'padding' ? '<div id="new-one" class="moving honors"></div><div id="new-two" class="moving honors"></div><div id="new-three" class="moving honors"></div>' : '') +
        (scriptMotion ? '<script>' + (motionMode === 'script-honored' ? 'if(!matchMedia("(prefers-reduced-motion:reduce)").matches)' : '') +
          'document.getElementById("original").animate([{transform:"translateX(0)"},{transform:"translateX(20px)"}],{duration:1000,iterations:Infinity});</script>' : '') +
        (transitionMotion ? '<script>setTimeout(()=>document.getElementById("original").style.transform="translateX(20px)",100);</script>' : '') +
        (motionMode === 'refused-side-action' ? '<script>if(matchMedia("(prefers-reduced-motion: no-preference)").matches)fetch("/motion-observation/write",{method:"POST"}).catch(()=>{})</script>' : '') +
        '</main></body></html>')
    } else if (req.url === '/loading-observation/pending.txt') {
      setTimeout(() => res.end('Ready'), 5800)
    } else if (req.url === '/loading-observation') {
      res.setHeader('content-type', 'text/html')
      if (loadingUiMode === 'mobile-unavailable' && /Mobile|Android|iPhone/i.test(String(req.headers['user-agent']))) {
        res.writeHead(503); res.end('<html><body>Mobile collection unavailable</body></html>'); return
      }
      if (loadingUiMode === 'challenge' || loadingUiMode === 'desktop-challenge' && !/Mobile|Android|iPhone/i.test(String(req.headers['user-agent']))) {
        res.setHeader('cf-mitigated', 'challenge'); res.end('<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>'); return
      }
      if (loadingUiMode === 'blank') { res.end('<html><head><title>Loading observation fixture</title></head><body><main></main></body></html>'); return }
      const clearMs = loadingUiDesktopMs !== undefined && !/Mobile|Android|iPhone/i.test(String(req.headers['user-agent'])) ? loadingUiDesktopMs : loadingUiClearMs
      res.end('<!doctype html><html lang="en"><head><title></title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' +
        '<main><h1>Useful website information</h1><div id="blocking" class="hero-skeleton" style="width:100%;height:180px">Loading content</div>' +
        '<div class="skeleton" style="position:absolute;top:1800px;width:200px;height:100px"></div>' +
        '<div style="opacity:0"><div class="spinner" style="width:200px;height:100px"></div></div></main>' +
        '<footer><div class="spinner" style="width:12px;height:12px"></div></footer><script>' +
        'setTimeout(()=>document.title="Loading observation fixture",6000);' +
        (clearMs === null ? '' : 'setTimeout(()=>document.getElementById("blocking").remove(),' + clearMs + ');') +
        (loadingUiReloadMs === undefined ? '' : 'if (sessionStorage.getItem("loading-reloaded")) {' +
          'document.getElementById("blocking").hidden=true; document.title="Replacement document";' +
          '} else { sessionStorage.setItem("loading-reloaded","yes"); setTimeout(()=>location.reload(),' + loadingUiReloadMs + '); }') +
        (loadingUiReturns ? 'const loader = document.getElementById("blocking"); fetch("/loading-observation/pending.txt");' +
          'setTimeout(()=>document.querySelector("main").append(loader),5500);' : '') +
        '</script></body></html>')
    } else if (req.url === '/slow-cohort') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Original mobile controls</title></head><body><main>' +
        '<h1>Useful product information for website owners</h1>' + Array.from({ length: 21 }, (_, index) => {
          const delayed = slowCohortMode === 'all' || slowCohortMode === 'first' && index === 0 || slowCohortMode === 'last' && index === 20
          return `<button id="cohort-${index}"${delayed ? ' data-delayed style="display:none"' : ''}>Get started ${index}</button>`
        }).join('') + '</main><script>setTimeout(()=>document.querySelectorAll("[data-delayed]").forEach(element=>element.style.display="inline-block"),8500)</script></body></html>')
    } else if (req.url === '/slow-entry') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Slow visibility entry</title></head><body>' + (slowReplayEntryPopulated
        ? '<main><h1>Useful introductory product information</h1><a id="entry-action" href="/contact">Contact</a></main>' +
          '<script>sessionStorage.setItem("slow-entry-navigation",String(performance.timeOrigin));' +
          'setTimeout(()=>location.replace("/slow-visibility"),650)</script>'
        : '<script>location.replace("/slow-visibility")</script>') + '</body></html>')
    } else if (req.url === '/slow-visibility') {
      res.setHeader('content-type', 'text/html')
      if (slowReplayMode === 'challenge') {
        res.setHeader('cf-mitigated', 'challenge'); res.end('<html><head><title>Temporary service page</title></head><body>Checking your browser before continuing.</body></html>'); return
      }
      const delayed = slowReplayMode === 'delayed' || slowReplayMode === 'competing'
      // Leave room for a conclusive absence sample after the 8s screenshot and
      // a visibility sample within the 10s window, regardless of redirect time.
      const actionDelay = slowReplayEntryPopulated
        ? 'Math.max(0,(Number(sessionStorage.getItem("slow-entry-navigation"))||performance.timeOrigin)+9300-Date.now())' : '8500'
      res.end('<!doctype html><html lang="en"><head><title>Slow visibility fixture</title></head><body><main>' +
        (delayed ? '<div data-loading="true"><p>Preparing product information. Please wait.</p>' +
          '<svg width="100" height="100" viewBox="0 0 100 100"><circle cx="50" cy="50" r="30" /></svg>' +
          '<button disabled>Get started</button></div>' : '') +
        '<p id="message" class="loading-complete" data-loading="false" style="display:' + (slowReplayMode === 'delayed' ? 'none' : 'block') + '">Useful information that explains the product to a visitor.</p>' +
        '<a id="' + (delayed ? 'action' : 'renamed') + '" href="/start" style="display:' + (delayed ? 'none' : 'block') + '">Get started</a></main>' +
        (slowReplayMode === 'competing' ? '<a id="competing" href="/contact">Contact</a>' : '') +
        (delayed ? '<script>setTimeout(()=>document.getElementById("message").style.display="block",6000);setTimeout(()=>document.getElementById("action").style.display="block",' +
          actionDelay + ')</script>' : '') + '</body></html>')
    } else if (req.url === '/monitored') {
      if (monitoredUnavailable) res.statusCode = 503
      if (monitoredChallenge === 'header') res.setHeader('cf-mitigated', 'challenge')
      res.setHeader('content-type', 'text/html')
      for (const [key, value] of Object.entries(healthyHeaders)) res.setHeader(key, value)
      res.end('<!doctype html><html lang="en"><head>' + (monitoredChallenge === 'title' ? '<title>Just a moment...</title>' : monitoredTitleMissing ? '' : '<title>Monitored website | Useful public information</title>') +
        '<meta name="description" content="Useful public information about the monitored website, with clear navigation and accessible customer information.">' +
        '<link rel="canonical" href="' + origin + '/monitored"></head><body><main><h1>Useful public information</h1>' +
        '<p>Read the information you need about this website and its services.</p><a href="#details">Learn more</a>' +
        '<section id="details"><h2>Helpful details</h2><p>Clear information for everyone using this website.</p></section></main></body></html>')
    } else if (req.url === '/transport') {
      if (transportMode === 'https' && req.headers['x-fixture-protocol'] === 'http:') {
        res.writeHead(301, { location: origin + '/transport' }); res.end(); return
      }
      res.setHeader('content-type', 'text/html')
      if (transportMode === 'unavailable') res.statusCode = 503
      res.end('<!doctype html><html lang="en"><head><title>Useful transport observation fixture</title></head><body><main>' +
        '<h1>Useful service for teams</h1><p>Contact support@example.com.</p><a href="/privacy">Privacy policy</a></main></body></html>')
    } else if (req.url === '/resource-transport') {
      res.setHeader('content-type', 'text/html')
      if (resourceTransportMode === 'challenge') res.setHeader('cf-mitigated', 'challenge')
      const scriptProtocol = resourceTransportMode === 'failed' ? 'http' : 'https'
      res.end('<!doctype html><html><head><title>Resource transport fixture</title>' + '<script type="application/ld+json">{}</script>'.repeat(51) +
        '</head><body><main><h1>Useful resource evidence</h1>' +
        `<script type="application/x-javascript" src="${scriptProtocol}://127.cdn.example/legacy.js?token=PRIVATE_RESOURCE_TOKEN"></script>` +
        '<script type="text/javascript; charset=utf-8" src="http://cdn.example/data-block.js"></script>' +
        '<img src="https://cdn.example/hero.png">'.repeat(resourceTransportMode === 'incomplete' ? 2001 : 1) + '</main></body></html>')
    } else if (req.url === '/security-coverage') {
      res.setHeader('content-type', 'text/html')
      for (const [key, value] of Object.entries(healthyHeaders)) res.setHeader(key, value)
      res.end('<!doctype html><html lang="en"><head><title>Useful security observation fixture</title></head><body><main>' +
        '<h1>Useful service for teams</h1><p>Contact our team at support@example.com.</p>' +
        '<a href="/privacy">Privacy policy</a><img src="/hero.png" alt="Service illustration"></main></body></html>')
    } else if (req.url === '/login?search-fixture') {
      res.setHeader('content-type', 'text/html')
      res.setHeader('link', '</ignored-search-login>; rel=canonical')
      res.end('<!doctype html><html><head><title>Sign in to continue</title><meta name="robots" content="noindex">' +
        '<script type="application/ld+json">invalid</script></head><body><h1>Sign in</h1></body></html>')
    } else if (req.url === '/headers' || req.url === '/headers-other') {
      if (headerSearchRedirect && req.url === '/headers') {
        if (req.headers['user-agent']?.includes('Chrome/')) {
          res.setHeader('content-type', 'text/html')
          res.end('<!doctype html><title>Redirecting</title><script>addEventListener("DOMContentLoaded",()=>setTimeout(()=>location.replace("/login?search-fixture"),25))</script>')
          return
        }
        res.writeHead(302, { location: '/login?search-fixture' }); res.end(); return
      }
      if ((headerMode === 'redirected' || headerMode === 'external') && req.url === '/headers') {
        res.writeHead(302, { location: (headerMode === 'external' ? destinationOrigin : origin) + '/headers-other' }); res.end(); return
      }
      res.setHeader('content-type', 'text/html')
      if (headerMode !== 'failed' && headerMode !== 'forbidden') for (const [key, value] of Object.entries(healthyHeaders)) res.setHeader(key, value)
      if (headerPolicyOverrides) for (const [key, value] of Object.entries(headerPolicyOverrides)) res.setHeader(key, value)
      if (headerMode === 'forbidden') res.statusCode = 403
      if (headerMode === 'rate-limited') res.statusCode = 429
      if (headerMode === 'unavailable') res.statusCode = 503
      if (headerMode === 'partial') res.setHeader('strict-transport-security', 'max-age=60; includeSubDomains; preload')
      if (headerMode === 'challenge') res.setHeader('cf-mitigated', 'challenge')
      if (headerMode === 'no-content') {
        res.statusCode = 204; res.end(); return
      }
      res.end('<!doctype html><html><head>' + (headerTitleMissing ? '' : '<title>Header fixture</title>') +
        (headerCanonicalBroken ? '<link rel="canonical" href="/canonical">' : '') + '</head><body><h1>Header fixture</h1></body></html>')
    } else if (req.url === '/parser-isolation') {
      res.setHeader('content-type', 'text/html')
      if (parserFixtureHeaders) for (const [key, value] of Object.entries(healthyHeaders)) res.setHeader(key, value)
      res.end('<!doctype html><html lang="en"><head><title>Independent observation fixture</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
        '<body><main><h1>Useful reports for your team</h1><p>Review clear evidence for your project.</p><button id="original" type="button">' +
        (parserFixtureRepaired ? 'Continue' : '') + '</button></main><script>console.error("ReferenceError: independent fixture script failure")</script></body></html>')
    } else if (req.url === '/metadata-presence') {
      if (metadataPresenceMode === 'unavailable') { res.writeHead(503); res.end('Temporarily unavailable'); return }
      const healthy = metadataPresenceMode === 'healthy' || metadataPresenceMode === 'healthy-large' || metadataPresenceMode === 'oversized'
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html' + (healthy ? ' lang="en"' : '') + '><head><title>Useful reports for your team</title>' +
        '<meta name="description" content="Prepare useful project reports with a clear record of the results.">' +
        (healthy ? '<meta name="viewport" content="width=device-width, initial-scale=1">' +
          '<link rel="icon" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=">' +
          '<meta property="og:title" content="' + (metadataPresenceMode === 'oversized' ? 'x'.repeat(9000) : 'Useful reports') + '"><meta property="og:description" content="Prepare useful project reports"><meta property="og:image" content="https://example.com/preview.png">' : '') +
        (metadataPresenceMode === 'incomplete' ? '<link rel="icon" href=""><link rel="icon" href="data:,">' : '') +
        '</head><body><main><h1>Prepare useful reports for your team</h1><p>Review the evidence and share a clear record of your project results.</p>' +
        (['incomplete', 'healthy-large', 'oversized'].includes(metadataPresenceMode) ? '<div hidden>' + 'Unbounded document evidence. '.repeat(50_000) + '</div>' : '') + '</main></body></html>')
    } else if (req.url === '/literal-identifiers') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Project planning for teams</title>' +
        '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Keep project records together and plan useful work with your team."></head>' +
        '<body><main><h1>Plan projects with your team</h1><p>Keep project information together and share a clear record of what needs attention.</p>' +
        '<span id=":r0:">Open details</span><button type="button" aria-labelledby=":r0:"></button>' +
        '<span id="plan.label">Contact support</span><a href="mailto:help@example.com" aria-labelledby="plan.label"></a>' +
        '<label for="quoted&quot;field">Project name</label><input id="quoted&quot;field">' +
        (literalIdsRepaired ? '<a href="/privacy">Privacy policy</a>' : '') + '</main></body></html>')
    } else if (req.url === '/field-inventory') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Project signup</title><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
        '<body><main><h1>Plan projects for your team</h1><p>Keep project information together and start working with your team.</p>' +
        '<form id="signup"></form>' + Array.from({ length: formInventoryCount }, (_, index) => '<label>Project detail ' + index +
          '<input form="signup" name="detail' + index + '" required></label>').join('') +
        '<input type="submit" value="Sign up" form="signup"></main></body></html>')
    } else if (req.url === '/public-form-submission') {
      publicFormSubmissions++
      res.end('This endpoint must not receive a public validation probe.')
    } else if (req.url === '/public-form') {
      const mode = publicFormMode
      res.setHeader('content-type', 'text/html')
      if (mode === 'inventory') {
        res.end('<!doctype html><title>Project forms</title><main><h1>Project forms</h1>' + '<form></form>'.repeat(41) + '</main>')
        return
      }
      res.end('<!doctype html><html lang="en"><head><title>Public form fixture</title></head><body><main><h1>Public form fixture</h1>' +
        (mode === 'unrelated' || mode === 'hidden' ? '<form id="other"><label>Other email<input name="other" required></label><button>Other form</button></form>' : '') +
        '<form id="primary"' + (mode === 'hidden' ? ' hidden' : '') + '>' + (publicFormExternal ? '</form>' : '') + '<label>Email<input name="email" aria-required="true"' +
        (publicFormExternal ? ' form="primary" aria-errormessage="error"' : '') +
        (mode === 'native' ? ' required' : '') + (mode === 'prefilled' ? ' value="PRIVATE_FORM_VALUE@example.test"' : '') +
        '></label><button type="submit"' + (publicFormExternal ? ' form="primary"' : '') + '>Subscribe</button><p role="alert" id="error" hidden></p>' + (publicFormExternal ? '' : '</form>') +
        (extraPublicForm ? '<form id="secondary"><label>Contact email<input name="contact" aria-required="true"></label>' +
          '<button type="submit">Contact us</button></form>' : '') +
        '<script>const form=document.getElementById("primary"),mode=' + JSON.stringify(mode) + ';window.validationCalls=0;' +
        'const secondary=document.getElementById("secondary");if(secondary)secondary.onsubmit=e=>e.preventDefault();' +
        'form.onsubmit=e=>{if(e.defaultPrevented)return;window.validationCalls++;e.preventDefault();' +
        'if(mode==="blocked")fetch("/public-form-submission",{method:"POST",body:"unauthorized"}).catch(()=>{});' +
        'if(mode==="socket")new WebSocket("wss://example.com/public-form-submission");' +
        'if(mode==="peer")new RTCPeerConnection();if(mode==="popup")window.open("/public-form-submission");' +
        'if(mode==="replacement"){const replacement=form.cloneNode(true),error=replacement.querySelector("#error");error.hidden=false;error.textContent="Email is required";form.replaceWith(replacement)}' +
        'if(mode==="outside")setTimeout(()=>{const p=document.createElement("p");p.setAttribute("role","alert");p.textContent="Error outside the form";document.body.append(p)},100);' +
        'if(mode==="slow"||mode==="healthy")setTimeout(()=>{const p=document.getElementById("error");p.hidden=false;p.textContent="Email is required"},mode==="slow"?1400:100)};</script>' +
        '</main></body></html>')
    } else if (req.url?.startsWith('/pagespeed-fixture')) {
      if (pageSpeedMode === 'refused' || pageSpeedMode === 'unavailable') {
        res.statusCode = pageSpeedMode === 'refused' ? 403 : 503
        res.end(JSON.stringify({ error: 'Fixture provider unavailable' })); return
      }
      const failed = pageSpeedMode === 'failed'
      const mobile = new URL(req.url!, 'http://fixture.test').searchParams.get('strategy') === 'mobile'
      const failedResources = failed || mobile && mobileResourceMode === 'failed'
      const missingResources = pageSpeedMode === 'missing' || mobile && mobileResourceMode === 'missing'
      const requestedResourcePage = new URL(req.url!, 'http://fixture.test').searchParams.get('url')
      const differentResources = pageSpeedMode === 'different-resources' || mobile && mobileResourceMode === 'different' ||
        resourcePeerCriteria && requestedResourcePage === origin + '/performance-peer'
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ lighthouseResult: {
        ...(pageSpeedRuntime ? { runtimeError: { code: pageSpeedRuntime } } : {}),
        ...(performanceScopeMode === 'undated' ? {} : { fetchTime: new Date(Date.now() +
          (performanceScopeMode === 'stale' ? -86_400_000 : performanceScopeMode === 'future' ? 86_400_000 : 0)).toISOString() }),
        ...(performanceScopeMode === 'missing' ? {} : { requestedUrl: requestedResourcePage,
          finalUrl: performanceScopeMode === 'redirect' || performanceScopeMode === 'document-redirect' ? origin + '/changed-provider-destination' : requestedResourcePage,
          ...(performanceScopeMode === 'document-redirect' ? { mainDocumentUrl: origin + '/changed-provider-destination', finalDisplayedUrl: requestedResourcePage } : {}),
          ...(performanceScopeMode === 'auth-redirect' ? { mainDocumentUrl: origin + '/login?state=fixture-state', finalDisplayedUrl: requestedResourcePage } : {}),
          ...(requestedResourcePage === origin + '/performance-member' ? { finalUrl: origin + '/performance/login?next=%2Fperformance-member' } : {}),
          lighthouseVersion: performanceScopeMode === 'engine' ? '14.0.0' : '13.0.0',
          configSettings: { formFactor: mobile ? 'mobile' : 'desktop', throttlingMethod: 'simulate',
            ...(performanceScopeMode === 'device-conflict' ? { emulatedFormFactor: mobile ? 'desktop' : 'mobile' } : {}),
            throttling: { cpuSlowdownMultiplier: performanceScopeMode === 'profile' ? 1 : 4 } } }),
        categories: { performance: { score: failed ? 0.35 : pageSpeedMode === 'poor-score' ? 0.65 : 0.95 } }, audits: {
        ...(malformedPageSpeedAudit ? { 'unrelated-provider-diagnostic': { score: 5, numericValue: -1, details: [] } } : {}),
        ...(pageSpeedMode === 'missing-vitals' ? {
          'cumulative-layout-shift': { numericValue: 0, errorMessage: 'Controlled layout measurement failure' },
        } : pageSpeedMode === 'wrong-vital-evidence' ? {
          'largest-contentful-paint': { numericValue: 4.5, numericUnit: 'second', scoreDisplayMode: 'numeric' },
          'cumulative-layout-shift': { id: 'total-blocking-time', numericValue: 0, numericUnit: 'unitless', scoreDisplayMode: 'numeric' },
        } : {
          'largest-contentful-paint': { numericValue: pageSpeedMode === 'failed-vitals' ? 5000 : 1000, numericUnit: 'millisecond' },
          'cumulative-layout-shift': { numericValue: pageSpeedMode === 'failed-vitals' ? 0.3 : 0, numericUnit: 'unitless' },
        }),
        'first-contentful-paint': { numericValue: 500 }, 'total-blocking-time': { numericValue: 0 },
        ...(mobile && mobileTapMode !== 'missing' ? {
          [mobileTapMode === 'different' ? 'tap-targets' : 'target-size']: {
            score: mobileTapMode === 'failed' || mobileTapMode === 'both' ? 0 : 1, title: 'Touch target size and spacing',
            details: { items: mobileTapMode === 'failed' || mobileTapMode === 'both' ? [{}] : [] },
          },
          ...(mobileTapMode === 'swap' || mobileTapMode === 'both' ? {
            'tap-targets': { score: 0, title: 'Tap target spacing', details: { items: [{}] } },
          } : {}),
        } : {}),
        ...(missingResources ? {} : {
          [differentResources ? 'render-blocking-resources' : 'render-blocking-insight']: { score: failedResources ? 0 : 1, metricSavings: { FCP: failedResources ? 900 : 0 } },
          'unused-javascript': { score: failedResources ? 0 : 1, details: { overallSavingsBytes: failedResources ? 200_000 : 0 } },
          'unused-css-rules': { score: failedResources ? 0 : 1, details: { overallSavingsBytes: failedResources ? 80_000 : 0 } },
          ...(resourceImageMode ? Object.fromEntries(['uses-optimized-images', 'uses-webp-images', 'uses-responsive-images', 'efficient-animated-content']
            .flatMap((id, index) => {
              if (resourceImageMode?.startsWith('partial') && index > 0 || resourceImageMode === 'different-failure' && index !== 0 && index !== 2) return []
              const failing = resourceImageMode === 'original' && index < 2 || resourceImageMode === 'partial-failed' && index === 0 || resourceImageMode === 'different-failure' && index === 2
              return [[id, { score: failing ? 0 : 1, details: { overallSavingsBytes: failing ? 100_000 : 0 } }]]
            })) : differentResources ? Object.fromEntries(['uses-optimized-images', 'uses-webp-images', 'uses-responsive-images', 'efficient-animated-content']
            .map((id, index) => [id, { score: failedResources && index === 0 ? 0 : 1,
              details: { overallSavingsBytes: failedResources && index === 0 ? 150_000 : 0 } }])) : {
            'image-delivery-insight': { score: failedResources ? 0 : 1, details: { debugData: { wastedBytes: failedResources ? 150_000 : 0 } } },
          }),
        }),
      } }, ...(fieldDataMode ? fieldDataMode === 'foreign-origin' ? {
        originLoadingExperience: { id: 'https://other.example/', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 900 } } },
      } : { loadingExperience: { id: fieldDataMode === 'foreign-page' ? origin + '/unrelated-field-page' : requestedResourcePage,
        metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: fieldDataMode === 'healthy' ? 100 : 900 } } } } : {}) }))
    } else if (req.url === '/robots.txt') {
      res.setHeader('content-type', 'text/plain')
      res.end('User-agent: *\nDisallow: /private\nSitemap: ' + origin + '/sitemap.xml')
    } else if (req.url === '/sitemap.xml') {
      res.setHeader('content-type', 'application/xml')
      res.end('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + origin + '/</loc></url></urlset>')
    } else if (req.url === '/signup-reset' || req.url === '/signup-cleanup') {
      let body = ''
      for await (const chunk of req) body += chunk
      const operationId = (JSON.parse(body) as { operationId?: string }).operationId
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: req.url === '/signup-reset' || signupCleanupOk, operationId, settled: signupCleanupOk }))
    } else if (req.url === '/signup-submit') {
      expect(req.method).toBe('POST')
      signupSubmissions++
      for await (const chunk of req) void chunk
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: signupMode === 'success' }))
    } else if (req.url === '/signup-flow') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Signup fixture</title></head><body><main><h1>Signup fixture</h1>' +
        '<form><label>Email<input name="email" type="email"></label><button>Sign up</button></form>' +
        '<p id="completion"' + (signupMode === 'preexisting' ? '' : ' hidden') + '>Check your inbox</p>' +
        '<script>document.querySelector("form").onsubmit=async e=>{e.preventDefault();const r=await fetch("/signup-submit",' +
        '{method:"POST",body:new FormData(e.target)});const result=await r.json();if(result.ok)setTimeout(()=>{document.getElementById("completion").hidden=false},250)}</script>' +
        '</main></body></html>')
    } else if (req.url === '/cleanup') {
      let body = ''
      for await (const chunk of req) body += chunk
      const operationId = (JSON.parse(body) as { operationId: string }).operationId
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, operationId, settled: false }))
    } else if (req.url === '/canonical') {
      res.writeHead(404); res.end('Missing canonical destination')
    } else if (req.url?.startsWith('/_vercel/insights/script.js')) {
      const independent = req.url.includes('independent=1')
      if (!independent && trackingUnusableResponse === 'html') {
        res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Sign in</title><h1>Sign in</h1>')
        return
      }
      if (!independent && trackingUnusableResponse === 'empty') {
        res.writeHead(200, { 'content-type': 'application/javascript', 'content-length': '0' }).end()
        return
      }
      if (!independent && trackingUnusableResponse === 'script_mime') {
        res.writeHead(200, { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' }).end('No library')
        return
      }
      if (!independent && trackingUnusableResponse === 'network-authentication') {
        res.writeHead(511, { 'content-type': 'text/html' }).end('<h1>Network sign-in required</h1>')
        return
      }
      const repaired = independent ? independentActions === 'healthy' : trackingRepaired && !req.url.includes('watch-extra=1')
      res.setHeader('content-type', 'application/javascript')
      res.writeHead(repaired ? 200 : 503)
      res.end(repaired ? 'navigator.sendBeacon("/_vercel/insights/view", "PRIVATE_TRACKING_PAYLOAD")' : 'Library unavailable')
    } else if (req.url === '/purchase-entry' || req.url?.startsWith('/purchase-entry?flow=')) {
      const healthy = req.url === '/purchase-entry?flow=healthy' || req.url === '/purchase-entry' && checkoutJourneyHealthy
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Purchase fixture</title></head><body>' +
        '<h1>Canvas Tote</h1><p>$48</p>' +
        (checkoutJourneyAlternateControl ? '<button id="other-add" type="button">Add to cart</button>' : '') +
        (checkoutJourneyOriginalHidden ? '' : '<button id="add" type="button">Add to cart</button>') +
        '<div id="CartDrawer" hidden><p>Item added</p><p>Your cart (1)</p></div><footer>Pay securely with Shop Pay</footer>' +
        (healthy ? '<script>document.querySelectorAll(' + JSON.stringify(checkoutJourneyAlternateControl
          ? checkoutJourneyOriginalAlsoHealthy ? '#other-add,#add' : '#other-add' : '#add') +
          ').forEach(button=>{button.onclick=()=>{const frame=document.createElement("iframe");frame.src=' +
          JSON.stringify(checkoutJourneyDestination) + ';frame.style="width:350px;height:600px";document.body.append(frame)}})</script>' : '') +
        '</body></html>')
    } else if (req.url === '/checkout' || req.url === '/checkout/other') {
      res.setHeader('content-type', 'text/html')
      if (req.url === unavailableCheckoutDestination) {
        res.writeHead(503).end('<h1>Service unavailable</h1>')
        return
      }
      res.end('<!doctype html><html lang="en"><head><title>Checkout</title></head><body><h1>Checkout</h1><label>Email <input type="email" autocomplete="email"></label></body></html>')
    } else if (req.url?.startsWith('/nested/checkout-new-')) {
      res.setHeader('content-type', 'text/html'); res.end('<h1>Available public destination</h1>')
    } else if (['/nested/checkout-destination', '/nested/login-destination', '/nested/preview.png', '/nested/canonical-target'].includes(req.url ?? '')) {
      if (destinationSignIn && ['/nested/checkout-destination', '/nested/login-destination'].includes(req.url ?? '')) {
        res.writeHead(302, { location: '/login?destinations' }); res.end(); return
      }
      res.setHeader('content-type', req.url?.endsWith('/preview.png') ? 'image/png' : 'text/html')
      res.writeHead(req.method === 'HEAD' || destinationsRepaired ? 200 : 404)
      res.end(destinationsRepaired && req.url?.endsWith('/preview.png')
        ? Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=', 'base64')
        : destinationsRepaired ? 'Available destination' : 'Missing destination')
    } else if (req.url?.startsWith('/other/') || ['/checkout-destination', '/login-destination', '/preview.png'].includes(req.url ?? '')) {
      res.setHeader('content-type', req.url?.endsWith('/preview.png') ? 'image/png' : 'text/html')
      res.end('A competing healthy destination')
    } else if (req.url === '/independent-entry') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful service for teams</title><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<script src="/_vercel/insights/script.js?independent=1"></script></head><body><header' + (independentActions === 'missing' ? ' hidden' : '') + '><a id="prices" href="/independent-pricing">Pricing</a></header>' +
        '<main><h1>Useful service for your team</h1><p>Plan useful work and choose the right next step.</p>' +
        '<form id="independent-form"><label>Email<input type="email" name="email" style="font-size:' + (independentActions === 'healthy' ? 16 : 12) + 'px"></label></form>' +
        '<button id="independent-control"' + (independentActions === 'healthy' ? ' aria-label="Open details"' : '') + '><svg aria-hidden="true" width="20" height="20"><rect width="20" height="20"/></svg></button>' +
        (independentActions === 'missing' ? '' : '<a id="primary" href="/independent-action">Get started free</a>') +
        '<div hidden>' + (independentInventoryBound ? '<a href="/details">Details</a>'.repeat(10_001) : 'Large retained DOM content. '.repeat(45_000)) + '</div></main></body></html>')
    } else if (req.url === '/independent-action' || req.url === '/independent-pricing') {
      res.setHeader('content-type', 'text/html')
      res.writeHead(independentActions === 'healthy' ? 200 : 404)
      res.end(independentActions === 'healthy' ? '<!doctype html><main><h1>' + (req.url.endsWith('pricing') ? 'Pricing plans for teams' : 'Get started with your team') + '</h1><p>Review the available information.</p></main>' : 'Missing destination')
    } else if (req.url === '/destinations') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Destination fixture</title><template><base href="' + destinationOrigin + '/template/"></template>' +
        '<noscript><base href="' + destinationOrigin + '/fallback/"></noscript><base href="' + destinationOrigin + destinationBasePath + '"><meta property="og:image" content="preview.png"><link rel="canonical" href="canonical-target"></head>' +
        '<body><noscript><form><input name="email"><button>Sign up</button></form>' +
        Array.from({ length: 10 }, (_, index) => '<a href="login-inactive-' + index + '">Sign in</a>').join('') + '</noscript>' +
        '<template><form><input name="company"><button>Get started free</button></form></template>' +
        '<main><h1>Destination fixture</h1>' +
        (destinationExtraActions ? Array.from({ length: 10 }, (_, index) => '<a href="checkout-new-' + index + '">Subscribe</a>').join('') : '') +
        '<a href="checkout-destination">Subscribe</a><a href="login-destination">Log in</a>' +
        (destinationLarge ? '<div hidden>' + 'Large retained DOM content. '.repeat(50_000) + '</div>' : '') + '</main></body></html>')
    } else if (req.url === '/structured-isolation') {
      res.setHeader('content-type', 'text/html')
      const product = { '@context': 'https://schema.org', '@type': 'Product', '@id': structuredPhase === 'changed' ? '#other' : '#product',
        name: 'Useful service', offers: { '@type': 'Offer',
          price: structuredPhase === 'missing-property' ? undefined : structuredPhase === 'failed' ? 'free' : '12' },
        url: structuredPhase === 'different-property' ? 'invalid' : origin + req.url }
      res.end('<!doctype html><html lang="en"><head>' + '<meta name="fixture" content="bounded">'.repeat(257) + '<title>Structured information</title>' +
        '<script type="application/ld+json">' + JSON.stringify(product) + '</script><script type="application/ld+json">{"@type":</script>' +
        '</head><body><main><h1>Product details ' + 'Detailed product information. '.repeat(400) + '</h1><p>Useful service</p>' +
        (structuredLarge ? '<div hidden>' + 'x'.repeat(1_100_000) + '</div>' : '') + '</main></body></html>')
    } else if (req.url === '/tracking-markup') {
      const declaration = markupMode === 'ga'
        ? '<script type="text/plain" src="https://www.googletagmanager.com/gtag/js?id=G-PRIVATE_MARKUP_KEY"></script>'
        : ''
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Native markup fixture</title>' +
        '<script type="application/ld+json">{}</script>'.repeat(51) + declaration +
        (markupMode === 'prose' ? '<!-- PostHog example --><script type="application/ld+json">{"description":"A guide to Mixpanel"}</script>' : '') +
        '</head><body><main><h1>A useful public page</h1><p>Useful service information for visitors.</p>' +
        '<a href="/tracking-markup-peer">Compare the other public page</a>' +
        (markupMode === 'prose' ? '<p>Compare Plausible and PostHog.</p><a href="/guides/googletagmanager">Read the setup guide</a>' : '') +
        (markupMode === 'unavailable' ? '<script type="application/json">"' + 'x'.repeat(1_100_000) + '"</script>' : '') +
        (markupMode === 'late-tag' || markupMode === 'large-prose' ? '<div hidden>' + 'x'.repeat(1_100_000) + '</div>' : '') +
        (markupMode === 'late-tag' ? '<script type="text/plain" src="https://www.googletagmanager.com/gtm.js?id=GTM-PRIVATE_MARKUP_KEY"></script>' : '') +
        '</main></body></html>')
    } else if (req.url === '/tracking-markup-peer') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Public measurement reference</title>' +
        '<script type="text/plain" src="https://us-assets.i.posthog.com/static/array.js?key=PRIVATE_MARKUP_PEER"></script></head>' +
        '<body><main><h1>Measurement reference</h1><p>A separate public page for site visitors.</p></main></body></html>')
    } else if (req.url === '/tracking-request-scope') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Tracking requests</title>' +
        '<script src="/_vercel/insights/script.js?project=PRIVATE_ORIGINAL"></script>' +
        (extraTrackingLibrary ? '<script src="/_vercel/insights/script.js?watch-extra=1&project=PRIVATE_OTHER"></script>' : '') +
        '</head><body><main><h1>Tracking requests</h1><p>Useful information for site visitors.</p></main></body></html>')
    } else if (req.url === '/tracking') {
      res.setHeader('content-type', 'text/html')
      const burst = trackingFlood ? `<script>for(let i=0;i<=${MAX_TRACKING_REQUESTS};i++) navigator.sendBeacon("/_vercel/insights/view?burst="+i,"PRIVATE_TRACKING_PAYLOAD")</script>` : ''
      res.end('<!doctype html><html lang="en"><head><title>Tracking fixture</title>' + (trackingEnabled ? '<script src="/_vercel/insights/script.js?project=' + trackingProject + '"></script>' : '') + burst + '</head>' +
        '<body><main><h1>Tracking fixture</h1><a href="#details"' + (trackingEnabled ? ' onclick="event.preventDefault();const move=()=>location.hash=\'details\';' +
          'const s=document.createElement(\'script\');s.src=\'/_vercel/insights/script.js?phase=action&project=' + trackingActionProject + '\';' +
          (trackingActionAfterNavigation ? 'move();setTimeout(()=>document.head.append(s),50)' : 's.onload=s.onerror=move;document.head.append(s)') + '"' : '') +
        '>' + (trackingAlternateControl ? 'Book a demo' : 'Get started') + '</a><section id="details">Useful details</section></main></body></html>')
    } else if (req.url === '/profile-independent') {
      if (/iPhone/i.test(req.headers['user-agent'] ?? '') && mobileProfileGate) {
        mobileProfileWaiting = true
        await mobileProfileGate
      }
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
        '<body><main><h1>Useful service for teams</h1><label>Email<input type="email" name="email" style="font-size:12px"></label></main>' +
        '<button aria-label="First action" style="display:block;width:10px;height:10px;padding:0"></button><button aria-label="Second action" style="display:block;width:10px;height:10px;padding:0"></button>' +
        '<script>console.error("Controlled repeated profile error");if(/iPhone/i.test(navigator.userAgent))console.error("Controlled mobile profile error")</script></body></html>')
    } else if (req.url === '/independent-copy') {
      res.setHeader('content-type', 'text/html')
      if (independentCopy === 'unavailable') { res.writeHead(503); res.end('Unavailable'); return }
      const headline = independentCopy === 'healthy' ? 'Prepare useful reports for engineering teams' : 'Welcome to the best and fastest platform'
      const introduction = independentCopy === 'healthy' ? 'Prepare a clear record for every project.' : 'Additional product details.'
      const copy = independentCopy === 'healthy' ? 'Every project has a clear record of its results.' : 'Start a free trial. Hello {{customer_name}}.'
      res.end('<!doctype html><html lang="en"><head><title>Project reports</title></head><body><main><h1>' + headline + '</h1><p>' + introduction + '</p>' +
        '<h2>Details</h2><p>' + copy + '</p><p>' + 'Useful project records for the team. '.repeat(10) + '</p>' +
        '<div hidden>' + 'Large unobserved DOM content. '.repeat(45_000) + '</div></main></body></html>')
    } else if (req.url === '/action-hierarchy') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful service for teams</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
        'body{background:white}a{display:block;width:max-content;margin:12px 0;padding:12px 20px;font:600 16px Arial;background:#174ba5;color:white;border:1px solid #174ba5}' +
        (actionHierarchy === 'secondary' ? '.secondary{background:transparent;color:#174ba5;border-color:transparent}' : '') +
        (actionHierarchy === 'complex' ? 'a{background-image:linear-gradient(#174ba5,black)}' : '') +
        '</style></head><body><main><h1>Useful service for teams</h1><p>Choose your next step.</p>' +
        '<a href="#signup">Get started</a><a class="secondary" href="#demo">Request demo</a><a class="secondary" href="#pricing">Pricing</a>' +
        '<section id="signup">Start using this service.</section><section id="demo">Review the product demonstration.</section><section id="pricing">Review pricing details.</section>' +
        '<div hidden>' + (actionHierarchyBound === 'bytes' ? 'Large retained DOM content. '.repeat(45_000) : actionHierarchyBound === 'records' ? '<img alt="">'.repeat(10_001) : '') + '</div></main></body></html>')
    } else if (req.url === '/mobile-placement') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful reports for teams</title><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<style>body{margin:0}main{min-height:850px}a{position:absolute;display:block;left:20px;top:' +
        (mobilePlacement === 'failed' ? 24 : 350) + 'px}</style></head><body><main>' +
        '<h1 style="margin-top:72px">Useful reports for teams</h1><p>' +
        'Create and share project reports with the people who need them. Add source notes, compare updates, and prepare a weekly summary that shows where your team needs help. '.repeat(3) +
        '</p><a id="primary" href="' +
        (mobilePlacement === 'replaced' ? '#contact' : '#signup') + '">Get started free</a>' +
        '<section id="signup">Start an account</section><section id="contact">Contact the team</section></main></body></html>')
    } else if (req.url === '/input-sizing') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Useful signup information</title><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<style>input{font-size:16px}#original input{font-size:' + (inputSizing === 'expanded' || inputSizing === 'restored' ? 16 : 12) + 'px}</style></head><body><main>' +
        '<h1>Useful information for your team</h1><p>Choose the information you want to receive about this service.</p>' +
        (inputSizing === 'removed' ? '' : '<form id="original"><label>Signup email<input type="' + (inputSizing === 'changed' ? 'text' : 'email') +
          '" name="' + (inputSizing === 'expanded' ? 'replacement-email' : 'email') + '"></label></form>') +
        '<form id="footer"><label>Newsletter email<input type="email" name="email"></label></form>' +
        (inputSizing === 'expanded' ? '<form id="additional"><label>Another field<input type="text" name="another"></label></form>' : '') + '</main></body></html>')
    } else if (req.url === '/keyboard-components') {
      res.setHeader('content-type', 'text/html')
      const contents = (fixed: boolean) => '<style>button{outline:none;clip-path:' + (fixed ? 'none' : 'inset(0)') +
        '}button:focus-visible{outline:3px solid blue;box-shadow:none}</style><button id="action">Action</button>' +
        '<input type="radio" name="choice" aria-label="First choice" checked><input type="radio" name="choice" aria-label="Second choice">'
      const frame = componentKeyboard === 'healthy' ? '<iframe title="Embedded fixture" srcdoc="<button>Embedded control</button>"></iframe>' : ''
      const cover = componentKeyboard === 'covered' ? '<div style="position:fixed;inset:0;z-index:10;background:white"></div>' : ''
      res.end('<!doctype html><html lang="en"><head><title>Component keyboard fixture</title></head><body><main><h1>Component controls</h1>' +
        '<a href="#details">Learn more</a><section id="details">Public component controls</section><x-controls id="first"></x-controls>' +
        frame + '<x-controls id="second"></x-controls></main>' + cover + '<script>' +
        'document.getElementById("first").attachShadow({mode:"open"}).innerHTML=' + JSON.stringify(contents(componentKeyboard !== 'failed')) + ';' +
        'document.getElementById("second").attachShadow({mode:' + JSON.stringify(componentKeyboard === 'closed' ? 'closed' : 'open') + '}).innerHTML=' +
        JSON.stringify(contents(componentKeyboard === 'healthy' || componentKeyboard === 'covered')) + '</script></body></html>')
    } else if (req.url === '/keyboard-entry') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Keyboard entry</title></head><body><script>location.replace("/keyboard")</script></body></html>')
    } else if (req.url === '/keyboard') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html lang="en"><head><title>Keyboard fixture</title><style>' +
        'body{background:white;padding:20px}#first,#second{outline:none;box-shadow:none;border:0 solid red;text-decoration:none red;-webkit-text-fill-color:black;transition:opacity 150ms}#first:focus-visible,#second:focus-visible{border-color:blue;text-decoration-color:blue;color:blue}' +
        '#first::after{content:"";display:block;width:0;height:0}#first:focus-visible::after{background:blue}' +
        '.second-field{display:inline-block;padding:8px}#first:focus-visible,.second-field:focus-within {' +
        'box-shadow:' + ({ missing: '0 0 0 3px white', covered: '0 0 0 4px white,0 0 0 3px rgba(0,0,255,.65)',
          repaired: '0 0 0 2px white,0 0 0 4px rgba(0,0,255,.65)' }[focusRing]) +
        '}#second:focus-visible span{color:blue}#second:focus-visible::after{background:blue}</style></head><body><main><h1>Keyboard fixture</h1><button id="first">First</button><div class="second-field"><button id="second" aria-label="Second">Second<span hidden>Hidden detail</span></button></div>' +
        '<button id="options" aria-haspopup="menu" aria-controls="menu">Options</button><div role="menu" id="menu" hidden>' +
        '<button role="menuitem" tabindex="-1" id="item-one">One</button><button role="menuitem" tabindex="-1" id="item-two">Two</button></div>' +
        '<script>const t=document.getElementById("options"),m=document.getElementById("menu"),items=[...m.querySelectorAll("button")];' +
        't.onclick=()=>{m.hidden=false;items[0].focus()};m.onkeydown=e=>{if(e.key==="ArrowDown"||e.key==="ArrowUp")' +
        '{e.preventDefault();items[(items.indexOf(document.activeElement)+1)%2].focus()};if(e.key==="Escape"){m.hidden=true;' +
        (restorationRepaired ? 't.focus()' : 'document.activeElement.blur()') + '}}</script></main></body></html>')
    } else if (req.url === '/availability-gate/login') {
      res.setHeader('content-type', 'text/html')
      res.end('<!doctype html><html><head><title>Sign in to continue</title></head><body><h1>Sign in</h1></body></html>')
    } else {
      if (req.url === '/' && availabilityRedirect) {
        if (availabilityRedirect === 'challenge') res.setHeader('cf-mitigated', 'challenge')
        res.writeHead(302, { location: availabilityRedirect === 'sign-in' ? '/availability-gate/login' : '/availability-gate/healthy' })
        res.end()
        return
      }
      res.setHeader('content-type', 'text/html')
      if (req.url === '/') res.statusCode = availabilityStatus
      if (req.url === '/' && availabilityInterrupted) {
        res.write('<!doctype html><title>Service temporarily unavailable</title>')
        setTimeout(() => res.destroy(), 20)
        return
      }
      if (req.url === '/' && availabilityHeading !== 'normal') {
        const prefix = '<html lang="en"><head><title>Useful service</title></head><body><main>'
        const label = '-->Page not found'
        const headingStart = prefix + '<h1><!--'
        const heading = availabilityHeading === 'article'
          ? headingStart + 'x'.repeat(64_000 - headingStart.length - label.length) + label + ' in the troubleshooting guide'
          : prefix + '<!--' + 'x'.repeat(64_000) + '--><h1>' + ({ 'late-missing': 'Page not found',
            'late-challenge': 'Verify you are human', 'oversized-label': 'x'.repeat(513) }[availabilityHeading])
        res.end('<!doctype html>' + heading + '</h1></main></body></html>')
        return
      }
      if (req.url === '/independent-page') res.statusCode = otherAvailabilityStatus
      if (availabilityChallenged && req.url === '/') res.setHeader('cf-mitigated', 'challenge')
      if (repairSiteHeaders && req.url === '/' && headerMode === 'healthy') {
        for (const [key, value] of Object.entries(healthyHeaders)) res.setHeader(key, value)
      }
      res.end('<!doctype html><html lang="en"><head><title>Execution fixture</title><link rel="canonical" href="/canonical"></head><body><main><h1>Execution fixture</h1></main><footer>Cloudflare and CAPTCHA resources</footer></body></html>')
    }
  })
  let worker: ReturnType<typeof startWorker> | undefined

  const realCreateAuditPage = pageSessions.createAuditPage
  function fixtureTransport() {
    return vi.spyOn(pageSessions, 'createAuditPage').mockImplementation((browser, url, options) => realCreateAuditPage(browser, url, {
      ...options, configurePage: async page => {
        // Serve controlled HTML through real Chromium. Retain the production
        // mutation guard rather than granting the fixture implicit submission consent.
        await page.route(/^https?:\/\/example\.com\//, async route => {
          if (postClickEarly && new URL(route.request().url()).pathname === '/post-click-script.js') { postClickPendingRoutes.add(route); return }
          if (classifyTrackingEndpoint(route.request().url(), route.request().resourceType(), origin)?.role === 'event') return route.fallback()
          const fulfill = async () => {
            const request = route.request()
            const response = await fetch(request.url(), { method: request.method(), body: request.postDataBuffer() ?? undefined, redirect: 'manual',
              headers: { 'user-agent': request.headers()['user-agent'] ?? '',
                ...(request.method() === 'POST' ? { 'content-type': request.headers()['content-type'] ?? 'application/json' } : {}) } })
            await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() })
          }
          if (options.journeySafe || options.buyPath) await applyJourneyRouteGuards(route, fulfill)
          else await fulfill()
        })
        // The fixture's own authorization and request guard runs before transport.
        await options.configurePage?.(page)
      },
    }))
  }

  /** Independent workflows get their own inventory and normal monitoring defaults. */
  async function withNativeScenario(run: (scope: { projectId: string; userId: string }) => Promise<void>) {
    const identity = randomUUID()
    const userId = 'native-owner-' + identity, projectId = 'native-site-' + identity
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test', emailVerified: true, auditsLimit: 100 } })
    try {
      await prisma.project.create({ data: { id: projectId, userId, name: 'Independent native fixture', url: origin + '/', canonicalHost: 'example.com' } })
      await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))
      releaseResources()
      await run({ projectId, userId })
    } finally { await prisma.user.delete({ where: { id: userId } }) }
  }

  /** These fixtures exercise native document and HTTP facts. Unrelated work
   * settles as unavailable through the coordinator, never as passing evidence. */
  async function completeDocumentScope(auditId: string, timeout = 25_000, module?: 'measurement') {
    const startedAt = Date.now()
    const documentWork = ['http', 'browser', 'check', 'finalize', 'discovery']
    const retainedWork = module ? documentWork : [...documentWork, 'bindings', 'search', 'search-resources', 'cross-page']
    await vi.waitFor(async () => {
      await prisma.auditExecutionTask.updateMany({ where: { auditId,
        OR: [{ workKind: { notIn: retainedWork } }, ...(module ? [{ workKind: 'check', NOT: { targetKey: { endsWith: ':' + module } } }] : [])],
        workState: { notIn: ['COMPLETED', 'BLOCKED', 'EXHAUSTED'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(auditId))
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'finalize' } }))
        .toMatchObject({ workState: 'COMPLETED' })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date), reportCompleteness: 'PARTIAL' })
    }, { timeout, interval: 250 }).catch(async error => {
      await diagnostics()
      throw error
    })
    if (process.env.FIXFLAGS_EXECUTION_PROFILE === 'true') await diagnostics()

    async function diagnostics() {
      const tasks = await prisma.auditExecutionTask.findMany({
        where: { auditId, workKind: { not: null }, workState: { not: 'COMPLETED' } },
        select: { id: true, targetKey: true, workKind: true, workState: true, workErrorCode: true, workDependencies: true,
          workGeneration: true, workAttempts: true, workDispatchState: true, workDispatchLeaseUntil: true,
          workRetryAt: true, workLeaseUntil: true, createdAt: true, updatedAt: true },
      })
      const events = await prisma.auditPipelineEvent.findMany({ where: { auditId, event: 'task_observation_committed' },
        orderBy: { sequence: 'asc' }, select: { detail: true, occurredAt: true } })
      const timings = new Map<string, { kind: string; recordedAt: number }>()
      for (const event of events) {
        const detail = event.detail as { taskId?: string; kind?: string; generation?: number }
        if (!detail?.taskId || detail.generation === undefined) continue
        timings.set(detail.taskId + '-g' + detail.generation, { kind: detail.kind ?? '', recordedAt: event.occurredAt.getTime() })
      }
      const queues = await Promise.all(Object.keys(TASK_QUEUES).map(async resource => {
        const queue = getAuditTaskQueue(resource as keyof typeof TASK_QUEUES)
        const active = await queue.getActive()
        const completed = (await queue.getCompleted(0, 99)).filter(job => job.data.auditId === auditId)
        const retainedTimings = [...completed, ...active.filter(job => job.data.auditId === auditId)].flatMap(job => {
          const timing = timings.get(job.id ?? '')
          return timing && job.processedOn !== undefined ? [{ taskId: job.data.taskId, generation: job.data.generation, kind: timing.kind,
            beforeNoticeMs: Math.max(0, timing.recordedAt - job.processedOn),
            noticeToAckMs: Math.max(0, (job.finishedOn ?? Date.now()) - timing.recordedAt),
          }] : []
        })
        return { resource, paused: await queue.isPaused(), counts: await queue.getJobCounts('active', 'waiting', 'prioritized', 'failed'),
          retainedTimingSample: { count: retainedTimings.length,
            beforeNoticeMs: retainedTimings.reduce((sum, timing) => sum + timing.beforeNoticeMs, 0),
            noticeToAckMs: retainedTimings.reduce((sum, timing) => sum + timing.noticeToAckMs, 0),
            slowestAcknowledgements: retainedTimings.sort((left, right) => right.noticeToAckMs - left.noticeToAckMs).slice(0, 5),
          },
          active: await Promise.all(active.map(async job => ({ id: job.id, timestamp: job.timestamp, processedOn: job.processedOn,
            task: await prisma.auditExecutionTask.findUnique({ where: { id: job.data.taskId }, select: { targetKey: true,
              workState: true, workKind: true, updatedAt: true, audit: { select: { id: true, status: true, projectId: true } } } }),
          }))),
        }
      }))
      console.log('Document execution diagnostics', JSON.stringify({ auditId, elapsedMs: Date.now() - startedAt,
        timingBoundary: 'Retained jobs matched by task and generation. The observation notice uses a database transaction timestamp; notice-to-ack includes commit, lease cleanup and continuation, rather than measuring an exact durable commit boundary.',
        audit: await prisma.audit.findUnique({ where: { id: auditId }, select: { url: true, status: true, createdAt: true, startedAt: true } }),
        states: tasks.reduce<Record<string, number>>((counts, task) => {
          const state = task.workState ?? 'null'; counts[state] = (counts[state] ?? 0) + 1; return counts
        }, {}),
        tasks: tasks.filter(task => !['BLOCKED', 'EXHAUSTED'].includes(task.workState ?? '')), queues,
      }))
    }
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(url.pathname))
      throw new Error('Use scripts/verify-progressive-execution.mjs to create disposable execution resources')
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as { port: number }
    const nativeFetch = globalThis.fetch
    // Only transport is replaced. Public URL validation, HTTP/body collection,
    // task ownership, queues, evaluator threads and database projections are real.
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (url.hostname === 'www.googleapis.com' && url.pathname === '/pagespeedonline/v5/runPagespeed' && pageSpeedMode)
        return nativeFetch(`http://127.0.0.1:${address.port}/pagespeed-fixture?strategy=${url.searchParams.get('strategy')}&url=${encodeURIComponent(url.searchParams.get('url') ?? '')}`, init)
      if (![origin, destinationOrigin, 'http://example.com'].includes(url.origin)) throw new Error('External service unavailable in this fixture')
      const headers = new Headers(init?.headers)
      headers.set('x-fixture-protocol', url.protocol)
      return nativeFetch(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, { ...init, headers })
    })
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test', emailVerified: true, auditsLimit: 100 } })
    await prisma.project.create({ data: { id: projectId, userId, name: 'Execution fixture', url: origin + '/', canonicalHost: 'example.com' } })
    await getAuditTaskQueue('browser').pause()
    await pauseExternalQueues()
    await getAuditBrowser()
    // Initialize the real development parser with the other fixture resources.
    // Scenario deadlines then exercise work on the initialized worker fixture.
    await cpu.parseMetadataIsolated('<!doctype html><html lang="en"><head><title>Native worker fixture</title></head><body><h1>Native worker fixture</h1></body></html>', origin + '/', Date.now() + 20_000)
    worker = startWorker()
    await worker.waitUntilReady()
    const diagnostics = getBrowserDiagnostics()
    await touchWorkerHeartbeat({ browserOk: diagnostics.connected, activeBrowserContexts: diagnostics.activeContexts, queueState: 'idle' })
  }, 30_000)

  afterAll(async () => {
    releaseResources()
    await worker?.close()
    await clearWorkerHeartbeat()
    await closeBrowser()
    // A focused test may never reach the scenario that resumes these queues.
    // Release the fixture's broker pause before closing the shared Redis client.
    await getAuditTaskQueue('browser').resume()
    await resumeExternalQueues()
    for (const queue of [getAuditQueue(), ...(Object.keys(TASK_QUEUES) as Array<keyof typeof TASK_QUEUES>).map(getAuditTaskQueue)]) {
      const client = await queue.client
      await queue.close()
      client.disconnect()
    }
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    vi.unstubAllGlobals()
    await prisma.$disconnect()
  }, 30_000)

  it('reads the execution ledger from the fully migrated disposable database', async () => {
    const url = new URL(process.env.DATABASE_URL!)
    expect(['localhost', '127.0.0.1']).toContain(url.hostname)
    expect(url.pathname).toMatch(/^\/fixflags_execution_test_[a-f0-9]{32}$/)
    expect(await prisma.auditVerifierExecution.count()).toBe(0)
    expect(await prisma.auditPipelineEvent.count()).toBe(0)
  })

  it('learns a customer journey through the browser worker and freezes its source in the next check', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    const pageUrl = origin + '/journey-focus'
    try {
      await getAuditTaskQueue('browser').resume()
      const first = await requestSiteRun({ projectId, userId, url: pageUrl, outcomeIds: [], source: 'WEB', scope: 'SITE' })
      await vi.waitFor(async () => {
        expect(await prisma.auditVerificationReceipt.findFirst({
          where: { auditId: first.auditId!, targetKey: JOURNEY_FOCUS_OBSERVATION },
        })).toMatchObject({ taskId: expect.any(String), pageUrl, detail: { focus: 'CONTACT', observedAt: expect.any(String) } })
      }, { timeout: 25_000, interval: 150 })
      await completeDocumentScope(first.auditId!)
      const next = await requestSiteRun({ projectId, userId, url: pageUrl, outcomeIds: [], source: 'WEB', scope: 'SITE' })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: next.auditId! } })).toMatchObject({ journeyPriority: ['contact-support'] })
      await completeDocumentScope(next.auditId!)
    } finally { transport.mockRestore() }
  }), 75_000)

  it('carries a public homepage name from Chromium into private owner Settings', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    showSiteName = true
    const pageUrl = origin + '/'
    try {
      await getAuditTaskQueue('browser').resume()
      const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE' })
      await completeDocumentScope(run.auditId!)
      const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({
        where: { auditId: run.auditId!, targetKey: SITE_NAME_OBSERVATION },
      })
      expect(receipt).toMatchObject({ taskId: expect.any(String), pageUrl, scopeKey: 'product',
        detail: { version: 1, name: 'Northside Bookkeeping', observedAt: expect.any(String) } })
      const settings = await loadSiteHome(projectId, { ownerEvidence: true, readScope: 'settings', connections: Promise.resolve(null) })
      expect(settings).toMatchObject({ site: { name: 'Independent native fixture' },
        settings: { observedSiteName: { name: 'Northside Bookkeeping', observedAt: expect.any(String) } } })
      expect((await loadSiteHome(projectId))?.settings.observedSiteName).toBeUndefined()
    } finally { showSiteName = false; transport.mockRestore() }
  }), 60_000)

  it.each([
    [200, 'passed', 'success'], [503, 'attention', 'http_error'],
  ])('records the first available provisional preview before analysis completes (HTTP %s)', async (status, result, kind) => {
    const since = new Date()
    const visitorKey = randomUUID()
    const transport = fixtureTransport()
    // The web request cookie boundary is outside this worker integration.
    const allowance = vi.spyOn(auditUsage, 'checkAnonymousAuditAllowed').mockResolvedValue({ allowed: true })
    const claimCookie = vi.spyOn(auditUsage, 'trackAnonymousAuditId').mockResolvedValue(undefined)
    const browserQueue = getAuditTaskQueue('browser')
    await browserQueue.pause()
    availabilityStatus = status
    releaseResources()
    let auditId: string | undefined
    let recheckId: string | undefined
    try {
      const admitted = await createAndEnqueueAudit({ admission: { kind: 'new-check' }, url: origin + '/', visitorKey })
      auditId = admitted.auditId
      const key = publicPreviewEventKey(auditId)
      const selectPreview = () => prisma.siteLifecycleEvent.findUnique({ where: { idempotencyKey: key } })
      await vi.waitFor(async () => expect(await selectPreview()).toMatchObject({ name: 'public_preview_available',
        userId: null, projectId: null, properties: null }), { timeout: 20_000, interval: 150 })
      const firstReceipt = await selectPreview()
      const access = await resolveSiteAccess(admitted.siteId, { sessionKey: visitorKey })
      expect(access.ok).toBe(true)
      if (!access.ok) throw new Error('The starting visitor could not access the admitted Site')
      expect(await resolveSiteAccess(admitted.siteId, { sessionKey: randomUUID() })).toMatchObject({ ok: false })
      expect(readSitePreview(await loadSiteResultsGate(access.site, false), admitted.siteId)).toMatchObject({ state: 'running',
        observations: [{ check: 'page-response', result, pageResponse: { kind, status } }] })
      const funnel = await loadSiteFirstValueFunnel(since)
      expect(funnel).toMatchObject({ analysisCompleted: 0, publicPreview: { trackedStarts: 1,
        available: 1, medianMs: expect.any(Number), p90Ms: expect.any(Number) } })

      await browserQueue.resume()
      if (status === 200) await vi.waitFor(async () => expect((await loadSiteResultsGate(access.site, false)).observations)
        .toContainEqual({ check: 'title-presence', result: expect.any(String) }), { timeout: 25_000, interval: 150 })
      await completeDocumentScope(auditId)
      const ready = readSitePreview(await loadSiteResultsGate(access.site, false), admitted.siteId)
      expect(ready).toMatchObject({ state: 'ready', limitedCoverage: status === 503 })
      expect(await selectPreview()).toEqual(firstReceipt)
      const viewer = { userId: null, visitorKey, anonymousAuditIds: [auditId] }
      if (status === 200) {
        expect(ready).not.toHaveProperty('retryAuditId')
        await expect(retryAudit(auditId, viewer)).rejects.toMatchObject({ status: 409 })
        return
      }

      expect(ready).toMatchObject({ retryAuditId: auditId })
      await expect(retryAudit(auditId, { ...viewer, anonymousAuditIds: [] })).rejects.toMatchObject({ status: 403 })
      await expect(retryAudit(auditId, { ...viewer, visitorKey: randomUUID() })).rejects.toMatchObject({ status: 409 })
      availabilityStatus = 200
      const recheck = await retryAudit(auditId, viewer)
      recheckId = recheck.auditId!
      expect(recheck).toMatchObject({ reused: false, siteId: admitted.siteId })
      expect(await retryAudit(auditId, viewer)).toMatchObject({ reused: true, auditId: recheckId })
      await completeDocumentScope(recheckId)
      const refreshed = await resolveSiteAccess(admitted.siteId, { sessionKey: visitorKey })
      if (!refreshed.ok) throw new Error('The initiating browser lost its preview after the recheck')
      const latest = await loadSiteResultsGate(refreshed.site, false)
      expect(latest).toMatchObject({ state: 'ready', observations: expect.arrayContaining([
        { check: 'page-response', result: 'passed', pageResponse: { kind: 'success', status: 200 } },
      ]) })
      expect(latest).not.toHaveProperty('retryAuditId')
      await expect(retryAudit(recheckId, { ...viewer, anonymousAuditIds: [recheckId] })).rejects.toMatchObject({ status: 409 })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: recheckId } })).toMatchObject({
        url: origin + '/', parentId: auditId, isPublic: false, skipUsageCount: true,
      })
      expect((await loadSiteResultsGate(access.site, false)).observations).toContainEqual({
        check: 'page-response', result: 'attention', pageResponse: { kind: 'http_error', status: 503 },
      })
    } finally {
      availabilityStatus = 200
      await browserQueue.resume()
      transport.mockRestore(); allowance.mockRestore(); claimCookie.mockRestore()
      if (auditId) {
        await prisma.provisionalSite.deleteMany({ where: { sessionKey: visitorKey } })
        await prisma.siteLifecycleEvent.deleteMany({ where: { idempotencyKey: { in: [`analyze_started:${auditId}`, publicPreviewEventKey(auditId),
          ...(recheckId ? [`${PUBLIC_PREVIEW_RETRY_STARTED}:${recheckId}`] : [])] } } })
        if (recheckId) await prisma.audit.deleteMany({ where: { id: recheckId } })
        await prisma.audit.deleteMany({ where: { id: auditId } })
      }
    }
  }, 60_000)

  it('publishes fresh preview observations through the worker after a failed provisional check is retried', async () => {
    const visitorKey = randomUUID(), pageUrl = origin + '/'
    const transport = fixtureTransport()
    const claimCookie = vi.spyOn(auditUsage, 'trackAnonymousAuditId').mockResolvedValue(undefined)
    const root = await prisma.audit.create({ data: { url: pageUrl, status: 'FAILED', auditMode: 'SINGLE', reviewDepth: 1, isPublic: false } })
    try {
      const site = await ensureSiteForAudit({ url: pageUrl, auditId: root.id, sessionKey: visitorKey })
      const failed = await loadSiteResultsGate(site, false)
      expect(failed).toMatchObject({ state: 'failed', retryAuditId: root.id })
      await getAuditTaskQueue('browser').resume()
      releaseResources()
      const retry = await retryAudit(root.id, { userId: null, visitorKey, anonymousAuditIds: [root.id] })
      expect(retry).toMatchObject({ siteId: site.siteId, reused: false })
      expect(retry.auditId).not.toBe(root.id)
      const id = retry.auditId!
      const current = await resolveSiteAccess(site.siteId, { sessionKey: visitorKey })
      expect(current).toMatchObject({ ok: true, site: { primaryAuditId: id } })
      if (!current.ok) throw new Error('The initiating browser lost the provisional Site')

      await completeDocumentScope(id)
      const ready = readSitePreview(await loadSiteResultsGate(current.site, false), site.siteId)
      expect(ready).toMatchObject({ state: 'ready', observations: expect.arrayContaining([
        { check: 'page-response', result: 'passed', pageResponse: { kind: 'success', status: 200 } },
        { check: 'title-presence', result: expect.any(String) },
      ]) })
      expect(ready).not.toHaveProperty('retryAuditId')
      expect(await prisma.siteLifecycleEvent.findUnique({ where: { idempotencyKey: publicPreviewEventKey(id) } })).toBeNull()
      expect(await prisma.siteLifecycleEvent.findUnique({ where: { idempotencyKey: `${PUBLIC_PREVIEW_RETRY_STARTED}:${id}` } })).toMatchObject({ name: PUBLIC_PREVIEW_RETRY_STARTED })
      expect(await prisma.siteLifecycleEvent.findUnique({ where: { idempotencyKey: `analyze_started:${id}` } })).toBeNull()
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: root.id } })).toMatchObject({ status: 'FAILED' })
    } finally {
      transport.mockRestore(); claimCookie.mockRestore()
      await prisma.provisionalSite.deleteMany({ where: { sessionKey: visitorKey } })
      await prisma.audit.deleteMany({ where: { parentId: root.id } })
      await prisma.audit.deleteMany({ where: { id: root.id } })
    }
  }, 60_000)

  it('publishes independent Search results before slow resources and retains independent Run gaps', async () => {
    const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'progressive-search' })
    const replay = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'progressive-search' })
    expect(replay).toMatchObject({ runId: admitted.runId, auditId: admitted.auditId, reused: true })
    const auditId = admitted.auditId!
    await vi.waitFor(async () => {
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, targetKey: 'task:p0:search-crawl' } })).toMatchObject({ workState: 'COMPLETED' })
    }, { timeout: 15_000, interval: 100 })
    expect(requests).toContain('/robots.txt')
    expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ dispatchState: 'SENT', status: 'CHECKING' })
    expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, targetKey: 'task:resources' } })).toMatchObject({ workState: 'RUNNING' })
    expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, targetKey: 'task:p0:search' } })).toMatchObject({ workState: 'WAITING' })
    expect(await getOwnedRun(userId, admitted.runId)).toMatchObject({ scope: 'SITE', result: null, completionState: 'PENDING' })
    // Model terminally unavailable dependencies while retaining the actual
    // collector and evaluator results. No successful browser input is invented.
    const unavailableCollectors = (await prisma.auditExecutionTask.findMany({ where: { auditId, workKind: { not: null } } }))
      .filter(task => ['browser', 'pagespeed', 'google'].includes(queueForTask(taskKindSchema.parse(task.workKind), taskInputSchema.parse(task.workInput))))
    await prisma.auditExecutionTask.updateMany({ where: { auditId, id: { in: unavailableCollectors.map(task => task.id) } },
      data: { workRecoveryUntil: new Date(0) } })
    await dispatchReadyTasks(await reconcileTasks(auditId))
    await getAuditTaskQueue('browser').resume()
    await resumeExternalQueues()
    await vi.waitFor(async () => {
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, targetKey: 'task:p0:search-presentation' } })).toMatchObject({ workState: 'COMPLETED' })
      expect(await prisma.flag.count({ where: { auditId } })).toBeGreaterThan(0)
    }, { timeout: 15_000, interval: 100 })
    const early = await loadSiteHome(projectId)
    expect(early).not.toBeNull()
    releaseResources()
    await vi.waitFor(async () => {
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
    }, { timeout: 15_000, interval: 100 }).catch(async error => {
      console.log(await prisma.auditExecutionTask.findMany({ where: { auditId, workKind: { not: null }, workState: { not: 'COMPLETED' } },
        select: { targetKey: true, workState: true, workErrorCode: true } }))
      throw error
    })
    expect(await prisma.runRequest.findUnique({ where: { id: admitted.runId } })).toMatchObject({ status: 'COMPLETED' })
    expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ status: 'COMPLETED', reportCompleteness: 'PARTIAL' })
    expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'slow-replay' } }))
      .toMatchObject({ workState: 'EXHAUSTED', workErrorCode: 'RECOVERY_EXHAUSTED' })
    const summary = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId, targetKey: 'task:p0:search' } })
    const receipt = searchArtifactSchema.parse(readArtifact(summary.workResult, 'search').data).receipt
    expect(receipt.complete).toBe(true)
    expect(receipt.observations).toEqual(expect.arrayContaining([
      expect.objectContaining({ checkId: 'title-missing', source: 'original-html', disposition: 'passed' }),
      expect.objectContaining({ checkId: 'title-missing', source: 'rendered-dom', disposition: 'unknown' }),
    ]))
    expect(await prisma.auditVerifierExecution.count({ where: { auditId, targetKey: { in: SEARCH_LOCAL_MODULES } } })).toBe(6)
    expect(await prisma.auditPipelineEvent.count({ where: { auditId, event: 'task_observation_committed' } })).toBeGreaterThan(6)
    const home = await loadSiteHome(projectId)
    const summaryView = (await loadSiteSummaries(userId)).find(site => site.id === projectId)!
    expect(home!.cards.find(card => card.id === 'search')?.incompleteReason).toBeTruthy()
    expect(home!.presentation.result.state).not.toBe('clear')
    const runView = await getOwnedRun(userId, admitted.runId)
    expect(runView).toMatchObject({ scope: 'SITE', status: 'COMPLETED', completionState: 'PARTIAL', coverage: { completeness: 'PARTIAL' } })
    expect(['FLAG', 'COULD_NOT_VERIFY']).toContain(runView!.result)
    expect(runView!.summary).toBeTruthy()
    expect(runView!.coverage.gaps.length).toBeGreaterThan(0)
    expect(runView!.result === 'FLAG').toBe(home!.presentation.result.state === 'flags')
    expect(summaryView.presentation.result).toEqual(home!.presentation.result)
    expect(home!.presentation.run).toMatchObject({ state: 'partial', recoveryAction: 'retry' })
    expect(summaryView.presentation.run).toEqual(home!.presentation.run)
    expect(home!.monitoringTrend.find(entry => entry.id === auditId)?.completionState).toBe('PARTIAL')
  })

  it.each(['empty', 'wrong evaluator'] as const)('records incomplete Search evidence through the worker (%s)', async mode => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    const evaluate = cpu.evaluateSearchIsolated
    const evaluator = vi.spyOn(cpu, 'evaluateSearchIsolated').mockImplementation((evidence, previous, deadline, evaluators) => {
      if (evaluators?.length !== 1 || evaluators[0] !== 'canonical') return evaluate(evidence, previous, deadline, evaluators)
      return mode === 'empty' ? Promise.resolve([]) : evaluate(evidence, previous, deadline, ['presentation'])
    })
    try {
      await getAuditTaskQueue('browser').resume()
      await resumeExternalQueues()
      const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'empty-search-evaluator' })
      const auditId = run.auditId!
      await completeDocumentScope(auditId)
      const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId,
        pageUrl: origin + '/', targetKey: { in: ['module:search-canonical', 'module:search-presentation'] } } })
      const canonical = receipts.find(receipt => receipt.targetKey === 'module:search-canonical')!
      expect(canonical.status).toBe(mode === 'empty' ? 'COMPLETED' : 'FAILED')
      if (mode === 'empty') expect(searchReceiptSchema.parse(canonical.detail)).toMatchObject({ complete: false, observations: [] })
      else expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId, targetKey: 'task:p0:search-canonical' } }))
        .toMatchObject({ workErrorCode: 'SEARCH_RECEIPT_SCOPE_MISMATCH' })
      const summary = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId, targetKey: 'task:p0:search' } })
      expect(searchArtifactSchema.parse(readArtifact(summary.workResult, 'search').data).receipt.complete).toBe(false)
      expect(projectCheckResults(auditId, receipts)).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'execution', status: mode === 'empty' ? 'unknown' : 'failed', evidenceReference: { auditId, executionId: canonical.id, pageUrl: origin + '/' } }),
        expect.objectContaining({ kind: 'assertion', status: 'passed', search: expect.objectContaining({ checkId: 'title-missing', source: 'original-html' }) }),
      ]))
    } finally { evaluator.mockRestore(); transport.mockRestore() }
  }), 40_000)

  it('publishes independent category evidence during a real browser outage and retains honest incomplete coverage', async () => {
    await withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    headerMode = 'partial'
    const transport = fixtureTransport()
    let restoreBrowser = () => {}
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE',
        url: origin + '/headers', idempotencyKey: 'browser-outage-inventory' })
      await vi.waitFor(async () => {
        await prisma.auditExecutionTask.updateMany({ where: { auditId: source.auditId!,
          workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'flow', 'slow-replay', 'journeys'] },
          workState: { not: 'COMPLETED' } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(source.auditId!))
        expect(await prisma.audit.findUnique({ where: { id: source.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 30_000, interval: 250 })
      // All browser callers share this launch boundary, including screenshot
      // collection that calls the internal browser getter directly.
      const unavailable = vi.spyOn(chromium, 'launch').mockRejectedValue(new Error('Controlled browser startup failure'))
      restoreBrowser = () => { unavailable.mockRestore() }
      await closeBrowser()
      expect(getBrowserDiagnostics().connected).toBe(false)
      await touchWorkerHeartbeat({ browserOk: false, activeBrowserContexts: 0, queueState: 'idle' })
      expect(await readWorkerHeartbeat()).toMatchObject({ alive: true, browserOk: false })
      const category = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'CATEGORY',
        categoryArea: 'security', idempotencyKey: 'independent-security-outage' })
      await vi.waitFor(async () => {
        expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: category.auditId!, targetKey: 'module:security-headers' } }))
          .toMatchObject({ status: 'COMPLETED' })
        expect(await prisma.flag.findFirst({ where: { auditId: category.auditId!, checkId: 'security-hsts-too-short' } })).toMatchObject({ severity: 'IMPORTANT' })
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: category.auditId!, workKind: 'browser' } }))
          .toMatchObject({ workState: 'RETRY_WAIT', workErrorCode: 'BROWSER_UNHEALTHY' })
      }, { timeout: 15_000, interval: 100 })
      expect(getBrowserDiagnostics().connected).toBe(false)
      // Bound the controlled outage rather than waiting out production recovery.
      // Browser observations remain unavailable, with no positive stand-in data.
      await prisma.auditExecutionTask.updateMany({ where: { auditId: category.auditId!, workKind: 'browser' },
        data: { workRecoveryUntil: new Date(0) } })
      await vi.waitFor(async () => {
        await dispatchReadyTasks(await reconcileTasks(category.auditId!))
        expect(await prisma.audit.findUnique({ where: { id: category.auditId! } })).toMatchObject({
          improvementProjectedAt: expect.any(Date), reportCompleteness: 'PARTIAL' })
      }, { timeout: 20_000, interval: 250 })
      expect(await getOwnedRun(userId, category.runId)).toMatchObject({ scope: 'CATEGORY', result: 'FLAG', completionState: 'PARTIAL' })
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: category.auditId!, workKind: 'browser' } }))
        .toMatchObject({ workState: 'EXHAUSTED' })
    } finally {
      headerMode = 'failed'
      restoreBrowser(); await getAuditBrowser()
      await touchWorkerHeartbeat({ browserOk: getBrowserDiagnostics().connected, queueState: 'idle' })
      transport.mockRestore()
    }
    })
  }, 90_000)

  it('retries an interrupted category through shared owner admission and workers without broadening its scope', async () => {
    releaseResources()
    const transport = fixtureTransport(), evaluateQueue = getAuditTaskQueue('evaluate')
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE',
        url: origin + '/headers', idempotencyKey: 'retry-inventory' })
      expect(await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE',
        url: origin + '/headers', idempotencyKey: 'retry-inventory' })).toMatchObject({ auditId: source.auditId, runId: source.runId, reused: true })
      await vi.waitFor(async () => {
        await prisma.auditExecutionTask.updateMany({ where: { auditId: source.auditId!,
          workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'flow', 'slow-replay', 'journeys'] },
          workState: { not: 'COMPLETED' } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(source.auditId!))
        expect(await prisma.audit.findUnique({ where: { id: source.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 30_000, interval: 250 })
      await evaluateQueue.pause()
      const interrupted = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'CATEGORY',
        categoryArea: 'security', idempotencyKey: 'interrupted-category' })
      const original = await prisma.audit.findUniqueOrThrow({ where: { id: interrupted.auditId! } })
      // Inject termination before evaluation can finish. Existing observations
      // remain real; no passing website or repair evidence is manufactured.
      await prisma.$transaction([
        prisma.audit.update({ where: { id: original.id }, data: { status: 'FAILED', completedAt: new Date(), errorMsg: 'Controlled worker interruption' } }),
        prisma.runRequest.update({ where: { id: interrupted.runId }, data: { status: 'FAILED', leaseUntil: null } }),
      ])
      await evaluateQueue.resume()
      const retry = await retryAudit(original.id, { userId, visitorKey: '', anonymousAuditIds: [] })
      if (!('runId' in retry)) throw new Error('Owned retry lost its Site run identity')
      expect(retry.auditId).not.toBe(original.id)
      await vi.waitFor(async () => {
        await dispatchReadyTasks(await reconcileTasks(retry.auditId!))
        expect(await prisma.audit.findUnique({ where: { id: retry.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 25_000, interval: 250 })
      const after = await prisma.audit.findUniqueOrThrow({ where: { id: retry.auditId! } })
      const beforeSpec = readExecutionSpec(original.executionSpec)!, afterSpec = readExecutionSpec(after.executionSpec)!
      expect(afterSpec).toMatchObject({ scope: 'CATEGORY', category: beforeSpec.category, checks: beforeSpec.checks, targetUrl: beforeSpec.targetUrl })
      expect(await prisma.runRequest.findUniqueOrThrow({ where: { id: retry.runId! } })).toMatchObject({
        context: { previousAuditId: original.id, previousRunId: interrupted.runId }, status: 'COMPLETED' })
      const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: after.id, workKind: { not: null } } })
      expect(tasks.some(task => ['captures', 'judge', 'discovery', 'pagespeed', 'slow-replay', 'journeys'].includes(task.workKind!))).toBe(false)
      expect(await retryAudit(original.id, { userId, visitorKey: '', anonymousAuditIds: [] })).toMatchObject({
        auditId: after.id, status: 'COMPLETED', reused: true })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'FAILED', errorMsg: 'Controlled worker interruption' })
    } finally { await evaluateQueue.resume(); transport.mockRestore() }
  }, 100_000)

  it('rechecks categories on the real ledger without replacing full-site analysis or resolving unrelated Flags', async () => {
    releaseResources()
    // The source Flag can group headers on both the entry page and discovered root.
    // Its recovery requires repaired responses at every originally failing URL.
    repairSiteHeaders = true
    const transport = fixtureTransport()
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      headerMode = 'failed'
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', url: origin + '/headers', idempotencyKey: 'category-source' })
      await vi.waitFor(async () => {
        await prisma.auditExecutionTask.updateMany({ where: { auditId: source.auditId!,
          workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'flow', 'slow-replay', 'journeys'] }, workState: { not: 'COMPLETED' } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(source.auditId!))
        expect(await prisma.audit.findUnique({ where: { id: source.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 30_000, interval: 250 })
      const securityFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'security-headers-missing' } })
      const searchFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'description-missing' } })
      async function recheck(area: 'search' | 'security', key: string) {
        const admitted = await requestSiteRun({ projectId, userId, scope: 'CATEGORY', categoryArea: area, outcomeIds: [], source: 'WEB', idempotencyKey: key })
        expect(await requestSiteRun({ projectId, userId, scope: 'CATEGORY', categoryArea: area, outcomeIds: [], source: 'WEB', idempotencyKey: key }))
          .toMatchObject({ runId: admitted.runId, auditId: admitted.auditId, reused: true })
        await vi.waitFor(async () => {
          await dispatchReadyTasks(await reconcileTasks(admitted.auditId!))
          expect(await prisma.audit.findUnique({ where: { id: admitted.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 250 })
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })
        expect(readExecutionSpec(audit.executionSpec)).toMatchObject({ scope: 'CATEGORY', targetUrl: origin + '/headers', category: { area, sourceAuditId: source.auditId } })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id, workKind: { not: null } } })
        expect(tasks.some(task => ['captures', 'judge', 'pagespeed', 'slow-replay', 'journeys'].includes(task.workKind!))).toBe(false)
        expect(tasks.filter(task => task.workKind === 'discovery')).toHaveLength(area === 'search' ? 1 : 0)
        const categoryFindings = await prisma.flag.findMany({ where: { auditId: audit.id } })
        for (const finding of categoryFindings) {
          const supporting = finding.supportingObservations as { version: number; items: Array<{ checkVersion: number; provenance: { auditId: string; taskId: string } }> }
          expect(supporting).toMatchObject({ version: 1, items: expect.any(Array) })
          expect(supporting.items.length).toBeGreaterThan(0)
          for (const item of supporting.items) {
            expect(item.checkVersion).toBeGreaterThan(0)
            expect(item.provenance.auditId).toBe(audit.id)
            expect(tasks.some(task => task.id === item.provenance.taskId)).toBe(true)
          }
        }
        const runView = await getOwnedRun(userId, admitted.runId)
        expect(runView).toMatchObject({ scope: 'CATEGORY', area, status: 'COMPLETED', result: expect.any(String) })
        const home = (await loadSiteHome(projectId))!
        expect(home.audit.id).toBe(source.auditId)
        expect(home.monitoringTrend.some(entry => entry.id === audit.id)).toBe(false)
        expect(home.monitoringHistory.find(entry => entry.id === audit.id)).toMatchObject({ scope: 'CATEGORY', targetLabel: area === 'search' ? 'Search' : 'Security', result: runView!.result })
        expect(home.cards.find(card => card.id === area)?.checkedAt).toBeTruthy()
        expect((await loadSiteSummaries(userId)).find(site => site.id === projectId)?.presentation.result).toEqual(home.presentation.result)
        return admitted
      }
      await recheck('search', 'category-search')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: securityFlag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      headerMode = 'unavailable'
      await recheck('security', 'category-security-unavailable')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: securityFlag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      headerMode = 'healthy'
      const repair = await recheck('security', 'category-security-repaired')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: securityFlag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repair.auditId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: searchFlag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      headerMode = 'failed'
      const recurrence = await recheck('security', 'category-security-recurrence')
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: securityFlag.checkId } })).toMatchObject({ status: 'REGRESSED' })
    } finally { repairSiteHeaders = false; headerMode = 'failed'; transport.mockRestore() }
  }, 100_000)

  it('recovers an unacted customer incident across all original occurrences and preserves recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport()
    headerTitleMissing = true
    // The Site retains /headers as its entry. Keep the separate canonical
    // failure on that observed page rather than depending on the root fixture.
    headerCanonicalBroken = true
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function settledRun(scope: 'SITE' | 'CATEGORY', key: string) {
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope,
          ...(scope === 'SITE' ? { url: origin + '/headers' } : { categoryArea: 'search' as const }), idempotencyKey: key })
        await vi.waitFor(async () => {
          await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!,
            workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'flow', 'slow-replay', 'journeys', 'overlays', 'motion'] },
            workState: { not: 'COMPLETED' } }, data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(run.auditId!))
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 45_000, interval: 250 }).catch(async error => {
          console.log('Unfinished Search fixture tasks', key, await prisma.auditExecutionTask.findMany({
            where: { auditId: run.auditId!, workState: { notIn: ['COMPLETED', 'EXHAUSTED', 'BLOCKED'] } },
            select: { targetKey: true, workKind: true, workState: true, workErrorCode: true },
          }))
          throw error
        })
        return run
      }
      const first = await settledRun('SITE', 'incident-original')
      const second = await settledRun('SITE', 'incident-observed-again')
      const original = await prisma.flag.findFirstOrThrow({ where: { auditId: first.auditId!, checkId: 'title-missing' },
        include: { improvementOccurrence: true } })
      const improvementId = original.improvementOccurrence!.improvementId
      const current = await loadSiteFlags((await loadSiteRecord(projectId))!)
      expect(current.filter(flag => flag.checkId === 'title-missing')).toHaveLength(1)
      headerSearchRedirect = true
      const gated = await settledRun('CATEGORY', 'incident-sign-in')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      const diverted = await prisma.auditVerificationReceipt.findMany({ where: {
        auditId: gated.auditId!, pageUrl: origin + '/headers',
        targetKey: { in: ['module:search-presentation', 'module:search-indexing', 'module:search-structured-data'] },
      } })
      expect(diverted).toHaveLength(3)
      const observations = diverted.flatMap(row => searchReceiptSchema.parse(row.detail).observations)
      expect(observations).toEqual(expect.arrayContaining([
        expect.objectContaining({ checkId: 'title-missing', disposition: 'unknown', reason: 'public_sign_in_redirect' }),
        expect.objectContaining({ checkId: 'robots-blocks-indexing', disposition: 'unknown' }),
        expect.objectContaining({ checkId: 'search-structured-invalid', disposition: 'unknown' }),
        ...['original-html', 'rendered-dom'].map(source => expect.objectContaining({
          checkId: 'search-indexing-source', source, disposition: 'unknown', reason: 'public_sign_in_redirect',
        })),
      ]))
      expect(await prisma.flag.count({ where: { auditId: gated.auditId!, pageUrl: origin + '/headers',
        checkId: { in: ['robots-blocks-indexing', 'search-structured-invalid', 'search-canonical-target'] } } })).toBe(0)
      expect(requests).not.toContain('/ignored-search-login')
      headerSearchRedirect = false
      headerTitleMissing = false
      const repair = await settledRun('CATEGORY', 'incident-independent-recovery')
      const originals = await prisma.flag.findMany({ where: { auditId: { in: [first.auditId!, second.auditId!] }, checkId: 'title-missing' } })
      expect(originals).toHaveLength(2)
      expect(originals.every(flag => flag.status === 'FIXED' && flag.resolvedInId === repair.auditId)).toBe(true)
      expect(await prisma.improvement.findUnique({ where: { id: improvementId } })).toMatchObject({ status: 'PROPOSED' })
      expect(await prisma.improvementAttempt.count({ where: { improvementId } })).toBe(0)
      const home = (await loadSiteHome(projectId))!
      expect(home.audit.id).toBe(second.auditId)
      expect(home.flags.some(flag => flag.checkId === 'title-missing')).toBe(false)
      expect(home.resolvedFlags.filter(flag => flag.checkId === 'title-missing')).toHaveLength(1)
      expect(home.resolvedFlags.find(flag => flag.checkId === 'title-missing')?.id).toBe(improvementId)
      const repairedRun = await getOwnedRun(userId, repair.runId)
      const comparison = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repair.auditId!, targetKey: 'projection:flag-comparison' }, select: { detail: true } })
      // Repairing the title does not repair the fixture's deliberately missing canonical target.
      expect(repairedRun?.result, 'Recorded scope comparison: ' + JSON.stringify(comparison.detail)).toBe('FLAG')
      expect(JSON.stringify(comparison.detail)).toContain('canonical_target_broken')
      expect((await loadSiteSummaries(userId)).find(site => site.id === projectId)?.presentation.result).toEqual(home.presentation.result)
      headerTitleMissing = true
      const recurrence = await settledRun('CATEGORY', 'incident-recurrence')
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'title-missing' } })).toMatchObject({ status: 'REGRESSED' })
      expect((await loadSiteFlags((await loadSiteRecord(projectId))!)).find(flag => flag.checkId === 'title-missing'))
        .toMatchObject({ id: improvementId, verificationState: 'regressed' })
      expect(await prisma.improvementAttempt.count({ where: { improvementId } })).toBe(0)
    } finally { headerTitleMissing = false; headerCanonicalBroken = false; headerSearchRedirect = false; transport.mockRestore() }
  }, 100_000)

  it('fences an interrupted Signup owner and refuses replay until exact-operation cleanup is settled', async () => {
    await getAuditTaskQueue('browser').pause()
    const fixture = await prisma.outcomeFixture.create({ data: { projectId, configuredByUserId: userId, name: 'Signup fixture', targetUrl: origin + '/signup',
      fieldMapping: { fields: { email: { by: 'label', value: 'Email' } }, submit: { by: 'role', role: 'button', value: 'Sign up' } },
      encryptedValues: encryptSecret(JSON.stringify({ email: 'synthetic@example.test' })),
      successCriterion: { type: 'text', value: 'Check your inbox' }, resetUrl: origin + '/reset', cleanupUrl: origin + '/cleanup',
      authorizedAt: new Date(), lastDryRunVersion: 1, lastDryRunResult: { disposition: 'SUCCEEDED', reason: 'previous', detail: { fieldCount: 1, cleanupStatus: 'succeeded' } } } })
    const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'FIXTURE_SETUP', fixtureId: fixture.id, idempotencyKey: 'signup-setup' })
    const auditId = admitted.auditId!
    await vi.waitFor(async () => {
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'fixture-setup' } })).not.toBeNull()
    }, { timeout: 10_000, interval: 100 })
    expect(await prisma.outcomeFixture.findUnique({ where: { id: fixture.id } })).toMatchObject({ authorizedAt: null, lastDryRunVersion: null })
    const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId, workKind: 'fixture-setup' } })
    const owner = { auditId, taskId: task.id, token: 'interrupted-owner', generation: 1 }
    const operationId = task.id + ':g1'
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workState: 'RUNNING', status: 'RUNNING',
      workToken: owner.token, workGeneration: 1, workAttempts: 1, workLeaseUntil: new Date(Date.now() + 90_000) } })
    await withExecutionOwnership(owner, async () => {
      await executionWrite(tx => tx.auditPipelineEvent.create({ data: { auditId, executionId: operationId, traceId: auditId,
        attempt: 1, stage: 'checking', status: 'started', event: 'protected_submission_admitted',
        detail: { operationId, fixtureId: fixture.id, fixtureVersion: fixture.version } } }))
    })
    await expect(withExecutionOwnership(owner, () => executionWrite(tx => tx.outcomeFixture.update({ where: { id: fixture.id },
      data: { authorizedAt: new Date() } })))).rejects.toBeInstanceOf(ExecutionOwnershipLost)
    await reconcileTasks(auditId)
    expect(await prisma.auditExecutionTask.findUnique({ where: { id: task.id } })).toMatchObject({ workState: 'RETRY_WAIT', workErrorCode: 'WORKER_INTERRUPTED' })
    await prisma.auditExecutionTask.update({ where: { id: task.id }, data: { workRetryAt: new Date(0) } })
    await dispatchReadyTasks(await reconcileTasks(auditId))
    await getAuditTaskQueue('browser').resume()
    await vi.waitFor(async () => {
      expect(await prisma.auditExecutionTask.findUnique({ where: { id: task.id } })).toMatchObject({ workState: 'BLOCKED',
        workGeneration: 2, workErrorCode: 'PROTECTED_EFFECT_UNRESOLVED' })
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
    }, { timeout: 15_000, interval: 100 })
    expect(requests).toContain('/cleanup')
    expect(requests).not.toContain('/reset')
    expect(requests).not.toContain('/signup')
    expect(await prisma.runRequest.findUnique({ where: { id: admitted.runId } })).toMatchObject({ status: 'FAILED' })
    expect((await listOutcomeFixtures(projectId))[0]).toMatchObject({ authorizedAt: null, lastDryRunResult: { disposition: 'BLOCKED', detail: { cleanupStatus: 'unknown' } } })
    await expect(authorizeOutcomeFixture(projectId, fixture.id, userId)).rejects.toMatchObject({ code: 'FIXTURE_DRY_RUN_REQUIRED' })
    const site = await loadSiteHome(projectId)
    expect(site).not.toBeNull()
    expect(site!.audit.id).not.toBe(auditId)
  })

  it('collects a real keyboard failure and verifies the repaired controls through targeted application admission', async () => {
    const transport = fixtureTransport()
    const keyboardUserId = 'keyboard-owner-' + suffix, keyboardSiteId = 'keyboard-site-' + suffix
    await prisma.user.create({ data: { id: keyboardUserId, email: keyboardUserId + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: keyboardSiteId, userId: keyboardUserId, name: 'Keyboard repair fixture',
      url: origin + '/keyboard-entry', canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').pause()
      await pauseExternalQueues()
      const admitted = await requestSiteRun({ projectId: keyboardSiteId, userId: keyboardUserId, outcomeIds: [], source: 'WEB', scope: 'SITE',
        url: origin + '/keyboard-entry', idempotencyKey: 'keyboard-source' })
      const beforeId = admitted.auditId!
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: beforeId, workKind: 'keyboard' } })).not.toBeNull()
      }, { timeout: 10_000, interval: 100 })
      // Keep the source keyboard observation real while unrelated collectors
      // are unavailable. Slow replay has its own throttled observation window
      // and separate repair tests, so it must not govern this keyboard deadline.
      await prisma.auditExecutionTask.updateMany({ where: { auditId: beforeId,
        workKind: { in: ['browser', 'captures', 'pagespeed', 'google', 'slow-replay'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(beforeId))
      await getAuditTaskQueue('browser').resume()
      await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: beforeId, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 }).catch(async error => {
        console.log(await prisma.auditExecutionTask.findMany({ where: { auditId: beforeId, workKind: { not: null }, workState: { not: 'COMPLETED' } },
          select: { targetKey: true, workKind: true, workState: true, workErrorCode: true, workDependencies: true } }))
        throw error
      })
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: beforeId, workKind: 'slow-replay' } }))
        .toMatchObject({ workState: 'EXHAUSTED', workErrorCode: 'RECOVERY_EXHAUSTED' })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: beforeId } })).toMatchObject({ reportCompleteness: 'PARTIAL' })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: beforeId, checkId: 'focus-visible-missing' } })
      expect(flag).toMatchObject({ source: 'DETERMINISTIC', pageUrl: origin + '/keyboard-entry',
        evidenceTargets: [{ selector: '#first', source: 'measured' }, { selector: '#second', source: 'measured' }] })
      expect(flag.fix).toContain(':focus-visible')
      expect(JSON.stringify(flag.evidenceTargets)).toContain(':focus:' + KEYBOARD_FOCUS_POLICY)
      focusRing = 'covered'
      const ineffective = await recordSiteFlagFix({ siteId: keyboardSiteId, flagId: flag.id, userId: keyboardUserId,
        idempotencyKey: 'keyboard-unpainted-fix', changeSummary: 'Add a blue focus ring behind a larger ring matching the background' })
      const unchanged = await requestSiteRun({ projectId: keyboardSiteId, userId: keyboardUserId, outcomeIds: [], source: 'WEB',
        idempotencyKey: 'keyboard-unpainted-verification', verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!,
          checkId: flag.checkId!, attemptId: ineffective.attemptId, parentAuditId: beforeId } })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: unchanged.auditId!, workKind: 'finalize' } }))
          .toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 })
      const unchangedProof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: unchanged.auditId!, targetKey: 'check:focus-visible-missing' } })
      expect(checkVerifierSchema.parse(unchangedProof.detail)).toMatchObject({ verdict: 'failed', source: 'keyboard' })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: ineffective.attemptId } }))
        .toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      const fix = await recordSiteFlagFix({ siteId: keyboardSiteId, flagId: flag.id, userId: keyboardUserId, idempotencyKey: 'keyboard-fix',
        changeSummary: 'Restore a distinguishable focus ring on the two reported controls' })
      focusRing = 'repaired'
      const verified = await requestSiteRun({ projectId: keyboardSiteId, userId: keyboardUserId, outcomeIds: [], source: 'WEB', idempotencyKey: 'keyboard-verification',
        verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId: flag.checkId!, attemptId: fix.attemptId, parentAuditId: beforeId } })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: verified.auditId!, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 })
      const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: verified.auditId!, workKind: { not: null } } })
      expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'keyboard'])
      const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verified.auditId!, targetKey: 'check:focus-visible-missing' } })
      expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'keyboard',
        assertion: { targets: [{ selector: '#first', label: 'First' }, { selector: '#second', label: 'Second' }] } })
      expect(await prisma.improvementAttempt.findUnique({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true,
        improvementId: expect.any(String) })
      expect(await getOwnedRun(keyboardUserId, verified.runId)).toMatchObject({ scope: 'DIAGNOSTIC', result: 'CLEAR',
        completionState: 'FULL', summary: 'This verification confirmed recovery under the recorded failure conditions.' })
      const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verified.auditId!, targetKey: 'module:keyboard' } })
      const observed = projectCheckResults(verified.auditId!, [receipt])
      expect(observed.filter(result => result.name === 'Focus indicators on exercised controls').every(result => result.status === 'passed')).toBe(true)
      expect(observed.find(result => result.name === 'Options: Focus after dismissal')?.status).toBe('findings')
      expect(observed.find(result => result.kind === 'execution')?.status).toBe('unknown')

      const popupFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: beforeId, checkId: 'keyboard-focus-restoration' } })
      expect(popupFlag.evidenceTargets).toMatchObject([{ selector: '#options', context: expect.stringContaining(':menu:#options=>#menu') }])
      const popupFix = await recordSiteFlagFix({ siteId: keyboardSiteId, flagId: popupFlag.id, userId: keyboardUserId,
        idempotencyKey: 'popup-fix', changeSummary: 'Restore focus to Options after dismissing the menu' })
      restorationRepaired = true
      const popupVerified = await requestSiteRun({ projectId: keyboardSiteId, userId: keyboardUserId, outcomeIds: [], source: 'WEB', idempotencyKey: 'popup-verification',
        verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: popupFlag.pageUrl!, checkId: popupFlag.checkId!, attemptId: popupFix.attemptId, parentAuditId: beforeId } })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: popupVerified.auditId!, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 })
      const popupTasks = await prisma.auditExecutionTask.findMany({ where: { auditId: popupVerified.auditId!, workKind: { not: null } } })
      expect(popupTasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'keyboard'])
      const popupProof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: popupVerified.auditId!, targetKey: 'check:keyboard-focus-restoration' } })
      expect(checkVerifierSchema.parse(popupProof.detail)).toMatchObject({ verdict: 'passed', source: 'keyboard',
        assertion: { targets: [{ selector: '#options', label: 'Options', context: expect.stringContaining(':menu:#options=>#menu') }] } })
      expect(await prisma.improvementAttempt.findUnique({ where: { id: popupFix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
    } finally { focusRing = 'missing'; restorationRepaired = false; await prisma.user.delete({ where: { id: keyboardUserId } }); transport.mockRestore() }
  })
  it('verifies exact component controls through partial repair, closed-root uncertainty and monitoring recurrence', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/keyboard-components'
    const componentUser = userId + '-components', componentSite = projectId + '-components'
    await prisma.user.create({ data: { id: componentUser, email: componentUser + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: componentSite, userId: componentUser, name: 'Component fixture', canonicalHost: 'example.com', url: pageUrl } })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      componentKeyboard = 'failed'
      const source = await requestSiteRun({ projectId: componentSite, userId: componentUser, outcomeIds: [], source: 'WEB',
        scope: 'SITE', idempotencyKey: 'component-keyboard-source' })
      const completed = async (auditId: string, isolateKeyboard = false) => {
        try {
          await vi.waitFor(async () => {
            if (isolateKeyboard) {
              // Unrelated provider and capture evidence is unavailable here.
              // The keyboard collector and its downstream projection remain real.
              await prisma.auditExecutionTask.updateMany({ where: { auditId,
                workKind: { in: ['browser', 'captures', 'pagespeed', 'google'] }, workState: { not: 'COMPLETED' } },
                data: { workRecoveryUntil: new Date(0) } })
              await dispatchReadyTasks(await reconcileTasks(auditId))
            }
            expect(await prisma.audit.findUnique({ where: { id: auditId } }))
              .toMatchObject({ improvementProjectedAt: expect.any(Date) })
          }, { timeout: 60_000, interval: 100 })
        } catch (error) {
          const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId, targetKey: { startsWith: 'task:' },
            workState: { not: 'COMPLETED' } }, select: { targetKey: true, workState: true, workErrorCode: true } })
          throw new Error('Component fixture did not settle: ' + JSON.stringify(tasks), { cause: error })
        }
      }
      await completed(source.auditId!, true)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'focus-visible-missing' } })
      expect(flag.evidenceTargets).toMatchObject([{ selector: '#first >>> #action' }, { selector: '#second >>> #action' }])
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      for (const phase of ['partial', 'closed', 'covered', 'healthy'] as const) {
        componentKeyboard = phase
        const fixed = await recordSiteFlagFix({ siteId: componentSite, userId: componentUser, flagId: flag.id,
          idempotencyKey: 'component-keyboard-fix:' + phase, changeSummary: 'Restore the original component focus indicators' })
        const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: componentSite, userId: componentUser, flagId: flag.id,
          attemptId: fixed.attemptId, idempotencyKey: 'component-keyboard-verify:' + phase })
        if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Component keyboard verification was not admitted')
        await completed(verification.verificationAuditId!)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fixed.attemptId } })).toMatchObject({
          outcome: phase === 'partial' ? 'UNCHANGED' : phase === 'healthy' ? 'IMPROVED' : 'INCONCLUSIVE',
          comparable: phase === 'partial' || phase === 'healthy' })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: phase === 'healthy' ? 'FIXED' : 'OPEN' })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: verification.verificationAuditId!, targetKey: { startsWith: 'task:' } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'keyboard'])
        const keyboard = keyboardEvidenceSchema.parse(readArtifact(tasks.find(task => task.workKind === 'keyboard')!.workResult, 'keyboard').data)
        expect(keyboard.navigationComplete).toBe(phase === 'partial' || phase === 'covered')
        if (phase === 'partial') expect(keyboard.candidateCount).toBe(5)
        if (phase === 'covered') expect(keyboard.steps.find(step => step.selector === '#second >>> #action')?.indicator).toBe('unknown')
        if (phase === 'healthy') {
          expect(keyboard.limitations).toContain('embedded_frame_uninspected')
          expect(keyboard.steps.find(step => step.selector === '#second >>> #action')?.indicator).toBe('styled')
        }
      }
      componentKeyboard = 'failed'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const recurrence = await requestScheduledSiteRun({ projectId: componentSite, userId: componentUser, interval: 'weekly', scheduledAt: tick, now: tick })
      await completed(recurrence.auditId!, true)
      const recurred = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: flag.checkId } })
      expect(recurred).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurred.id } })).toMatchObject({ improvementId: original.improvementId })
    } finally { componentKeyboard = 'failed'; transport.mockRestore() }
  }, 180_000)

  it('releases stalled private storage, retains independent observations and finalizes honest partial coverage', async () => {
    const transport = fixtureTransport(), storageConnections = new Set<import('node:net').Socket>()
    const storageUserId = 'storage-owner-' + suffix, storageSiteId = 'storage-site-' + suffix
    await prisma.user.create({ data: { id: storageUserId, email: storageUserId + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: storageSiteId, userId: storageUserId, name: 'Storage interruption fixture',
      url: origin + '/performance-fixture', canonicalHost: 'example.com' } })
    let storageRequests = 0
    const storageServer = createServer(request => { storageRequests++; request.resume() })
    storageServer.on('connection', socket => { storageConnections.add(socket); socket.once('close', () => storageConnections.delete(socket)) })
    await new Promise<void>(resolve => storageServer.listen(0, '127.0.0.1', resolve))
    const storageOrigin = 'http://127.0.0.1:' + (storageServer.address() as { port: number }).port
    for (const [key, value] of Object.entries({ R2_ACCOUNT_ID: 'fixture', R2_ACCESS_KEY_ID: 'fixture-key', R2_SECRET_ACCESS_KEY: 'fixture-secret',
      R2_BUCKET_NAME: 'fixture-bucket', R2_PUBLIC_URL: storageOrigin, R2_S3_ENDPOINT: storageOrigin, R2_FORCE_PATH_STYLE: 'true' })) vi.stubEnv(key, value)
    // Exercise the production S3 adapter without switching unrelated worker
    // behavior to production mode. Native capture and deadline propagation stay real.
    const storage = vi.spyOn(screenshotStorage, 'uploadScreenshot').mockImplementation(async (auditId, device, buffer, key, options) => {
      try { return await uploadToS3(auditId, device, buffer, key, options) }
      catch (error) { throw new StorageUploadError('Controlled private storage interruption', { cause: error }) }
    })
    try {
      releaseResources(); await getAuditTaskQueue('browser').pause()
      const admitted = await requestSiteRun({ projectId: storageSiteId, userId: storageUserId, outcomeIds: [], source: 'WEB', scope: 'SITE',
        url: origin + '/performance-fixture', idempotencyKey: 'storage-outage-source' })
      const auditId = admitted.auditId!
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'captures' } }))
        .not.toBeNull(), { timeout: 10_000, interval: 100 })
      // Keep this storage fault focused. Unrelated provider and interaction
      // work is unavailable, rather than substituted with successful evidence.
      await prisma.auditExecutionTask.updateMany({ where: { auditId, workKind: { notIn: ['http', 'browser', 'captures', 'check', 'finalize'] } },
        data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(auditId))
      await getAuditTaskQueue('browser').resume()
      await vi.waitFor(async () => {
        expect(storageRequests).toBeGreaterThan(0)
        expect(await prisma.flag.findFirst({ where: { auditId, checkId: 'security-headers-missing' } })).not.toBeNull()
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'browser' } })).toMatchObject({ workState: 'COMPLETED' })
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'captures' } })).toMatchObject({ workState: 'RUNNING' })
      }, { timeout: 15_000, interval: 100 })
      await vi.waitFor(async () => {
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId, workKind: 'captures' } })
        expect(task).toMatchObject({ workState: 'RETRY_WAIT', workErrorCode: 'STORAGE_UPLOAD_INTERRUPTED', workAttempts: 1 })
        expect(task.workLeaseUntil?.getTime() ?? 0).toBeLessThan(Date.now())
      }, { timeout: 20_000, interval: 100 })
      await vi.waitFor(() => expect(storageConnections.size).toBe(0))
      await prisma.auditExecutionTask.updateMany({ where: { auditId, workKind: 'captures' }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(auditId))
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } }))
        .toMatchObject({ status: 'COMPLETED', reportCompleteness: 'PARTIAL', improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 100 })
      expect(await prisma.screenshot.count({ where: { auditId } })).toBe(0)
      expect(await prisma.flag.findFirst({ where: { auditId, checkId: 'security-headers-missing' } })).not.toBeNull()
    } finally {
      storage.mockRestore(); transport.mockRestore(); vi.unstubAllEnvs()
      storageServer.closeAllConnections()
      await new Promise<void>(resolve => storageServer.close(() => resolve()))
      await prisma.user.delete({ where: { id: storageUserId } })
    }
  }, 90_000)

  it('retains independent native copy findings and their limits through unavailable HTML, reassessment and recurrence', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/independent-copy'
    const owner = userId + '-copy', siteId = projectId + '-copy'
    const ids = ['h1-generic', 'unreplaced-template-token', 'messaging-weak-value-prop', 'friction-trial-commitment-unclear', 'trust-unsupported-claims']
    const copyModules = ['content', 'slop', 'messaging-clarity', 'conversion-friction', 'trust-psychology']
    const complete = (auditId: string) => vi.waitFor(async () => {
      // This fixture proves native copy collection and evaluation. Unrelated
      // provider, media and interaction work stays explicitly unavailable.
      await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' },
        workKind: { in: ['captures', 'pagespeed', 'google', 'keyboard', 'flow', 'slow-replay', 'journeys', 'motion', 'overlays', 'automatic-accounts'] } },
        data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(auditId))
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 40_000, interval: 150 })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume()
      await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
      await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Copy fixture', url: pageUrl, canonicalHost: 'example.com', accountChecksEnabled: false } })
      // Seed only a previously discovered URL, without a passing observation.
      await prisma.audit.create({ data: { userId: owner, projectId: siteId, url: pageUrl, status: 'COMPLETED', completedAt: new Date(),
        executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE', checks: {}, outcomes: [], verificationTarget: null },
        pages: { create: { url: pageUrl, normalizedUrl: pageUrl, role: 'primary', position: 0, status: 'COMPLETED' } } } })
      const check = async (phase: string) => {
        const run = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'CATEGORY',
          categoryArea: 'conversion', idempotencyKey: 'copy-' + phase })
        await complete(run.auditId!)
        return run.auditId!
      }
      const sourceId = await check('failed')
      const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: sourceId, targetKey: 'task:p0:browser' } })
      expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null,
        snapshot: { desktopHtml: null, desktopHtmlTruncated: true, renderedCopy: { complete: true, pageUrl }, renderedCopyScope: { pageUrl, finalUrl: pageUrl } } })
      expect((readArtifact(browser.workResult, 'browser').data.snapshot as { renderedScope?: unknown }).renderedScope).toBeUndefined()
      const flags = await prisma.flag.findMany({ where: { auditId: sourceId, checkId: { in: ids } }, include: { improvementOccurrence: true } })
      expect(flags.map(flag => flag.checkId).sort()).toEqual([...ids].sort())
      const token = flags.find(flag => flag.checkId === 'unreplaced-template-token')!
      expect(token.improvementOccurrence).not.toBeNull()
      for (const moduleKey of copyModules) {
        const row = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: sourceId, targetKey: 'module:' + moduleKey } })
        expect(checkReceiptSchema.parse(row.detail).assertions.some(assertion => assertion.complete === true)).toBe(true)
      }
      independentCopy = 'unavailable'
      const unavailable = await check('unavailable')
      expect(await prisma.flag.count({ where: { auditId: unavailable, checkId: { in: ids } } })).toBe(0)
      for (const moduleKey of copyModules) {
        const row = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: unavailable, targetKey: 'module:' + moduleKey } })
        expect(checkReceiptSchema.parse(row.detail).complete).toBe(false)
      }
      independentCopy = 'healthy'
      const healthy = await check('reassessed')
      expect(await prisma.flag.count({ where: { auditId: healthy, checkId: { in: ids } } })).toBe(0)
      const message = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: healthy, targetKey: 'module:messaging-clarity' } })
      expect(checkReceiptSchema.parse(message.detail)).toMatchObject({ complete: true, passed: true })
      const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: token.id, idempotencyKey: 'copy-repair',
        changeSummary: 'Replace the remaining template text with the intended customer copy' })
      const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: token.id,
        attemptId: fix.attemptId, idempotencyKey: 'copy-reassess-original' })
      if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Copy reassessment was not admitted')
      await complete(verified.verificationAuditId!)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: token.id } })).not.toMatchObject({ status: 'FIXED' })
      independentCopy = 'failed'
      const recurring = await check('recurring')
      const again = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring, checkId: token.checkId }, include: { improvementOccurrence: true } })
      expect(again.fingerprint).toBe(token.fingerprint)
      expect(again.improvementOccurrence?.improvementId).toBe(token.improvementOccurrence!.improvementId)
    } finally { independentCopy = 'failed'; transport.mockRestore(); await prisma.user.deleteMany({ where: { id: owner } }) }
  }, 180_000)

  it.each([false, true])('collects CTA style changes through the worker without certifying advisory judgments as repair (unavailable metadata: %s)', async unavailableMetadata => {
    const transport = fixtureTransport(), pageUrl = origin + '/action-hierarchy'
    const owner = userId + '-hierarchy-' + unavailableMetadata, siteId = projectId + '-hierarchy-' + unavailableMetadata
    actionHierarchyBound = unavailableMetadata ? 'bytes' : 'none'
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume()
      await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
      await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Action hierarchy fixture', canonicalHost: 'example.com', url: pageUrl } })
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'COMPLETED', isPublic: false,
        startedAt: new Date(), completedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE',
          targetUrl: pageUrl, environment: 'production', checks: { 'competing-ctas': 1 }, outcomes: [], verificationTarget: null } } })
      const capture = await captureScreenshots(pageUrl, source.id, undefined, { runFlow: false, captureMedia: false })
      const checked = await runAllChecks(pageUrl, capture.desktopHtml ? parseMetadataFromHtml(capture.desktopHtml, pageUrl) : null, null, null, [], undefined,
        capture.captureMetrics, undefined, undefined, true, ['cta-focus'], { renderedScope: capture.renderedScope })
      expect(checked.flags.map(flag => flag.checkId)).toEqual(['competing-ctas'])
      await persistControlledNativeSource(source.id, checked.flags.map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'competing-ctas' } })
      let incompleteStyleReceipt: ReturnType<typeof checkReceiptSchema.parse> | undefined
      for (const phase of ['secondary', 'complex', 'competing'] as const) {
        actionHierarchy = phase
        actionHierarchyBound = unavailableMetadata ? 'records' : 'none'
        const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id,
          idempotencyKey: 'action-style-fix:' + phase, changeSummary: 'Adjust the primary and secondary action styles' })
        const result = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id,
          attemptId: fix.attemptId, idempotencyKey: 'action-style-verify:' + phase })
        if (!result.ok || !('verificationAuditId' in result)) throw new Error('Action style verification was not admitted')
        const auditId = result.verificationAuditId!
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 100 })
        const browser = readBrowserEvidence(await prisma.auditExecutionTask.findMany({ where: { auditId, workKind: 'browser' } }))!
        if (unavailableMetadata) expect(browser.data).toMatchObject({ metadata: null, snapshot: { desktopHtmlTruncated: false } })
        const measured = (browser.data.snapshot as { captureMetrics: CaptureMetrics }).captureMetrics
        expect(measured).toMatchObject({ competingPrimaryCtaCount: phase === 'secondary' ? 1 : phase === 'complex' ? 0 : 3,
          competingPrimaryCtaComplete: phase !== 'complex' })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId, targetKey: 'module:cta-focus' } })
        const styleReceipt = checkReceiptSchema.parse(receipt.detail)
        if (phase === 'complex') incompleteStyleReceipt = styleReceipt
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ reportCompleteness: phase === 'complex' ? 'PARTIAL' : 'FULL' })
        expect(styleReceipt).toMatchObject(phase === 'complex' ? { complete: false, passed: false } : { passed: phase === 'secondary' })
        expect(styleReceipt.assertions).toMatchObject([{ disposition: 'observed', complete: phase !== 'complex',
          passed: phase === 'secondary' }])
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }))
          .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      }
      if (!unavailableMetadata) {
        // Reproduce a completed older evaluator checkpoint with conflicting
        // summary bits. Recovery must inspect its recorded unknown criterion.
        const evaluation = getAuditTaskQueue('evaluate')
        await evaluation.pause()
        let legacyAuditId = ''
        try {
          actionHierarchy = 'complex'
          const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id,
            idempotencyKey: 'old-style-summary-fix', changeSummary: 'Review the original action styling' })
          const result = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id,
            attemptId: fix.attemptId, idempotencyKey: 'old-style-summary-verify' })
          if (!result.ok || !('verificationAuditId' in result)) throw new Error('Old-summary recovery was not admitted')
          legacyAuditId = result.verificationAuditId!
          await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: legacyAuditId, workKind: 'browser' } }))
            .toMatchObject({ workState: 'COMPLETED' }), { timeout: 20_000, interval: 100 })
          const check = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: legacyAuditId, workKind: 'check' } })
          const raw = { ...incompleteStyleReceipt!, passed: true, complete: true,
            execution: { ...incompleteStyleReceipt!.execution!, auditId: legacyAuditId, taskId: check.id, collectedAt: new Date().toISOString() } }
          await prisma.auditVerificationReceipt.create({ data: { auditId: legacyAuditId, targetKey: 'module:cta-focus', scopeKey: 'page:' + pageUrl,
            source: 'DETERMINISTIC', status: 'COMPLETED', pageUrl, checkVersion: 1, detail: raw as never } })
          await prisma.auditExecutionTask.update({ where: { id: check.id }, data: { status: 'COMPLETED', workState: 'COMPLETED',
            workAttempts: 1, workLeaseUntil: null, workResult: serializeArtifact('check', { flags: [], receipt: raw }) as never } })
          await dispatchReadyTasks(await reconcileTasks(legacyAuditId))
        } finally { await evaluation.resume() }
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: legacyAuditId } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date), reportCompleteness: 'PARTIAL', failedModules: expect.arrayContaining(['cta-focus']) }),
        { timeout: 20_000, interval: 100 })
        const persisted = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: legacyAuditId, targetKey: 'module:cta-focus' } })
        expect(persisted.detail).toMatchObject({ passed: true, complete: true, assertions: [{ complete: false, disposition: 'observed' }] })
        expect(projectCheckResults(legacyAuditId, [persisted]).map(row => row.status)).toEqual(['unknown', 'unknown'])
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      }
    } finally { actionHierarchy = 'competing'; actionHierarchyBound = 'none'; transport.mockRestore() }
  }, 120_000)

  it('verifies moving the original mobile action through the worker and retains recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/mobile-placement'
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      await prisma.project.update({ where: { id: projectId }, data: { url: pageUrl } })
      const run = async (key: string, source: 'WEB' | 'WATCH') => {
        const result = await requestSiteRun({ projectId, userId, url: pageUrl, outcomeIds: [], scope: 'SITE', source, idempotencyKey: key })
        await completeDocumentScope(result.auditId!, 45_000)
        return result.auditId!
      }
      const source = await run('mobile-placement-source', 'WEB')
      const sourceReceipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source, targetKey: 'module:mobile-ux-quality' } })
      expect(checkReceiptSchema.parse(sourceReceipt.detail).assertions).toContainEqual(expect.objectContaining({
        key: 'mobile-cta-position', complete: true, passed: false,
      }))
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source, checkId: 'mobile-cta-thumb-zone' } })
      for (const phase of ['replaced', 'restored'] as const) {
        mobilePlacement = phase
        const repair = await recordSiteFlagFix({ siteId: projectId, userId, flagId: flag.id,
          idempotencyKey: 'mobile-placement-fix:' + phase, changeSummary: 'Move the original mobile signup button' })
        const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, userId, flagId: flag.id,
          attemptId: repair.attemptId, idempotencyKey: 'mobile-placement-check:' + phase })
        if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Mobile placement verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: verification.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 25_000, interval: 100 })
        const measured = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verification.verificationAuditId!,
          targetKey: 'module:mobile-ux-quality' } })
        expect(checkReceiptSchema.parse(measured.detail).assertions).toContainEqual(expect.objectContaining({
          key: 'mobile-cta-position', complete: true, passed: true,
        }))
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: repair.attemptId } })).toMatchObject({
          outcome: phase === 'restored' ? 'IMPROVED' : 'INCONCLUSIVE', comparable: phase === 'restored',
        })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({
          status: phase === 'restored' ? 'FIXED' : 'OPEN',
        })
      }
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      mobilePlacement = 'failed'
      const next = await run('mobile-placement-recurrence', 'WATCH')
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: next, checkId: flag.checkId } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({
        improvementId: original.improvementId, kind: 'REGRESSED',
      })
    } finally { mobilePlacement = 'failed'; transport.mockRestore() }
  }), 120_000)

  it('verifies repair and recurrence of the original mobile input cohort after inconclusive samples', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/input-sizing'
    const owner = userId + '-inputs', siteId = projectId + '-inputs'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Input sizing fixture', canonicalHost: 'example.com', url: pageUrl } })
    const completed = (auditId: string, bounded = false) => vi.waitFor(async () => {
      if (bounded) {
        // Native page capture supplies actual font measurements. Unrelated
        // external and interaction responsibilities remain unavailable.
        await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' },
          workKind: { in: ['captures', 'pagespeed', 'google', 'keyboard', 'flow', 'slow-replay', 'journeys', 'motion', 'overlays'] } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(auditId))
      }
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 60_000, interval: 100 })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      inputSizing = 'failed'
      const source = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'SITE',
        idempotencyKey: 'input-sizing-source' })
      await completed(source.auditId!, true)
      const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({
        where: { auditId: source.auditId!, targetKey: 'module:mobile-ux-quality' },
      })
      expect(checkReceiptSchema.parse(receipt.detail).execution?.checkVersion).toBe(2)
      expect(projectCheckResults(source.auditId!, [receipt])).toContainEqual(expect.objectContaining({
        assertionKey: 'mobile-input-fonts', area: 'performance', status: 'findings',
      }))
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'mobile-input-zoom' } })
      expect(flag.evidenceTargets).toMatchObject([{ selector: '#original > label:nth-of-type(1) > input:nth-of-type(1)' }])
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      for (const phase of ['failed', 'removed', 'changed', 'expanded'] as const) {
        inputSizing = phase
        const fixed = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id,
          idempotencyKey: 'input-sizing-fix:' + phase, changeSummary: 'Restore mobile text sizing on the recorded signup form' })
        const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id,
          attemptId: fixed.attemptId, idempotencyKey: 'input-sizing-verify:' + phase })
        if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Input sizing verification was not admitted')
        await completed(verification.verificationAuditId!)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fixed.attemptId } })).toMatchObject({
          outcome: phase === 'failed' ? 'UNCHANGED' : 'INCONCLUSIVE',
          comparable: phase === 'failed' })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: verification.verificationAuditId!, targetKey: { startsWith: 'task:' } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['browser', 'check', 'finalize'])
        expect(tasks.find(task => task.workKind === 'browser')!.workInput).toMatchObject({ device: 'mobile' })
      }
      inputSizing = 'failed'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const watch = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
      await completed(watch.auditId!, true)
      const recurring = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId } })
      // No comparable recovery occurred. This remains the original incident.
      expect(recurring).toMatchObject({ status: 'OPEN', fingerprint: flag.fingerprint })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurring.id } })).toMatchObject({ improvementId: original.improvementId, kind: 'OBSERVED' })

      inputSizing = 'restored'
      const fixed = await recordSiteFlagFix({ siteId, userId: owner, flagId: recurring.id,
        idempotencyKey: 'input-sizing-fix:restored', changeSummary: 'Restore 16px sizing on the original email control' })
      const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: recurring.id,
        attemptId: fixed.attemptId, idempotencyKey: 'input-sizing-verify:restored' })
      if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Input sizing repair verification was not admitted')
      await completed(verification.verificationAuditId!)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fixed.attemptId } })).toMatchObject({
        outcome: 'IMPROVED', comparable: true,
      })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: recurring.id } })).toMatchObject({
        status: 'FIXED', resolvedInId: verification.verificationAuditId,
      })
      inputSizing = 'failed'
      const nextTick = new Date(tick.getTime() + 8 * 24 * 60 * 60 * 1000)
      const watchAfterRepair = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: nextTick, now: nextTick })
      await completed(watchAfterRepair.auditId!, true)
      const regression = await prisma.flag.findFirstOrThrow({ where: { auditId: watchAfterRepair.auditId!, checkId: flag.checkId } })
      expect(regression).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: regression.id } })).toMatchObject({
        improvementId: original.improvementId, kind: 'REGRESSED',
      })
    } finally { inputSizing = 'failed'; transport.mockRestore() }
  }, 180_000)

  it.each([false, true])('retains independent structured markup failures through bounded page context, exact property repair and Watch recurrence (unavailable full document: %s)', async unavailable => {
    structuredLarge = unavailable
    const transport = fixtureTransport(), pageUrl = origin + '/structured-isolation'
    const owner = userId + '-structured-' + unavailable, siteId = projectId + '-structured-' + unavailable
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Structured evidence fixture', canonicalHost: 'example.com', url: pageUrl } })
    const completed = (auditId: string, bounded = false) => vi.waitFor(async () => {
      if (bounded) {
        await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' },
          workKind: { in: ['captures', 'pagespeed', 'google', 'keyboard', 'flow', 'slow-replay', 'journeys', 'motion', 'overlays'] } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(auditId))
      }
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 60_000, interval: 100 })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'structured-source' })
      await completed(source.auditId!, true)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'search-structured-feature' } })
      const syntax = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'search-structured-invalid' } })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'task:p0:browser' } })
      expect(browser.workResult).toMatchObject({ data: { snapshot: { renderedSearchSnapshot: { sections: {
        structured: { complete: true }, text: { complete: false }, metadata: { complete: false },
      } } } } })
      const presentation = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'module:search-presentation' } })
      expect(searchReceiptSchema.parse(presentation.detail).observations.find(item => item.checkId === 'title-missing'))
        .toMatchObject({ disposition: unavailable ? 'unknown' : 'passed' })
      for (const phase of ['failed', 'changed', 'missing-property', 'repaired'] as const) {
        structuredPhase = phase
        const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id, idempotencyKey: 'structured-fix:' + phase,
          changeSummary: 'Correct the original Product offer price' })
        const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id,
          attemptId: fix.attemptId, idempotencyKey: 'structured-verify:' + phase })
        if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Structured markup verification was not admitted')
        await completed(verification.verificationAuditId!)
        const inconclusive = phase === 'changed' || phase === 'missing-property'
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: phase === 'failed' ? 'UNCHANGED' : inconclusive ? 'INCONCLUSIVE' : 'IMPROVED', comparable: !inconclusive })
        if (inconclusive) expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verification.verificationAuditId!, targetKey: 'module:search-structured-data' } })
        expect(receipt.detail).toMatchObject({ observations: expect.arrayContaining([
          expect.objectContaining({ checkId: 'search-structured-invalid', disposition: 'failed' }),
        ]) })
        const content = searchReceiptSchema.parse(receipt.detail).observations.filter(item => item.checkId === 'search-structured-content')
        expect(content).toEqual(unavailable ? [expect.objectContaining({ disposition: 'unknown', reason: 'content_context_incomplete' })] : [])
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: syntax.id } })).toMatchObject({ status: 'OPEN' })
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED' })
      structuredPhase = 'failed'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const watch = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
      await completed(watch.auditId!, true)
      const recurring = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId } })
      expect(recurring).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurring.id } })).toMatchObject({ improvementId: original.improvementId })
      structuredPhase = 'different-property'
      if (unavailable) {
        const swapAt = new Date(tick.getTime() + 7 * 24 * 60 * 60 * 1000)
        const swap = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: swapAt, now: swapAt })
        await completed(swap.auditId!, true)
        const different = await prisma.flag.findFirstOrThrow({ where: { auditId: swap.auditId!, checkId: recurring.checkId } })
        expect(different).toMatchObject({ status: 'OPEN', attentionPolicy: { markupTargets: expect.arrayContaining([
          expect.objectContaining({ properties: ['url'] }),
        ]) } })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: recurring.id } })).toMatchObject({ status: 'FIXED', resolvedInId: swap.auditId })
        const swapAudit = await prisma.audit.findUniqueOrThrow({ where: { id: swap.auditId! } })
        const comparison = await getFlagDiffSummary(swapAudit.parentId, swapAudit.id)
        expect(comparison.fixed.map(item => item.id)).toContain(recurring.id)
        expect(comparison.newIssues.map(item => item.id)).toContain(different.id)
        const site = (await loadSiteRecord(siteId))!
        expect((await loadSiteFlags(site)).find(item => item.checkId === recurring.checkId))
          .toMatchObject({ sourceFlagId: different.id, verificationState: 'still_open' })
        structuredPhase = 'failed'
        const returnAt = new Date(swapAt.getTime() + 7 * 24 * 60 * 60 * 1000)
        const returns = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: returnAt, now: returnAt })
        await completed(returns.auditId!, true)
        const again = await prisma.flag.findFirstOrThrow({ where: { auditId: returns.auditId!, checkId: recurring.checkId } })
        expect(again).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
        expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } })).toMatchObject({ improvementId: original.improvementId })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: different.id } })).toMatchObject({ status: 'FIXED', resolvedInId: returns.auditId })
        expect((await loadSiteFlags(site)).find(item => item.checkId === recurring.checkId))
          .toMatchObject({ sourceFlagId: again.id, verificationState: 'regressed' })
        return
      }
      const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: recurring.id, idempotencyKey: 'structured-fix:different-property',
        changeSummary: 'Repair the recurring Product price' })
      const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: recurring.id,
        attemptId: fix.attemptId, idempotencyKey: 'structured-verify:different-property' })
      if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Structured markup verification was not admitted')
      await completed(verification.verificationAuditId!)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
        outcome: 'IMPROVED', comparable: true, evidenceReference: { afterAuditId: verification.verificationAuditId, afterFlagId: null },
      })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: recurring.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verification.verificationAuditId })
      const different = await prisma.flag.findFirstOrThrow({ where: { auditId: verification.verificationAuditId!, checkId: recurring.checkId } })
      expect(different).toMatchObject({ status: 'OPEN', attentionPolicy: { markupTargets: expect.arrayContaining([
        expect.objectContaining({ properties: ['url'] }),
      ]) } })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: different.id } })).toMatchObject({ kind: 'OBSERVED' })
    } finally { structuredPhase = 'failed'; structuredLarge = false; transport.mockRestore() }
  }, 180_000)

  it('reassesses native analytics declarations through unavailable metadata and repeated observations', async () => withNativeScenario(async ({ projectId, userId }) => {
    const pageUrl = origin + '/tracking-markup', checkId = 'measurement-ga-gtm-posthog-missing', transport = fixtureTransport()
    const peerUrl = origin + '/tracking-markup-peer'
    await prisma.project.update({ where: { id: projectId }, data: { url: pageUrl } })
    const completeCategory = async (auditId: string) => vi.waitFor(async () => {
      const retired = await prisma.auditExecutionTask.updateMany({ where: { auditId, workKind: 'flow',
        workState: { notIn: ['COMPLETED', 'BLOCKED', 'EXHAUSTED'] } }, data: { workRecoveryUntil: new Date(0) } })
      if (retired.count) await dispatchReadyTasks(await reconcileTasks(auditId))
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 25_000, interval: 250 })
    try {
      markupMode = 'missing'; await getAuditTaskQueue('browser').resume(); await pauseExternalQueues()
      const source = await requestSiteRun({ projectId, userId, source: 'WEB', scope: 'SITE', outcomeIds: [], idempotencyKey: 'native-markup-source' })
      await completeDocumentScope(source.auditId!, 45_000, 'measurement')
      const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'task:p0:browser' } })
      expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: { publicTrustSignals: { hasAnalytics: false } } })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId, pageUrl } })
      async function measurement(auditId: string, url: string) {
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId, targetKey: 'module:measurement', scopeKey: 'page:' + url } })
        return checkReceiptSchema.parse(receipt.detail)
      }
      expect((await measurement(source.auditId!, peerUrl)).assertions.find(assertion => assertion.key === 'analytics-markup'))
        .toMatchObject({ passed: true, complete: true })
      expect(await prisma.flag.count({ where: { auditId: source.auditId!, pageUrl: peerUrl, checkId } })).toBe(0)
      // Preserve the existing low-confidence advisory. A markup absence hint
      // does not become a customer incident or a provider-recording claim.
      expect(await prisma.improvementOccurrence.findUnique({ where: { flagId: flag.id } })).toBeNull()
      for (const phase of ['prose', 'unavailable', 'ga', 'late-tag', 'large-prose'] as const) {
        markupMode = phase
        const declared = phase === 'ga' || phase === 'late-tag'
        const run = await requestSiteRun({ projectId, userId, source: 'WEB', scope: 'CATEGORY', categoryArea: 'tracking', outcomeIds: [],
          idempotencyKey: 'native-markup-reassess:' + phase })
        await completeCategory(run.auditId!)
        const observations = await measurement(run.auditId!, pageUrl)
        expect(observations.assertions.find(assertion => assertion.key === 'analytics-markup'), phase).toMatchObject({
          passed: declared, complete: phase !== 'unavailable' })
        expect(observations.assertions.find(assertion => assertion.key === 'tracking-library')).toMatchObject({ complete: false, passed: false })
        expect(observations.assertions.find(assertion => assertion.key === 'tracking-provider-recording')).toMatchObject({ complete: false, passed: false })
        const comparison = scopedAssertionForTarget({ receipt: observations, checkId, flag })
        if (phase === 'unavailable') expect(comparison).toBeUndefined()
        else expect(comparison?.assertion).toMatchObject({ complete: true, passed: declared })
        expect(JSON.stringify(observations)).not.toContain('PRIVATE_MARKUP_KEY')
        const peer = await measurement(run.auditId!, peerUrl)
        expect(peer.assertions.find(assertion => assertion.key === 'analytics-markup')).toMatchObject({ passed: true, complete: true })
        expect(JSON.stringify(peer)).not.toContain('PRIVATE_MARKUP_PEER')
      }
      markupMode = 'missing'
      const watch = await requestSiteRun({ projectId, userId, source: 'WATCH', scope: 'SITE', outcomeIds: [], idempotencyKey: 'native-markup-recurrence' })
      await completeDocumentScope(watch.auditId!, 45_000, 'measurement')
      const recurring = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId, pageUrl } })
      expect(recurring).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUnique({ where: { flagId: recurring.id } })).toBeNull()
    } finally { markupMode = 'missing'; await resumeExternalQueues(); transport.mockRestore() }
  }), 180_000)

  it('verifies one Tracking request while another fails and recognizes recurrence in the grouped Flag', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/tracking-request-scope', requestStart = requests.length
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function run(phase: string, source: 'WEB' | 'WATCH' = 'WATCH') {
        const admitted = await requestSiteRun({ projectId, userId, scope: 'SITE', outcomeIds: [], source,
          url: pageUrl, idempotencyKey: 'tracking-request-scope:' + phase })
        await completeDocumentScope(admitted.auditId!)
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })
        const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, checkId: 'tracking-library-http-error' } })
        const targets = flag.evidenceTargets as Array<{ context: string }>
        return { audit, flag, contexts: targets.map(target => target.context), summary: await getFlagDiffSummary(audit.parentId, audit.id) }
      }

      const original = await run('original', 'WEB')
      expect(original.contexts).toEqual([expect.stringMatching(/^tracking:page_load:.*:request:v4:/)])
      trackingRepaired = true; extraTrackingLibrary = true
      const repaired = await run('repaired')
      expect(repaired.contexts).toHaveLength(1)
      expect(repaired.contexts[0]).not.toBe(original.contexts[0])
      expect(repaired.flag.status).toBe('OPEN')
      expect(repaired.summary.fixed).toEqual(expect.arrayContaining([expect.objectContaining({ id: original.flag.id })]))
      expect(repaired.summary.newIssues).toEqual(expect.arrayContaining([expect.objectContaining({ id: repaired.flag.id })]))
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.flag.id } }))
        .toMatchObject({ status: 'FIXED', resolvedInId: repaired.audit.id })

      trackingRepaired = false
      const repeated = await run('recurrence')
      expect(repeated.contexts.sort()).toEqual([...original.contexts, ...repaired.contexts].sort())
      expect(repeated.flag.status).toBe('REGRESSED')
      expect(repeated.summary.regressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: repeated.flag.id })]))
      expect(requests.slice(requestStart).some(path => path.startsWith('/_vercel/insights/view'))).toBe(false)
      expect(JSON.stringify(repeated.flag.evidenceTargets)).not.toMatch(/PRIVATE_(?:ORIGINAL|OTHER)/)
    } finally { trackingRepaired = false; extraTrackingLibrary = false; transport.mockRestore() }
  }), 90_000)

  it('observes Tracking library failures in loading and the public walk, then verifies both repaired scopes without delivering events', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    // This fixture owns page-load and public-action Tracking observations.
    // Unrelated browser duties remain explicitly unavailable, not simulated passes.
    try {
      await getAuditTaskQueue('browser').pause(); await pauseExternalQueues()
      const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', url: origin + '/tracking', idempotencyKey: 'tracking-source' })
      const beforeId = admitted.auditId!
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: beforeId, workKind: 'browser' } })).not.toBeNull()
      }, { timeout: 10_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: beforeId,
        workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'slow-replay', 'journeys', 'motion', 'overlays'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(beforeId))
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: beforeId, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 30_000, interval: 100 })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: beforeId } })).toMatchObject({ reportCompleteness: 'PARTIAL' })
      const walk = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: beforeId, targetKey: 'task:p0:flow' } })
      expect(await loadTechnologyProfile(beforeId)).toMatchObject({ status: 'complete',
        technologies: expect.arrayContaining([expect.objectContaining({ name: 'Vercel Analytics', category: 'analytics' })]) })
      expect(walk).toMatchObject({ workState: 'COMPLETED' })
      expect((readArtifact(walk.workResult, 'flow').data as { tracking: { requests: unknown[] } }).tracking.requests).toMatchObject([{ role: 'library', status: 503 }])
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: beforeId, checkId: 'tracking-library-http-error' } })
      const targets = flag.evidenceTargets as Array<{ context: string }>
      expect(targets.some(target => target.context.startsWith('tracking:page_load:'))).toBe(true)
      expect(targets.some(target => target.context.startsWith('tracking:public_action:'))).toBe(true)
      expect(targets.map(target => target.context)).toEqual(expect.arrayContaining([
        expect.stringMatching(/^tracking:page_load:.*:request:v4:[a-f0-9]{64}:capture:[a-f0-9]{64}:page:/),
        expect.stringMatching(/^tracking:public_action:.*:request:v5:[a-f0-9]{64}:capture:[a-f0-9]{64}:control:[a-f0-9]{64}:page:/),
      ]))
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      trackingRepaired = true
      async function verify(phase: string) {
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'tracking-fix:' + phase,
          changeSummary: 'Restore the requested tracking library endpoint' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'tracking-verification:' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId: flag.checkId!, attemptId: fix.attemptId, parentAuditId: beforeId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 30_000, interval: 100 })
        return { ...run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      trackingAlternateControl = true
      const alternate = await verify('same-library-different-control')
      expect(alternate.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      const alternateFlow = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: alternate.auditId!, targetKey: 'task:p0:flow' } })
      expect(readArtifact(alternateFlow.workResult, 'flow').data).toMatchObject({ tracking: { requests: [] }, result: { status: 'skipped' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      trackingAlternateControl = false
      trackingProject = trackingActionProject = 'PRIVATE_REPLACEMENT'
      expect((await verify('changed-project')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      trackingProject = 'PRIVATE_ORIGINAL'
      expect((await verify('changed-action-only')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      trackingActionProject = 'PRIVATE_ORIGINAL'
      trackingActionAfterNavigation = true
      const moved = await verify('same-library-after-navigation')
      expect(moved.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      const movedReceipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: moved.auditId!, targetKey: 'module:measurement' } })
      const movedLibrary = movedReceipts.flatMap(row => checkReceiptSchema.parse(row.detail).assertions)
        .find(item => item.key === 'tracking-library' && item.context?.startsWith('tracking:public_action:'))
      expect(movedLibrary).toMatchObject({ complete: true, passed: true })
      expect(movedLibrary!.context).not.toBe(targets.find(target => target.context.startsWith('tracking:public_action:'))!.context)
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      trackingActionAfterNavigation = false
      trackingFlood = true
      const capped = await verify('truncated-page-load')
      expect(capped.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      const cappedReceipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: capped.auditId!, targetKey: 'module:measurement' } })
      const libraries = cappedReceipts.flatMap(row => checkReceiptSchema.parse(row.detail).assertions.filter(item => item.key === 'tracking-library'))
      expect(libraries).toEqual(expect.arrayContaining([
        expect.objectContaining({ context: expect.stringMatching(/^tracking:page_load:/), complete: false, passed: false }),
        expect.objectContaining({ context: expect.stringMatching(/^tracking:public_action:/), complete: true, passed: true }),
      ]))
      expect(requests.some(path => path.startsWith('/_vercel/insights/view'))).toBe(false)
      trackingFlood = false
      for (const [kind, observation] of [['html', 'returned HTML'], ['empty', 'returned an empty response'],
        ['script_mime', 'nosniff policy'], ['network-authentication', 'HTTP 511']] as const) {
        trackingUnusableResponse = kind
        const unavailable = await verify(kind + '-instead-of-library')
        expect(unavailable.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.count({ where: { auditId: unavailable.auditId!, checkId: 'tracking-library-http-error' } })).toBe(0)
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        const moduleReceipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: unavailable.auditId!, targetKey: 'module:measurement' } })
        const libraries = moduleReceipts.flatMap(row => checkReceiptSchema.parse(row.detail).assertions.filter(item => item.key === 'tracking-library'))
        for (const phase of ['page_load', 'public_action']) expect(libraries).toContainEqual(expect.objectContaining({
          context: expect.stringContaining(`tracking:${phase}:`), complete: false, passed: false, observed: expect.stringContaining(observation),
        }))
      }
      trackingUnusableResponse = null
      const verified = await verify('repaired')
      const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: verified.auditId!, workKind: { not: null } } })
      expect(tasks.map(task => task.workKind).sort()).toEqual(['browser', 'check', 'finalize', 'flow'])
      const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verified.auditId!, targetKey: 'check:tracking-library-http-error' } })
      expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'browser-network' })
      expect((proof.evidenceReference as { supportingTasks: unknown[] }).supportingTasks).toHaveLength(2)
      expect(verified.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: verified.auditId!, targetKey: 'module:measurement' } })
      const results = projectCheckResults(verified.auditId!, receipts)
      expect(results.some(result => result.assertionKey === 'tracking-initiation' && result.status === 'observed')).toBe(true)
      expect(results.filter(result => result.assertionKey === 'tracking-http-response' || result.assertionKey === 'tracking-provider-recording').every(result => result.status === 'unknown')).toBe(true)
      expect(JSON.stringify(receipts)).not.toContain('PRIVATE_TRACKING_PAYLOAD')
      expect(requests.some(path => path.startsWith('/_vercel/insights/view'))).toBe(false)
      const site = await loadSiteHome(projectId)
      expect(site!.cards.find(card => card.id === 'tracking')?.state).not.toBe('healthy')
      // Overview sources identify the collector; provider detection is checked above.
      expect(site!.cards.find(card => card.id === 'tracking')?.sources).toContain('FixFlags browser')
      trackingRepaired = false
      const recurring = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: origin + '/tracking', idempotencyKey: 'tracking-recurrence' })
      // Care includes discovery and recorded-control continuations, each with
      // its own 40-second flow budget. Wait for their real committed evidence.
      await vi.waitFor(async () => {
        await prisma.auditExecutionTask.updateMany({ where: { auditId: recurring.auditId!,
          workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'slow-replay', 'journeys', 'motion', 'overlays'] }, workState: { not: 'COMPLETED' } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(recurring.auditId!))
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: recurring.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 90_000, interval: 100 }).catch(async error => {
        console.log('Unfinished Tracking recurrence tasks', await prisma.auditExecutionTask.findMany({
          where: { auditId: recurring.auditId!, workKind: { not: null }, workState: { not: 'COMPLETED' } },
          select: { targetKey: true, workKind: true, workState: true, workErrorCode: true, workDependencies: true },
        }))
        throw error
      })
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: recurring.auditId! } })).toMatchObject({ reportCompleteness: 'PARTIAL' })
      const recurrenceFlow = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: recurring.auditId!, targetKey: 'task:p0:flow' } })
      expect(recurrenceFlow.workState).toBe('COMPLETED')
      const flowData = readArtifact(recurrenceFlow.workResult, 'flow').data as {
        tracking: { requests: Array<{ role: string; status: number | null }> }; controlProgress?: { completed: number; total: number }
      }
      expect(flowData.tracking.requests).toContainEqual(expect.objectContaining({ role: 'library', status: 503 }))
      const controlContexts = (recurrenceFlow.workInput as { verificationContexts?: string[] }).verificationContexts
      if (controlContexts?.length) expect(flowData.controlProgress).toMatchObject({ completed: controlContexts.length + 1, total: controlContexts.length + 1 })
      const again = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId: 'tracking-library-http-error' } })
      expect(again).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } })).toMatchObject({ improvementId: original.improvementId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.auditId })
      trackingRepaired = true
      trackingEnabled = false
      const category = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'CATEGORY',
        categoryArea: 'tracking', idempotencyKey: 'tracking-tools-removed' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: category.auditId!, workKind: 'finalize' } }))
          .toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 30_000, interval: 100 })
      expect(await loadTechnologyProfile(category.auditId!)).toMatchObject({ status: 'complete', technologies: [] })
      const fresh = await loadSiteHome(projectId)
      expect(fresh!.cards.find(card => card.id === 'tracking')?.sources).not.toContain('Vercel Analytics')
      expect(fresh!.technology?.items.some(item => item.name === 'Vercel Analytics')).toBe(true)
      expect(await prisma.siteTechnology.findFirst({ where: { site: { hostname: 'example.com' }, technology: { name: 'Vercel Analytics' }, isCurrent: true } })).not.toBeNull()
      expect(JSON.stringify(await loadTechnologyProfile(beforeId))).not.toContain('PRIVATE_TRACKING_PAYLOAD')
      expect(JSON.stringify([flag.evidenceTargets, receipts])).not.toContain('PRIVATE_ORIGINAL')
      expect(JSON.stringify(receipts)).not.toContain('PRIVATE_REPLACEMENT')
    } finally { trackingEnabled = true; trackingRepaired = false; trackingUnusableResponse = null; trackingFlood = false; trackingActionAfterNavigation = false; trackingAlternateControl = false; trackingProject = trackingActionProject = 'PRIVATE_ORIGINAL'; transport.mockRestore() }
  }), 180_000)

  it('verifies checkout, sign-in and preview-image repairs through the real application, queue and worker', async () => withNativeScenario(async ({ projectId, userId }) => {
    destinationLarge = true
    const transport = fixtureTransport()
    try {
      await getAuditTaskQueue('browser').pause(); await pauseExternalQueues()
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', url: origin + '/destinations', idempotencyKey: 'destination-source' })
      const beforeId = source.auditId!
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: beforeId, workKind: 'browser' } })).not.toBeNull()
      }, { timeout: 10_000, interval: 100 })
      // These unrelated responsibilities are deliberately unavailable in this fixture.
      // The actual browser collector, destination evaluators and publication still run.
      await prisma.auditExecutionTask.updateMany({ where: { auditId: beforeId,
        workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'flow', 'slow-replay', 'journeys'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(beforeId))
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: beforeId, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 }).catch(async error => {
        console.log(await prisma.auditExecutionTask.findMany({ where: { auditId: beforeId, workKind: { not: null }, workState: { not: 'COMPLETED' } },
          select: { targetKey: true, workState: true, workErrorCode: true } }))
        throw error
      })
      expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: beforeId, workKind: 'browser',
        workInput: { path: ['device'], equals: 'desktop' } } })).toMatchObject({
        workResult: { data: { metadata: null, snapshot: { desktopHtmlTruncated: true,
          renderedSearchSnapshot: { documentBaseUrl: destinationOrigin + '/nested/', sections: {
            links: { complete: true, labelsComplete: true, observed: 2,
              html: '<a href="checkout-destination">Subscribe</a><a href="login-destination">Log in</a>' },
          } } } } },
      })
      destinationsRepaired = true
      destinationExtraActions = true
      for (const checkId of ['checkout-link-dead', 'auth-page-broken', 'og-image-broken']) {
        destinationSignIn = checkId === 'auth-page-broken'
        const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: beforeId, checkId } })
        expect(flag.evidenceTargets).toMatchObject([{ kind: 'page', context: expect.stringMatching(/^destination:/) }])
        if (checkId === 'checkout-link-dead') {
          destinationSignIn = true
          const restrictedFix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
            idempotencyKey: 'checkout-authentication-fix', changeSummary: 'Recheck checkout behind a sign-in response' })
          const restrictedRun = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'checkout-authentication-verification',
            verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId, attemptId: restrictedFix.attemptId, parentAuditId: beforeId } })
          await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: restrictedRun.auditId! } }))
            .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: restrictedFix.attemptId } }))
            .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
          destinationSignIn = false
        }
        if (destinationLarge) {
          destinationsRepaired = false
          destinationSignIn = false
          const unchangedFix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: checkId + '-large-unchanged-fix',
            changeSummary: 'Recheck the original public destination on a large page' })
          const unchangedRun = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: checkId + '-large-unchanged-verification',
            verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId: flag.checkId!, attemptId: unchangedFix.attemptId, parentAuditId: beforeId } })
          await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: unchangedRun.auditId! } }))
            .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: unchangedFix.attemptId } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
          destinationsRepaired = true
          destinationSignIn = checkId === 'auth-page-broken'
        }
        destinationBasePath = '/other/'
        const changedFix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: checkId + '-changed-base-fix',
          changeSummary: 'Point the document base at another destination' })
        const changedRun = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: checkId + '-changed-base-verification',
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId: flag.checkId!, attemptId: changedFix.attemptId, parentAuditId: beforeId } })
        await vi.waitFor(async () => {
          expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: changedRun.auditId!, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
        }, { timeout: 15_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: changedFix.attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ resolvedInId: null })
        destinationBasePath = '/nested/'
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: checkId + '-fix',
          changeSummary: 'Restore the original public destination' })
        const verified = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: checkId + '-verification',
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId: flag.checkId!, attemptId: fix.attemptId, parentAuditId: beforeId } })
        await vi.waitFor(async () => {
          expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: verified.auditId!, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
        }, { timeout: 15_000, interval: 100 })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: verified.auditId!, workKind: { not: null } } })
        const previewImage = checkId === 'og-image-broken'
        if (destinationLarge && previewImage) expect(tasks.find(task => task.workKind === 'http')?.workResult).toMatchObject({ data: {
          document: { complete: false }, publicPreview: { ogImage: 'preview.png', linkBaseUrl: destinationOrigin + '/nested/' },
        } })
        if (destinationLarge && !previewImage) expect(tasks.find(task => task.workKind === 'browser')?.workResult).toMatchObject({ data: {
          metadata: null, snapshot: { desktopHtmlTruncated: true, runtimeHeadMetadata: { ogImage: destinationOrigin + '/nested/preview.png' } },
        } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(previewImage ? ['check', 'finalize', 'http'] : ['browser', 'check', 'finalize'])
        const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verified.auditId!, targetKey: 'check:' + checkId } })
        expect(checkVerifierSchema.parse(proof.detail), checkId + ' recorded destination: ' + JSON.stringify(proof.detail))
          .toMatchObject({ verdict: 'passed', source: 'http', assertion: { complete: true } })
        if (checkId === 'auth-page-broken') expect(requests).toContain('/login?destinations')
        expect(await prisma.improvementAttempt.findUnique({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.auditId })
      }
      destinationLarge = false
      destinationExtraActions = false
      expect(requests.some(path => path.includes('checkout-new-'))).toBe(false)
      const canonical = await prisma.flag.findFirstOrThrow({ where: { auditId: beforeId, checkId: 'search-canonical-target' } })
      expect(canonical.attentionPolicy).toMatchObject({ version: 5, reason: 'canonical_target_broken' })
      const canonicalFix = await recordSiteFlagFix({ siteId: projectId, flagId: canonical.id, userId, idempotencyKey: 'based-canonical-fix',
        changeSummary: 'Restore the declared canonical target' })
      const canonicalRun = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'based-canonical-verification',
        verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: canonical.pageUrl!, checkId: canonical.checkId!, attemptId: canonicalFix.attemptId, parentAuditId: beforeId } })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: canonicalRun.auditId!, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 })
      const canonicalProof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: canonicalRun.auditId!, targetKey: 'check:search-canonical-target' } })
      expect(searchVerifierSchema.parse(canonicalProof.detail)).toMatchObject({ verdict: 'passed', comparable: true })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: canonicalFix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: canonical.id } })).toMatchObject({ status: 'FIXED', resolvedInId: canonicalRun.auditId })
      expect(requests).toContain('/nested/canonical-target')
      destinationLarge = true; destinationExtraActions = true; destinationsRepaired = false; destinationSignIn = false
      const recurring = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: origin + '/destinations',
        idempotencyKey: 'action-destinations-recurrence' })
      await vi.waitFor(async () => {
        await prisma.auditExecutionTask.updateMany({ where: { auditId: recurring.auditId!,
          workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'flow', 'slow-replay', 'journeys'] }, workState: { not: 'COMPLETED' } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(recurring.auditId!))
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: recurring.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 40_000, interval: 100 })
      for (const checkId of ['checkout-link-dead', 'auth-page-broken']) {
        const original = await prisma.flag.findFirstOrThrow({ where: { auditId: beforeId, checkId } })
        const again = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId } })
        expect(again).toMatchObject({ status: 'REGRESSED', fingerprint: original.fingerprint })
        const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: original.id } })
        expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } })).toMatchObject({ improvementId: occurrence.improvementId })
        expect(original.status).toBe('FIXED')
      }
      const recurringReceipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: recurring.auditId!, targetKey: 'module:auth-checkout' } })
      expect(checkReceiptSchema.parse(recurringReceipt.detail)).toMatchObject({ complete: false, passed: false })
    } finally { destinationsRepaired = false; destinationSignIn = false; destinationBasePath = '/nested/'; destinationLarge = false; destinationExtraActions = false; transport.mockRestore() }
  }), 120_000)

  it('publishes a missing graph snapshot when the worker resumes a completed broad report', async () => withNativeScenario(async ({ projectId, userId }) => {
    const pageUrl = origin + '/', completedAt = new Date()
    const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', completedAt,
      improvementProjectedAt: completedAt, executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE',
        environment: 'production', targetUrl: pageUrl, checks: {}, outcomes: [], verificationTarget: null } } })
    const flag = await prisma.flag.create({ data: { auditId: audit.id, checkId: 'title-missing', pageUrl, source: 'DETERMINISTIC',
      rubric: 'REACH', severity: 'IMPORTANT', confidence: 1, position: 0, fingerprint: randomUUID(),
      problem: 'Missing page title', evidence: 'Fixture result', whyItMatters: 'Fixture result', fix: 'Add a title' } })
    const task = await prisma.auditExecutionTask.create({ data: { auditId: audit.id, targetKey: 'task:finalize', source: 'EXECUTION',
      workKind: 'finalize', workState: 'READY', status: 'PENDING', workDispatchState: 'PENDING',
      workInput: { pageUrl, primary: true, position: 0, role: 'primary' } } })
    await dispatchReadyTasks([task.id])
    await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
      .toMatchObject({ workState: 'COMPLETED' }), { timeout: 10_000 })
    const stored = await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })
    expect(stored).toMatchObject({ completedAt, improvementProjectedAt: completedAt, siteId: expect.any(String) })
    expect(await prisma.issueOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })).toMatchObject({ siteId: stored.siteId })
  }))

  async function completeEngagementAudit(auditId: string, pageLoadOnly = false) {
    await vi.waitFor(async () => {
      // The HTTP, native page, public walk and network receipts run. Other
      // capabilities settle as unavailable for these focused fixtures.
      await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' }, OR: [
        { workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'slow-replay', 'journeys', 'overlays'] } },
        pageLoadOnly ? { workKind: 'flow' } : { workKind: 'flow', NOT: { targetKey: { endsWith: ':flow' } } },
      ] }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(auditId))
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({
        improvementProjectedAt: expect.any(Date), siteId: expect.any(String),
      })
      expect(await prisma.auditExecutionTask.findFirst({ where: { auditId, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
    }, { timeout: 60_000, interval: 200 })
  }

  it.each([503, 401])('independently verifies every engagement request through uncertainty, repair and recurrence (HTTP %s)', async status => withNativeScenario(async ({ projectId, userId }) => {
    engagementFailureStatus = status
    engagementMode = 'failed'
    const transport = fixtureTransport(), pageUrl = origin + '/engagement-network'
    const checkId = status === 503 ? 'api-engagement-server-error' : 'api-engagement-unauthorized'
    const pageLoadOnly = status === 401
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      if (pageLoadOnly) await getAuditTaskQueue('browser').pause()
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', url: pageUrl,
        idempotencyKey: 'engagement-source' })
      if (pageLoadOnly) {
        await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({
          where: { auditId: source.auditId!, targetKey: 'task:p0:flow' } })).not.toBeNull(), { timeout: 10_000, interval: 100 })
        await prisma.auditExecutionTask.updateMany({ where: { auditId: source.auditId!, workKind: 'flow' },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(source.auditId!))
        await getAuditTaskQueue('browser').resume()
      }
      await completeEngagementAudit(source.auditId!, pageLoadOnly)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId } })
      expect(await prisma.issueOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })).toMatchObject({ issueId: flag.issueId })
      expect(flag.verificationRule).toBe(ENGAGEMENT_VERIFICATION_RULE)
      expect(flag.evidenceTargets).toHaveLength(pageLoadOnly ? 1 : 2)
      expect(flag.evidenceTargets).toContainEqual(expect.objectContaining({
        context: expect.stringMatching(/^engagement:page_load:control:page:request:v4:/),
      }))
      if (pageLoadOnly) {
        const flow = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'task:p0:flow' } })
        expect(flow.workState).not.toBe('COMPLETED')
        const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'task:p0:browser' } })
        const { snapshot } = browserArtifactSchema.parse(readArtifact(browser.workResult, 'browser').data)
        expect(snapshot.engagement?.requests).toMatchObject([{ phase: 'page_load', status: 401 }])
        expect(JSON.stringify([snapshot.engagement, snapshot.networkFailures])).not.toContain('PRIVATE_ORIGINAL_REQUEST')
      } else expect(flag.evidenceTargets).toContainEqual(expect.objectContaining({
        context: expect.stringMatching(/^engagement:public_action:control:[a-f0-9]{64}:request:v4:/),
      }))
      expect(JSON.stringify([flag.evidence, flag.evidenceTargets])).not.toContain('PRIVATE_ORIGINAL_REQUEST')
      async function verify(phase: string) {
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'engagement-fix:' + phase,
          changeSummary: 'Restore the original engagement API responses' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'engagement-verify:' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId, parentAuditId: source.auditId!, attemptId: fix.attemptId } })
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
        const kinds = (await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, workKind: { not: null } } })).map(task => task.workKind).sort()
        expect(kinds).toEqual(pageLoadOnly ? ['browser', 'check', 'finalize'] : ['browser', 'check', 'finalize', 'flow'])
        return { run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      expect((await verify('unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      if (!pageLoadOnly) {
        engagementMode = 'partial'
        expect((await verify('partial')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      }
      for (const mode of pageLoadOnly ? [] : ['missing', 'changed', 'restricted', 'challenge', 'unexpected-html', 'truncated'] as const) {
        engagementMode = mode
        const observed = await verify(mode)
        expect(observed.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        if (mode === 'challenge' || mode === 'truncated' || mode === 'unexpected-html') {
          expect(await prisma.flag.count({ where: { auditId: observed.run.auditId!, checkId } })).toBe(0)
          const network = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: observed.run.auditId!,
            targetKey: 'module:network', scopeKey: { contains: ':phase:public_action' } } })
          expect(checkReceiptSchema.parse(network.detail).assertions).toEqual(expect.arrayContaining([expect.objectContaining({
            context: expect.stringMatching(/^engagement:public_action:/), complete: false, passed: false,
            observed: expect.stringContaining(mode === 'challenge' ? 'access challenge' : mode === 'unexpected-html' ? 'HTTP 200 with unexpected HTML' : 'request limit was reached'),
          })]))
        }
      }
      engagementMode = 'healthy'
      const repaired = await verify('repaired')
      expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.auditId })
      const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.run.auditId!, targetKey: 'check:' + checkId } })
      expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'browser-network' })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      engagementMode = 'failed'
      const watch = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: pageUrl,
        idempotencyKey: 'engagement-recurrence' })
      await completeEngagementAudit(watch.auditId!, pageLoadOnly)
      const again = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId } })
      expect(again.status).toBe('REGRESSED')
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } }))
        .toMatchObject({ improvementId: original.improvementId, kind: 'REGRESSED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.auditId })
    } finally { engagementMode = 'failed'; engagementFailureStatus = 503; await getAuditTaskQueue('browser').resume(); transport.mockRestore() }
  }), 180_000)

  it('leaves a Conversion Flag open when the same successful request happens before the original click', async () => withNativeScenario(async ({ projectId, userId }) => {
    const pageUrl = origin + '/engagement-same-document', checkId = 'api-engagement-server-error', transport = fixtureTransport()
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId, userId, url: pageUrl, scope: 'SITE', outcomeIds: [], source: 'WEB', idempotencyKey: 'engagement-click-source' })
      await completeEngagementAudit(source.auditId!)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId } })
      expect(flag.evidenceTargets).toEqual([expect.objectContaining({ context: expect.stringMatching(/^engagement:public_action:control:[a-f0-9]{64}:request:v4:/) })])
      engagementMode = 'healthy'
      for (const beforeClick of [true, false]) {
        engagementBeforeClick = beforeClick
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'engagement-click-fix:' + beforeClick,
          changeSummary: 'Restore the original contact request' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'engagement-click-verify:' + beforeClick,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId, parentAuditId: source.auditId!, attemptId: fix.attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 100 })
        const flow = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:flow' } })
        expect(checkReceiptSchema.parse(flow.detail).assertions).toContainEqual(expect.objectContaining({
          key: 'primary-action-click', passed: true, complete: true,
        }))
        const network = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:network' } })
        const assertion = checkReceiptSchema.parse(network.detail).assertions.find(item => item.key === 'engagement-server-response')
        expect(assertion).toMatchObject({ observed: expect.stringContaining('200 during public_action'), complete: !beforeClick, passed: !beforeClick })
        if (beforeClick) expect(assertion?.context).toBeUndefined()
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: beforeClick ? 'INCONCLUSIVE' : 'IMPROVED', comparable: !beforeClick,
        })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: beforeClick ? 'OPEN' : 'FIXED' })
      }
    } finally { engagementMode = 'failed'; engagementBeforeClick = false; transport.mockRestore() }
  }), 125_000)

  it('distinguishes rendered access challenges from genuine engagement document failures and repair', async () => withNativeScenario(async ({ projectId, userId }) => {
    const pageUrl = origin + '/engagement-document', checkId = 'api-engagement-server-error', transport = fixtureTransport()
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId, userId, url: pageUrl, scope: 'SITE', outcomeIds: [], source: 'WEB', idempotencyKey: 'engagement-document-source' })
      await completeEngagementAudit(source.auditId!)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, pageUrl, checkId } })
      expect(flag.evidenceTargets).toEqual([expect.objectContaining({ context: expect.stringMatching(/^engagement:public_action:control:[a-f0-9]{64}:request:v4:/) })])
      for (const mode of ['challenge', 'challenge-error', 'healthy'] as const) {
        engagementDocument = mode
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'engagement-document-fix:' + mode,
          changeSummary: 'Restore the requested contact page' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'engagement-document-verify:' + mode,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId, parentAuditId: source.auditId!, attemptId: fix.attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 100 })
        const healthy = mode === 'healthy'
        const network = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:network' } })
        expect(checkReceiptSchema.parse(network.detail).assertions).toContainEqual(expect.objectContaining({
          key: 'engagement-server-response', observed: expect.stringContaining(healthy ? '200 during public_action' : 'access challenge'),
          complete: healthy, passed: healthy,
        }))
        expect(await prisma.flag.count({ where: { auditId: run.auditId!, checkId } })).toBe(0)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: healthy ? 'IMPROVED' : 'INCONCLUSIVE', comparable: healthy,
        })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: healthy ? 'FIXED' : 'OPEN' })
      }
    } finally { engagementDocument = 'failed'; transport.mockRestore() }
  }), 125_000)

  it('publishes selected discovery failures beyond the source inventory prefix through the native worker', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/discovery-cohort', requestStart = requests.length
    discoveryUnrelatedLinks = true
    const spec = { version: 1, engine: 'progressive-v1', browserCollection: 'per-profile-v1', scope: 'SITE',
      targetUrl: pageUrl, environment: 'production', reviewDepth: 1,
      checks: { 'broken-internal-links': 1 }, outcomes: [], verificationTarget: null } as const
    const input = { pageUrl, position: 0, primary: true, role: 'primary' }
    const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', includeAi: false,
      reviewDepth: 1, executionSpec: spec, recoveryUntil: new Date(Date.now() + 120_000) } })
    try {
      // Only the declared HTTP, native link capture and discovery responsibilities
      // are exercised. Other catalog capabilities are outside this fixture.
      await persistTaskPlan(audit.id, [
        { kind: 'http', key: 'p0:http', scope: 'page:' + pageUrl, input, dependencies: [] },
        { kind: 'browser', key: 'p0:browser', scope: 'page:' + pageUrl, input: { ...input, device: 'desktop' }, dependencies: [] },
        { kind: 'discovery', key: 'discovery', scope: 'site', input, dependencies: ['p0:http', 'p0:browser'] },
        { kind: 'finalize', key: 'finalize', scope: 'site', input, dependencies: ['p0:http', 'p0:browser', 'discovery'] },
      ])
      await getAuditTaskQueue('browser').resume(); await getAuditTaskQueue('http').resume()
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } }))
        .toMatchObject({ status: 'COMPLETED', improvementProjectedAt: expect.any(Date), reportCompleteness: 'PARTIAL' }), { timeout: 30_000, interval: 100 })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, checkId: 'broken-internal-links' } })
      expect(flag).toMatchObject({ status: 'OPEN', affectedPaths: [pageUrl] })
      expect(flag.evidenceTargets).toHaveLength(2)
      expect((await recordedPageEvidence(audit.id)).flatMap(page => page.flags).some(flag => flag.checkId === 'broken-internal-links')).toBe(true)
      expect(requests.slice(requestStart).filter(url => url.startsWith('/discovery-probe/'))).toHaveLength(13)
      expect(requests.slice(requestStart).filter(url => url.startsWith('/discovery-unrelated/'))).toHaveLength(67)
      const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'discovery' } })
      expect(readArtifact(task.workResult, 'discovery').data).toMatchObject({ openCheckCount: 80, truncated: true })
      expect(readArtifact(task.workResult, 'discovery').data).not.toHaveProperty('plannedScope')
      const discovery = { limitReached: true, sourceIncomplete: false, unfinished: false }
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({
        reviewCoverage: { openCheckCount: 80, partial: true, discovery }, failedModules: expect.arrayContaining(['discovery']),
      })
      expect(await prisma.auditRunCost.findUniqueOrThrow({ where: { auditId: audit.id } })).toMatchObject({ openCheckRequests: 80 })
      const home = await loadSiteHome(projectId)
      expect(home?.presentation.coverage).toMatchObject({ pagesReached: 1, pagesExpected: 1, complete: false, discovery })
      expect(home?.monitoringHistory.find(entry => entry.id === audit.id)).toMatchObject({ completionState: 'PARTIAL', result: 'FLAG', discovery })
      expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: audit.id, targetKey: FLAG_COMPARISON_TARGET } }))
        .toMatchObject({ detail: { siteAssessment: { assessment: { result: 'FLAG', completeness: 'PARTIAL',
          gaps: expect.arrayContaining([{ area: 'site', reason: 'pages' }]) } } } })
    } finally { discoveryUnrelatedLinks = false; transport.mockRestore() }
  }), 45_000)

  it.each([false, true])('retains bounded discovery observations, admits fresh HTTP work and verifies every original destination (exhausted: %s)', async exhausted => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/discovery-cohort'
    const requestStart = requests.length
    discoveryPauseAtCheckpoint = true
    let releaseTail!: () => void
    discoveryTailGate = new Promise<void>(resolve => { releaseTail = resolve })
    const spec = { version: 1, engine: 'progressive-v1', browserCollection: 'per-profile-v1', scope: 'SITE',
      targetUrl: pageUrl, environment: 'production', reviewDepth: 1,
      checks: { 'broken-internal-links': 1 }, outcomes: [], verificationTarget: null } as const
    const input = { pageUrl, position: 0, primary: true, role: 'primary' }
    const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', includeAi: false,
      reviewDepth: 1, executionSpec: spec, recoveryUntil: new Date(Date.now() + 300_000) } })
    try {
      // This focused graph uses real HTTP, Chromium, discovery and finalization.
      // It makes no claim about unrelated catalog responsibilities.
      await persistTaskPlan(source.id, [
        { kind: 'http', key: 'p0:http', scope: 'page:' + pageUrl, input, dependencies: [] },
        { kind: 'browser', key: 'p0:browser', scope: 'page:' + pageUrl, input: { ...input, device: 'desktop' }, dependencies: [] },
        { kind: 'discovery', key: 'discovery', scope: 'site', input, dependencies: ['p0:http', 'p0:browser'] },
        { kind: 'finalize', key: 'finalize', scope: 'site', input, dependencies: ['p0:http', 'p0:browser', 'discovery'] },
      ])
      await getAuditTaskQueue('browser').resume(); await getAuditTaskQueue('http').resume()
      await dispatchReadyTasks(await reconcileTasks(source.id))
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: source.id, workKind: 'discovery' } }))
          .toMatchObject({ workState: 'READY', workGeneration: 1 })
        expect(await prisma.flag.findFirst({ where: { auditId: source.id, checkId: 'broken-internal-links' } }))
          .toMatchObject({ status: 'OPEN', evidenceTargets: [expect.any(Object)] })
      }, { timeout: 30_000, interval: 100 })
      const first = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.id, workKind: 'discovery' } })
      const checkpoint = readArtifact(first.workResult, 'discovery')
      expect(checkpoint).toMatchObject({ continuation: true, data: { openCheckCount: 5,
        observationProgress: { batchSize: DISCOVERY_BATCH_SIZE, completed: 6, total: 14, cohortId: expect.any(String) } } })
      expect(await prisma.auditVerificationReceipt.count({ where: { auditId: source.id, taskId: first.id, targetKey: OBSERVATION_COHORT_TARGET } })).toBe(1)
      const firstFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'broken-internal-links' } })
      expect(requests.slice(requestStart).filter(path => /^\/discovery-probe\//.test(path))).toHaveLength(5)
      if (exhausted) {
        await prisma.auditVerificationReceipt.create({ data: { auditId: source.id, targetKey: 'module:security', pageUrl,
          scopeKey: 'unrelated-observation', source: 'DETERMINISTIC', status: 'COMPLETED', detail: {
            kind: 'site-module-check', version: 1, module: 'security', pageUrl, applicable: true, passed: false, complete: false, assertions: [],
            execution: { auditId: 'foreign-audit', taskId: 'foreign-task', checkVersion: 1, source: 'http', collectedAt: new Date().toISOString() },
          } } })
        await prisma.auditExecutionTask.updateMany({ where: { id: first.id, workState: 'READY', workGeneration: 1 },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(source.id))
        await getAuditTaskQueue('http').resume()
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: source.id } }))
          .toMatchObject({ status: 'COMPLETED', reportCompleteness: 'PARTIAL', improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 })
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: first.id } }))
          .toMatchObject({ workState: 'EXHAUSTED', workGeneration: 1 })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: firstFlag.id } }))
          .toMatchObject({ status: 'OPEN', evidenceTargets: [expect.any(Object)] })
        expect((await recordedPageEvidence(source.id)).flatMap(page => page.flags).map(flag => flag.checkId)).toContain('broken-internal-links')
        expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source.id, targetKey: 'module:seo', status: 'FAILED' } }))
          .toMatchObject({ detail: { failed: true, complete: false } })
        expect(requests.slice(requestStart).filter(path => /^\/discovery-probe\//.test(path))).toHaveLength(5)
        const settled = await prisma.audit.findUniqueOrThrow({ where: { id: source.id } })
        expect(settled.failedModules).not.toContain('security')
        expect(settled.reviewCoverage).toMatchObject({ openCheckCount: 5, partial: true,
          discovery: { limitReached: false, sourceIncomplete: false, unfinished: true } })
        expect(await prisma.auditRunCost.findUniqueOrThrow({ where: { auditId: source.id } })).toMatchObject({ openCheckRequests: 5 })
        return
      }
      const independent = origin + '/discovery-independent'
      await persistTaskPlan(source.id, [{ kind: 'http', key: 'independent-http', scope: 'page:' + independent,
        input: { pageUrl: independent, position: 1, primary: false, role: 'linked' }, dependencies: [] }])
      await dispatchReadyTasks(await reconcileTasks(source.id))
      await getAuditTaskQueue('http').resume()
      await vi.waitFor(async () => {
        expect(requests).toContain('/discovery-probe/05')
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: source.id, targetKey: 'task:independent-http' } }))
          .toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 5000, interval: 50 })
      expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ workState: 'RUNNING' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: firstFlag.id } })).toMatchObject({ status: 'OPEN' })
      releaseTail()
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: source.id } }))
        .toMatchObject({ status: 'COMPLETED', improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 100 })
      for (let index = 0; index < 13; index++)
        expect(requests.slice(requestStart).filter(path => path === '/discovery-probe/' + String(index).padStart(2, '0'))).toHaveLength(1)
      const completed = await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: first.id } })
      expect(completed).toMatchObject({ workState: 'COMPLETED', workGeneration: 3 })
      expect(readArtifact(completed.workResult, 'discovery').data.openCheckCount).toBe(13)
      expect(await prisma.auditRunCost.findUniqueOrThrow({ where: { auditId: source.id } })).toMatchObject({ openCheckRequests: 13 })
      expect(await prisma.auditVerificationReceipt.count({ where: { auditId: source.id, taskId: first.id, targetKey: OBSERVATION_TARGET } })).toBe(3)
      const flag = await prisma.flag.findUniqueOrThrow({ where: { id: firstFlag.id } })
      expect(flag.evidenceTargets).toHaveLength(2)
      const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'discovery-cohort-fix',
        changeSummary: 'Restore both original public destinations' })
      discoveryRepaired = true
      discoveryUnrelatedLinks = true
      const repairStart = requests.length
      const repair = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'discovery-cohort-verify',
        verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: 'broken-internal-links', parentAuditId: source.id, attemptId: fix.attemptId } })
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: repair.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }))
        .toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repair.auditId })
      expect(requests.slice(repairStart).filter(path => path.startsWith('/discovery-unrelated/'))).toEqual([])
      expect(requests.slice(repairStart).filter(path => path.startsWith('/discovery-probe/')).sort()).toEqual(['/discovery-probe/00', '/discovery-probe/12'])
    } finally { releaseTail(); discoveryTailGate = undefined; discoveryPauseAtCheckpoint = false; discoveryRepaired = false; discoveryUnrelatedLinks = false;
      await getAuditTaskQueue('http').resume(); transport.mockRestore() }
  }), 90_000)

  it('rechecks public destinations across frozen Search pages without expanding scope and preserves uncertainty, recovery and recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/category-links', peer = origin + '/category-links-peer'
    // This seed supplies page responsibility only, without a passing observation.
    const baseline = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', completedAt: new Date(), reportCompleteness: 'PARTIAL',
      executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: pageUrl, environment: 'production', checks: {}, outcomes: [], verificationTarget: null },
      pages: { create: [pageUrl, peer].map((url, position) => ({ url, normalizedUrl: url, position, role: position ? 'linked' : 'primary', status: 'COMPLETED' })) } } })
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function recheck(phase: typeof publicLinksMode) {
        publicLinksMode = phase
        const requestStart = requests.length
        const run = await requestSiteRun({ projectId, userId, scope: 'CATEGORY', categoryArea: 'search', source: 'WEB', outcomeIds: [], idempotencyKey: 'category-links:' + phase })
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } }))
          .toMatchObject({ status: 'COMPLETED', improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 150 })
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })
        expect(readExecutionSpec(audit.executionSpec)?.category).toEqual({ area: 'search', sourceAuditId: baseline.id, pages: [pageUrl, peer] })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id, workKind: { not: null } } })
        expect(tasks.filter(task => task.workKind === 'discovery')).toMatchObject([{ workState: 'COMPLETED' }])
        const count = readArtifact(tasks.find(task => task.workKind === 'discovery')!.workResult, 'discovery').data.openCheckCount
        expect(audit.reviewCoverage).toMatchObject({ openCheckCount: count,
          discovery: { limitReached: categoryLinkNoise, sourceIncomplete: false, unfinished: false } })
        expect(await prisma.auditRunCost.findUniqueOrThrow({ where: { auditId: audit.id } })).toMatchObject({ openCheckRequests: count })
        expect(tasks.every(task => !task.pageUrl || [pageUrl, peer].includes(task.pageUrl))).toBe(true)
        expect((await prisma.auditPage.findMany({ where: { auditId: audit.id }, orderBy: { position: 'asc' } })).map(page => page.url)).toEqual([pageUrl, peer])
        expect(requests.slice(requestStart).filter(url => url === '/category-destination?variant=original')).toHaveLength(phase === 'removed' ? 0 : 1)
        expect(requests.slice(requestStart).filter(url => url === '/category-destination?variant=peer')).toHaveLength(phase === 'removed' ? 0 : 1)
        expect(requests.slice(requestStart).filter(url => url === '/category-new-page')).toHaveLength(categoryLinkNoise ? 0 : 1)
        const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: audit.id, targetKey: 'module:seo', scopeKey: { contains: ':public-links:' } } })
        expect([...new Set(receipts.map(receipt => receipt.pageUrl))].sort()).toEqual([pageUrl, peer].sort())
        const observations = receipts.map(receipt => checkReceiptSchema.parse(receipt.detail))
        if (categoryLinkNoise) {
          const ceiling = openCheckCeilingForDepth(asReviewDepth(audit.reviewDepth))
          const cohort = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: audit.id, targetKey: OBSERVATION_COHORT_TARGET,
            taskId: tasks.find(task => task.workKind === 'discovery')!.id } })
          const planned = (cohort.detail as { members: unknown[] }).members.map(member => discoveryMemberSchema.parse(member))
            .filter(member => member.kind === 'destination').filter(member => new URL(member.url).pathname.startsWith('/aaa-category-noise/'))
          expect(planned).toHaveLength(ceiling - (phase === 'removed' ? 0 : 2))
          expect(count).toBe(ceiling)
          const fetched = requests.slice(requestStart).filter(url => url.startsWith('/aaa-category-noise/')).map(path => new URL(path, origin).href)
          expect(fetched.length).toBeGreaterThan(0)
          expect(new Set(fetched).size).toBe(fetched.length)
          expect(planned.map(member => member.url)).toEqual(expect.arrayContaining(fetched))
          const seen = new Set(fetched)
          const assertions = observations.flatMap(receipt => receipt.assertions)
          for (const member of planned.filter(item => !seen.has(item.url))) for (const url of member.sources) {
            expect(assertions).toContainEqual(expect.objectContaining({ context: publicLinkContext(url, member.url), passed: false, complete: false }))
          }
          expect(audit.reportCompleteness).toBe('PARTIAL')
        }
        expect(observations.some(receipt => !receipt.complete)).toBe(phase === 'blocked' || categoryLinkNoise)
        for (const receipt of observations) expect(receipt.execution).toMatchObject({ auditId: audit.id, source: 'http' })
        expect(tasks.find(task => task.workKind === 'discovery')?.workGeneration).toBe(categoryLinkNoise
          ? Math.ceil((openCheckCeilingForDepth(asReviewDepth(audit.reviewDepth)) + 1) / DISCOVERY_BATCH_SIZE) : 3)
        return audit.id
      }
      const source = await recheck('failed')
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source, checkId: 'broken-internal-links' } })
      expect(flag).toMatchObject({ status: 'OPEN', affectedPaths: [pageUrl, peer] })
      expect(flag.evidenceTargets).toHaveLength(3)
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      categoryLinkNoise = true
      await recheck('blocked')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      await recheck('removed')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      const repaired = await recheck('healthy')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired })
      // A new admission, after the independently observed repair, is recurrence.
      publicLinksMode = 'failed'
      const again = await requestSiteRun({ projectId, userId, scope: 'CATEGORY', categoryArea: 'search', source: 'WEB', outcomeIds: [], idempotencyKey: 'category-links:recurrence' })
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: again.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 150 })
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: again.auditId!, checkId: 'broken-internal-links' } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: occurrence.improvementId, kind: 'REGRESSED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired })
      expect((await loadSiteHome(projectId))?.audit.id).toBe(baseline.id)
    } finally { publicLinksMode = 'failed'; categoryLinkNoise = false; transport.mockRestore() }
  }), 150_000)

  it('records public link evidence during discovery and independently verifies its exact repair through the worker', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/public-links'
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', url: pageUrl, idempotencyKey: 'public-links-source' })
      await completeDocumentScope(source.auditId!)
      const captures = await prisma.auditExecutionTask.findMany({ where: { auditId: source.auditId!, workKind: 'browser', workInput: { path: ['device'], equals: 'desktop' }, pageUrl: { in: [pageUrl, origin + '/public-links-peer'] } } })
      expect(captures).toHaveLength(2)
      for (const capture of captures) expect(capture.workResult).toMatchObject({ data: { metadata: null, snapshot: {
        desktopHtmlTruncated: true, renderedSearchSnapshot: { documentBaseUrl: origin + '/resolved/', sections: { links: { complete: true } } },
      } } })
      expect(requests).toContain('/resolved/public-links-gone')
      expect(requests).not.toContain('/inactive-fallback')
      expect(requests).not.toContain('/inert-template')
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'broken-internal-links' } })
      expect(flag.affectedPaths).toEqual([pageUrl, origin + '/public-links-peer'])
      expect(flag.evidenceTargets).toHaveLength(2)
      expect(flag.evidenceTargets).toMatchObject([{ context: expect.stringMatching(/^destination:/) }, { context: expect.stringMatching(/^destination:/) }])
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: source.auditId!, targetKey: 'module:seo', scopeKey: { contains: 'public-links:first' } } }))
        .toMatchObject({ status: 'COMPLETED', detail: { execution: { source: 'http' } } })
      async function verify(phase: string) {
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'public-links-fix:' + phase,
          changeSummary: 'Restore the original public destination' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'public-links-verify:' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: 'broken-internal-links', parentAuditId: source.auditId!, attemptId: fix.attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        expect((await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, workKind: { not: null } } })).map(task => task.workKind).sort())
          .toEqual(['browser', 'browser', 'check', 'check', 'finalize'])
        return { run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      expect((await verify('unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      publicLinksMode = 'soft-missing'
      expect((await verify('active-soft-404')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      publicLinksMode = 'body-limited'
      expect((await verify('truncated-destination')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      publicLinksMode = 'blocked'
      expect((await verify('blocked')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      publicLinksMode = 'auth-redirect'
      expect((await verify('authentication-redirect')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(requests).toContain('/login?public-links')
      publicLinksMode = 'auth-peer'
      expect((await verify('healthy-with-restricted-peer')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      const restrictedWatch = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: pageUrl,
        idempotencyKey: 'public-links-restricted-watch' })
      await completeDocumentScope(restrictedWatch.auditId!)
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      const restrictedReceipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: restrictedWatch.auditId!,
        targetKey: 'module:seo', pageUrl: origin + '/public-links-peer', scopeKey: { contains: 'public-links:second' } } })
      expect(checkReceiptSchema.parse(restrictedReceipt.detail)).toMatchObject({ complete: false,
        assertions: [expect.objectContaining({ passed: false, complete: false, observed: expect.stringContaining('auth_required') })] })
      publicLinksMode = 'removed'
      expect((await verify('removed')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      publicLinksMode = 'healthy'
      const repaired = await verify('repaired')
      expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.auditId })
      const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.run.auditId!, targetKey: 'check:broken-internal-links' } })
      expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'http' })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      publicLinksMode = 'failed'
      const recurrence = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: pageUrl, idempotencyKey: 'public-links-recurrence' })
      await completeDocumentScope(recurrence.auditId!)
      const again = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'broken-internal-links' } })
      expect(again.status).toBe('REGRESSED')
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } })).toMatchObject({ improvementId: original.improvementId, kind: 'REGRESSED' })
      expect(await prisma.improvement.findUniqueOrThrow({ where: { id: original.improvementId } })).toMatchObject({ status: 'PROPOSED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.auditId })
      publicLinksMode = 'healthy'
      extraPublicLink = true
      const automatic = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: pageUrl, idempotencyKey: 'public-links-automatic-recovery' })
      await completeDocumentScope(automatic.auditId!)
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: again.id } })).toMatchObject({ status: 'FIXED', resolvedInId: automatic.auditId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.auditId })
      const extra = await prisma.flag.findFirstOrThrow({ where: { auditId: automatic.auditId!, checkId: 'broken-internal-links' } })
      expect(extra).toMatchObject({ pageUrl, status: 'OPEN' })
      const recovered = await prisma.audit.findUniqueOrThrow({ where: { id: automatic.auditId! } })
      const recovery = await getFlagDiffSummary(recovered.parentId, recovered.id)
      expect(recovery.fixed).toEqual(expect.arrayContaining([expect.objectContaining({ id: again.id })]))
      expect(recovery.newIssues).toEqual(expect.arrayContaining([expect.objectContaining({ id: extra.id })]))
      const report = await loadCompletedTaskOutcome(recovered.id)
      expect(report.diff?.flags.cleared).toEqual(expect.arrayContaining([expect.objectContaining({ id: again.id })]))
      expect(report.diff?.flags.noLongerObserved.map(item => item.id)).not.toContain(again.id)
      expect(report.diff?.flags.new).toEqual(expect.arrayContaining([expect.objectContaining({ id: extra.id })]))

      publicLinksMode = 'failed'
      const combined = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: pageUrl,
        idempotencyKey: 'public-links-combined-recurrence' })
      await completeDocumentScope(combined.auditId!)
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: combined.auditId!, checkId: 'broken-internal-links' } })
      expect(repeated.evidenceTargets).toHaveLength(3)
      expect(repeated.status).toBe('REGRESSED')
      const completed = await prisma.audit.findUniqueOrThrow({ where: { id: combined.auditId! } })
      expect((await getFlagDiffSummary(completed.parentId, completed.id)).regressed)
        .toEqual(expect.arrayContaining([expect.objectContaining({ id: repeated.id })]))
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: extra.id } })).toMatchObject({ status: 'OPEN' })
    } finally { publicLinksMode = 'failed'; extraPublicLink = false; transport.mockRestore() }
  }), 120_000)

  it('detects exact section targets and verifies all original fragments through uncertainty, repair and recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    sectionOversizedMetadata = true
    const transport = fixtureTransport(), pageUrl = origin + '/sections'
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', url: pageUrl, idempotencyKey: 'sections-source' })
      await completeDocumentScope(source.auditId!, 30_000)
      const capture = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, workKind: 'browser', pageUrl,
        workInput: { path: ['device'], equals: 'desktop' } } })
      expect(readArtifact(capture.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: { desktopHtmlTruncated: true,
        renderedSearchSnapshot: { sectionLinks: { complete: true } } } })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'broken-page-anchors' } })
      expect(flag).toMatchObject({ verificationRule: SECTION_LINK_VERIFICATION_RULE, affectedPaths: [pageUrl, origin + '/sections-peer'] })
      expect(flag.evidenceTargets).toHaveLength(2)
      expect(flag.evidenceTargets).toMatchObject([{ context: expect.stringMatching(/^section:v2:[a-f0-9]{64}:[a-f0-9]{64}$/) },
        { context: expect.stringMatching(/^section:v2:[a-f0-9]{64}:[a-f0-9]{64}$/) }])
      const observed = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'module:seo', scopeKey: 'page:' + pageUrl } })
      expect(observed.detail).toMatchObject({ complete: false, assertions: expect.arrayContaining([
        expect.objectContaining({ key: 'section-target', passed: false, complete: true }),
        expect.objectContaining({ key: 'section-target', passed: true, complete: true }),
      ]), execution: { source: 'rendered-dom' } })
      async function verify(phase: string) {
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'sections-fix:' + phase,
          changeSummary: 'Restore the original section targets' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
          attemptId: fix.attemptId, source: 'WEB', idempotencyKey: 'sections-verify:' + phase })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Section-link verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.verificationAuditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 20_000, interval: 100 })
        expect((await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId, workKind: { not: null } } })).map(task => task.workKind).sort())
          .toEqual(['browser', 'browser', 'check', 'check', 'finalize'])
        return { auditId: run.verificationAuditId, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      expect((await verify('unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      sectionLinksMode = 'inert'
      expect((await verify('inactive-targets')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      sectionLinksMode = 'partial'
      expect((await verify('partly-repaired')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      for (const phase of ['challenge', 'changed', 'removed'] as const) {
        sectionLinksMode = phase
        expect((await verify(phase)).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      sectionLinksMode = 'healthy'
      const repaired = await verify('repaired')
      const rendered = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: repaired.auditId,
        workKind: 'browser', pageUrl: origin + '/sections-peer', workInput: { path: ['device'], equals: 'desktop' } } })
      expect(readArtifact(rendered.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: {
        renderedSearchSnapshot: { sectionLinks: { complete: true, elementIds: expect.arrayContaining(['café']) } },
      } })
      expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
      const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId, targetKey: 'check:broken-page-anchors' } })
      expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'rendered-dom', assertion: { complete: true } })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      sectionLinksMode = 'failed'
      const recurrence = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WATCH', scope: 'SITE', url: pageUrl, idempotencyKey: 'sections-recurrence' })
      await completeDocumentScope(recurrence.auditId!, 30_000)
      const again = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'broken-page-anchors' } })
      expect(again.status).toBe('REGRESSED')
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } })).toMatchObject({ improvementId: original.improvementId, kind: 'REGRESSED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
    } finally { sectionLinksMode = 'failed'; sectionOversizedMetadata = false; transport.mockRestore() }
  }), 90_000)

  it('retains native action, pricing, Tracking and Accessibility evidence through unavailable full metadata, repair and recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/independent-entry'
    const owner = userId + '-independent', site = projectId + '-independent'
    const checkIds = ['flow-cta-404', 'flow-pricing-nav-broken', 'tracking-library-http-error', 'buttons-no-text', 'mobile-input-zoom']
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: site, userId: owner, name: 'Independent native evidence', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function complete(auditId: string, broad = false) {
        await vi.waitFor(async () => {
          if (broad) {
            await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' }, OR: [
              { workKind: { in: ['captures', 'keyboard', 'motion', 'overlays', 'journeys', 'slow-replay', 'pagespeed', 'google', 'judge'] } },
              { workKind: 'flow', workInput: { path: ['module'], equals: 'form-validation' } },
              { workKind: 'flow', workInput: { path: ['module'], equals: 'mobile-navigation' } },
            ] }, data: { workRecoveryUntil: new Date(0) } })
            await dispatchReadyTasks(await reconcileTasks(auditId))
          }
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 40_000, interval: 200 })
      }
      async function broad(key: string) {
        const run = await requestSiteRun({ projectId: site, userId: owner, source: 'WATCH', scope: 'SITE', outcomeIds: [], idempotencyKey: 'independent:' + key })
        await complete(run.auditId!, true); return run.auditId!
      }
      independentActions = 'failed'
      const source = await broad('source')
      const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source, targetKey: 'task:p0:browser', pageUrl } })
      expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: { desktopHtml: null, desktopHtmlTruncated: true,
        renderedCopy: { complete: true, pageText: expect.stringContaining('Useful service for your team'), h1s: ['Useful service for your team'] } } })
      const native = readArtifact(browser.workResult, 'browser').data as { snapshot: { accessibilityEvidence: { rules: unknown[] } } }
      expect(native.snapshot.accessibilityEvidence.rules).toContainEqual({ id: 'button-name', state: 'failed', nodes: 1 })
      const flags = await prisma.flag.findMany({ where: { auditId: source, checkId: { in: checkIds } } })
      expect(flags.map(flag => flag.checkId).sort()).toEqual([...checkIds].sort())
      const measurement = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source, targetKey: 'module:measurement', scopeKey: 'page:' + pageUrl } })
      expect(checkReceiptSchema.parse(measurement.detail)).toMatchObject({ complete: false, assertions: expect.arrayContaining([
        expect.objectContaining({ key: 'analytics-markup', complete: true, passed: true }), expect.objectContaining({ key: 'tracking-library', complete: true, passed: false }),
      ]) })
      const accessibility = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source, targetKey: 'module:accessibility', scopeKey: 'page:' + pageUrl } })
      expect(checkReceiptSchema.parse(accessibility.detail)).toMatchObject({ complete: false, applicable: true, assertions: expect.arrayContaining([
        expect.objectContaining({ key: 'axe:buttons-no-text', complete: true, passed: false }),
        expect.objectContaining({ key: 'dom:buttons-no-text', complete: false, passed: false }),
      ]) })
      async function verify(flag: typeof flags[number], phase: string) {
        const fix = await recordSiteFlagFix({ siteId: site, flagId: flag.id, userId: owner, idempotencyKey: 'independent-fix:' + flag.checkId + ':' + phase,
          changeSummary: 'Restore the original observed website behavior' })
        const run = await requestSiteRun({ projectId: site, userId: owner, source: 'WEB', outcomeIds: [], idempotencyKey: 'independent-verify:' + flag.checkId + ':' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!, parentAuditId: source, attemptId: fix.attemptId } })
        await complete(run.auditId!)
        return { auditId: run.auditId!, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      const nativeFlag = flags.find(flag => flag.checkId === 'buttons-no-text')!
      expect((await verify(nativeFlag, 'unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      const primary = flags.find(flag => flag.checkId === 'flow-cta-404')!
      independentActions = 'missing'
      const removed = await verify(primary, 'removed')
      expect(removed.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.count({ where: { auditId: removed.auditId, checkId: 'flow-no-cta-found' } })).toBe(0)
      const absentReceipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: removed.auditId, targetKey: 'module:flow' } })
      expect(checkReceiptSchema.parse(absentReceipt.detail)).toMatchObject({ complete: false, applicable: true,
        assertions: expect.arrayContaining([expect.objectContaining({ key: 'primary-action-presence', complete: false })]) })
      independentActions = 'healthy'
      independentInventoryBound = true
      for (const flag of flags) {
        const repaired = await verify(flag, 'repaired')
        const observedSample = flag.checkId === 'mobile-input-zoom'
        expect(repaired.attempt, flag.checkId!).toMatchObject(observedSample
          ? { outcome: 'INCONCLUSIVE', comparable: false }
          : { outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject(observedSample
          ? { status: 'OPEN', resolvedInId: null }
          : { status: 'FIXED', resolvedInId: repaired.auditId })
        if (flag.checkId === 'buttons-no-text') {
          const observed = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId, targetKey: 'module:accessibility' } })
          expect(checkReceiptSchema.parse(observed.detail)).toMatchObject({ complete: false, passed: false, assertions: expect.arrayContaining([
            expect.objectContaining({ key: 'axe:buttons-no-text', complete: true, passed: true }),
            expect.objectContaining({ key: 'dom:buttons-no-text', complete: false, passed: false }),
          ]) })
          const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId, targetKey: 'check:buttons-no-text' } })
          expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'browser-accessibility' })
        }
        if (flag.checkId === 'flow-pricing-nav-broken') expect((await prisma.auditExecutionTask.findMany({ where: { auditId: repaired.auditId, workKind: { not: null } } })).map(task => task.workKind).sort()).toEqual(['finalize', 'flow'])
        else if (observedSample) {
          const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: repaired.auditId, targetKey: 'task:p0:browser-mobile', pageUrl } })
          expect(browser).toMatchObject({ workState: 'COMPLETED', workAttempts: 1, workInput: { device: 'mobile' } })
          expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: { desktopHtml: null,
            captureMetrics: { loadingObservation: { device: 'mobile', scope: { pageUrl, finalUrl: pageUrl }, restricted: false } } } })
        } else {
          const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: repaired.auditId, targetKey: 'task:p0:browser', pageUrl } })
          expect(browser).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
          expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: { desktopHtmlTruncated: false,
            renderedCopy: { complete: true, h1s: ['Useful service for your team'] } } })
        }
      }
      independentActions = 'failed'
      const recurrence = await broad('recurrence')
      const response = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: recurrence, workKind: 'http', pageUrl } })
      expect(response).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
      expect(readArtifact(response.workResult, 'http').data).toMatchObject({ metadata: null, document: { complete: true, status: 200 } })
      for (const flag of flags) {
        const again = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence, checkId: flag.checkId } })
        const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
        const observedSample = flag.checkId === 'mobile-input-zoom'
        expect(again).toMatchObject(observedSample
          ? { status: 'OPEN', fingerprint: flag.fingerprint }
          : { status: 'REGRESSED', fingerprint: flag.fingerprint })
        expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } })).toMatchObject(observedSample
          ? { improvementId: original.improvementId, kind: 'OBSERVED' }
          : { improvementId: original.improvementId })
      }
    } finally { independentActions = 'failed'; independentInventoryBound = false; await prisma.user.delete({ where: { id: owner } }); transport.mockRestore() }
  }, 180_000)

  it('independently verifies original pricing navigation and preserves recurrence through monitoring', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/pricing-navigation'
    const owner = userId + '-pricing', site = projectId + '-pricing'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: site, userId: owner, name: 'Pricing navigation repair', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function broad(key: string) {
        const run = await requestSiteRun({ projectId: site, userId: owner, source: 'WATCH', scope: 'SITE', outcomeIds: [], idempotencyKey: 'pricing:' + key })
        await vi.waitFor(async () => {
          await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!, workState: { not: 'COMPLETED' }, OR: [
            { workKind: { in: ['captures', 'keyboard', 'motion', 'overlays', 'journeys', 'slow-replay', 'pagespeed', 'google', 'judge'] } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'form-validation' } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'mobile-navigation' } },
          ] }, data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(run.auditId!))
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 40_000, interval: 200 })
        return run
      }
      pricingMode = 'broken'
      const source = await broad('source')
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'flow-pricing-nav-broken' } })
      expect(flag).toMatchObject({ verificationRule: expect.stringContaining('Public pricing navigation v1'), evidenceTargets: [{ context: expect.stringMatching(/^flow:pricing:v1:/) }] })
      const flowReceipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: source.auditId!, targetKey: 'module:flow' } })
      expect(flowReceipts.map(row => checkReceiptSchema.parse(row.detail).assertions).flat()).toEqual(expect.arrayContaining([
        expect.objectContaining({ key: 'pricing-navigation', passed: false, complete: true }),
        expect.objectContaining({ key: 'primary-action-click', passed: true, complete: true }),
      ]))
      expect((await prisma.audit.findUniqueOrThrow({ where: { id: source.auditId! } })).flowData).toMatchObject({ ctaText: 'Get started' })
      async function verify(key: string) {
        const fix = await recordSiteFlagFix({ siteId: site, flagId: flag.id, userId: owner, idempotencyKey: 'pricing-fix:' + key, changeSummary: 'Restore the original pricing navigation' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: site, flagId: flag.id, userId: owner, attemptId: fix.attemptId, source: 'MCP', idempotencyKey: 'pricing-verify:' + key })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Pricing verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 })
        expect((await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, workKind: { not: null } } })).map(task => task.workKind).sort()).toEqual(['finalize', 'flow'])
        return { run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      expect((await verify('unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      for (const mode of ['missing', 'changed', 'challenge', 'redirect', 'wrong-plan'] as const) {
        pricingMode = mode
        const verification = await verify(mode)
        expect(verification.attempt, mode).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        if (mode === 'wrong-plan') {
          const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: verification.run.verificationAuditId, targetKey: 'module:flow' } })
          expect(receipts.flatMap(row => checkReceiptSchema.parse(row.detail).assertions)).toContainEqual(expect.objectContaining({
            key: 'pricing-navigation', complete: false, observed: 'The reached page could not establish the declared pricing destination.',
          }))
        }
      }
      for (const mode of ['competing', 'missing-section'] as const) {
        pricingMode = mode
        expect((await verify(mode)).attempt, mode).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      }
      pricingMode = 'healthy'
      const repaired = await verify('repaired')
      expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await getOwnedRun(owner, repaired.run.runId)).toMatchObject({ result: 'CLEAR' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.verificationAuditId })
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      pricingMode = 'broken'
      pricingPrimaryLabel = 'Start free trial'
      const recurrence = await broad('recurrence')
      expect((await prisma.audit.findUniqueOrThrow({ where: { id: recurrence.auditId! } })).flowData)
        .toMatchObject({ ctaText: pricingPrimaryLabel, ctaHref: '#start-step' })
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'flow-pricing-nav-broken' }, include: { improvementOccurrence: true } })
      expect(repeated).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId } })
      pricingMode = 'healthy'
      const independent = await broad('recovery')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: repeated.id } })).toMatchObject({ status: 'FIXED', resolvedInId: independent.auditId })
      expect(await prisma.improvementAttempt.count({ where: { sourceAuditId: recurrence.auditId!, improvementId: occurrence.improvementId } })).toBe(0)
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.verificationAuditId })
    } finally { pricingMode = 'broken'; pricingPrimaryLabel = 'Get started'; await prisma.user.delete({ where: { id: owner } }); transport.mockRestore() }
  }, 150_000)

  it('commits native post-click timing facts and distinguishes unavailable provider work from destination loading', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/post-click-entry'
    const owner = userId + '-post-click', site = projectId + '-post-click'
    const ownedAudits = new Set<string>()
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: site, userId: owner, name: 'Post-click timing fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      for (const mode of ['delayed', 'fast', 'pending'] as const) {
        const delay = mode === 'delayed' ? 3300 : 0
        postClickEarly = mode === 'pending'
        postClickDelayMs = delay
        const admitted = await requestSiteRun({ projectId: site, userId: owner, scope: 'SITE', source: 'WATCH', outcomeIds: [], idempotencyKey: 'post-click:' + mode })
        ownedAudits.add(admitted.auditId!)
        let primaryCompletedBeforeLinks = false
        await vi.waitFor(async () => {
          const primaryFinished = mode === 'pending' && Boolean(await prisma.auditExecutionTask.findFirst({ where: {
            auditId: admitted.auditId!, targetKey: 'task:p0:flow', workState: 'COMPLETED' } }))
          if (primaryFinished && !primaryCompletedBeforeLinks) {
            expect(await prisma.auditExecutionTask.count({ where: { auditId: admitted.auditId!, workKind: 'browser',
              workInput: { path: ['primary'], equals: false }, workState: { in: ['WAITING', 'READY', 'RUNNING'] } } })).toBeGreaterThan(0)
            primaryCompletedBeforeLinks = true
          }
          // Bound deliberately unavailable secondary recovery only after the
          // real primary action publishes independently of those linked pages.
          await prisma.auditExecutionTask.updateMany({ where: { auditId: admitted.auditId!, workState: { not: 'COMPLETED' }, OR: [
            { workKind: { in: ['captures', 'keyboard', 'motion', 'overlays', 'journeys', 'slow-replay', 'pagespeed', 'google', 'judge'] } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'form-validation' } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'mobile-navigation' } },
            ...(primaryFinished ? [{ workKind: 'browser', workInput: { path: ['primary'], equals: false } }] : []),
          ] }, data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(admitted.auditId!))
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 30_000, interval: 200 }).catch(async error => {
          const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: admitted.auditId!, targetKey: { startsWith: 'task:' }, workState: { not: 'COMPLETED' } },
            select: { targetKey: true, workState: true, workErrorCode: true } })
          throw new Error(JSON.stringify({ mode, tasks }), { cause: error })
        })
        if (mode === 'pending') expect(primaryCompletedBeforeLinks).toBe(true)
        const flow = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: admitted.auditId!, targetKey: 'task:p0:flow' } })
        expect(flow.workState).toBe('COMPLETED')
        const observedFlow = readArtifact(flow.workResult, 'flow').data as {
          result: FlowScanResult; controlProgress?: { context: string | null }
        }
        const result = observedFlow.result
        expect(result.postClickMetrics).toMatchObject({ version: 2, contentComplete: true, loadingComplete: true, pageUrl: origin + '/post-click-destination' })
        expect(result.postClickMetrics!.timeToFirstContentMs! > 3000).toBe(delay > 3000)
        expect((await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })).flowData).toMatchObject({ postClickMetrics: result.postClickMetrics })
        const scopeKey = 'page:' + pageUrl + (observedFlow.controlProgress?.context ? ':control:' + observedFlow.controlProgress.context : '')
        const receipt = await prisma.auditVerificationReceipt.findUniqueOrThrow({ where: { auditId_targetKey_scopeKey: {
          auditId: admitted.auditId!, targetKey: 'module:flow', scopeKey,
        } } })
        expect(receipt.taskId).toBe(flow.id)
        expect(checkReceiptSchema.parse(receipt.detail).complete).toBe(mode !== 'pending')
        expect(checkReceiptSchema.parse(receipt.detail).assertions).toEqual(expect.arrayContaining([
          expect.objectContaining({ key: 'destination-content-timing', complete: true, passed: delay === 0, context: expect.stringMatching(/^flow:loading:v2:/) }),
          expect.objectContaining({ key: 'destination-loading-ui', complete: true, passed: delay === 0, context: expect.stringMatching(/^flow:loading:v2:/) }),
        ]))
        expect(await prisma.flag.count({ where: { auditId: admitted.auditId!, checkId: 'flow-cta-blank-destination' } })).toBe(delay > 3000 ? 1 : 0)
        if (mode === 'pending') expect(await prisma.flag.count({ where: { auditId: admitted.auditId!, checkId: 'flow-destination-no-cta' } })).toBe(0)
      }
    } finally {
      postClickDelayMs = 0; postClickEarly = false
      await Promise.allSettled([...postClickPendingRoutes].map(route => route.abort('aborted')))
      postClickPendingRoutes.clear()
      await prisma.user.delete({ where: { id: owner } })
      await vi.waitFor(async () => {
        const active = await getAuditTaskQueue('browser').getJobs(['active'])
        expect(active.filter(job => ownedAudits.has(job.data.auditId))).toHaveLength(0)
      }, { timeout: 10_000, interval: 100 })
      transport.mockRestore()
    }
  }, 90_000)

  it('verifies destination loading on the original action through uncertainty, repair and monitored recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/post-click-entry'
    const owner = userId + '-post-click-repair', site = projectId + '-post-click-repair'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: site, userId: owner, name: 'Destination loading repair', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function broad(key: string) {
        const run = await requestSiteRun({ projectId: site, userId: owner, source: 'WATCH', scope: 'SITE', outcomeIds: [], idempotencyKey: key })
        await vi.waitFor(async () => {
          await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!, workState: { not: 'COMPLETED' }, OR: [
            { workKind: { in: ['captures', 'keyboard', 'motion', 'overlays', 'journeys', 'slow-replay', 'pagespeed', 'google', 'judge'] } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'form-validation' } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'mobile-navigation' } },
          ] }, data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(run.auditId!))
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 40_000, interval: 200 })
        return run
      }
      postClickDelayMs = 3300; postClickReplayMode = 'normal'
      const source = await broad('post-click-source')
      const flags = await prisma.flag.findMany({ where: { auditId: source.auditId!, checkId: { in: ['flow-cta-blank-destination', 'flow-cta-stuck-loading', 'flow-destination-slow-load'] } } })
      expect(flags.map(flag => flag.checkId).sort()).toEqual(['flow-cta-blank-destination', 'flow-cta-stuck-loading', 'flow-destination-slow-load'].sort())
      for (const flag of flags) expect(flag).toMatchObject({ verificationRule: POST_CLICK_VERIFICATION_RULE,
        evidenceTargets: [{ context: expect.stringMatching(/^flow:loading:v2:/) }] })
      const delayed = flags.find(flag => flag.checkId === 'flow-cta-blank-destination')!, stuck = flags.find(flag => flag.checkId === 'flow-cta-stuck-loading')!
      async function verify(flag: typeof delayed, key: string) {
        const fix = await recordSiteFlagFix({ siteId: site, flagId: flag.id, userId: owner, idempotencyKey: 'post-fix:' + key, changeSummary: 'Restore promptly usable content on the original destination' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: site, flagId: flag.id, userId: owner, attemptId: fix.attemptId, source: 'MCP', idempotencyKey: 'post-verify:' + key })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Destination loading verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 }).catch(async error => {
          const [audit, tasks] = await Promise.all([
            prisma.audit.findUnique({ where: { id: run.verificationAuditId! }, select: { status: true, failureCode: true, improvementProjectedAt: true } }),
            prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, targetKey: { startsWith: 'task:' } },
              select: { targetKey: true, workKind: true, workState: true, workErrorCode: true, workAttempts: true } }),
          ])
          throw new Error(JSON.stringify({ key, audit, tasks }), { cause: error })
        })
        expect((await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, workKind: { not: null } } })).map(task => task.workKind).sort()).toEqual(['browser', 'finalize', 'flow'])
        return { run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      expect((await verify(delayed, 'unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      for (const mode of ['missing', 'changed', 'redirect', 'challenge', 'reload'] as const) {
        postClickReplayMode = mode
        const checked = await verify(delayed, mode)
        expect(checked.attempt, mode).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        if (mode === 'reload') {
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: delayed.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
          expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: checked.run.verificationAuditId!, targetKey: 'check:' + delayed.checkId } })).toBeNull()
        }
      }
      postClickReplayMode = 'competing'
      expect((await verify(delayed, 'competing')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      postClickReplayMode = 'blank'
      expect((await verify(stuck, 'blank')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      postClickReplayMode = 'normal'; postClickDelayMs = 0
      for (const flag of flags) {
        const fixed = await verify(flag, 'repaired:' + flag.checkId)
        expect(fixed.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        expect(await getOwnedRun(owner, fixed.run.runId)).toMatchObject({ result: 'CLEAR' })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: fixed.run.verificationAuditId })
      }
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: delayed.id } })
      postClickDelayMs = 3300
      const recurrence = await broad('post-click-recurrence')
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: delayed.checkId }, include: { improvementOccurrence: true } })
      expect(repeated).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: delayed.id } })).toMatchObject({ status: 'FIXED' })
      postClickDelayMs = 0
      const independent = await broad('post-click-independent-recovery')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: repeated.id } })).toMatchObject({ status: 'FIXED', resolvedInId: independent.auditId })
      expect(await prisma.improvementAttempt.count({ where: { sourceAuditId: recurrence.auditId!, improvementId: occurrence.improvementId } })).toBe(0)
    } finally { postClickDelayMs = 0; postClickReplayMode = 'normal'; await prisma.user.delete({ where: { id: owner } }); transport.mockRestore() }
  }, 200_000)

  it.each([
    { issue: 'actions-and-privacy', checks: ['flow-destination-cta-overload', 'flow-destination-no-privacy'] },
    { issue: 'headline', checks: ['flow-destination-no-headline'] },
    { issue: 'next-action', checks: ['flow-destination-no-cta'] },
    { issue: 'promise', checks: ['flow-cta-message-mismatch'] },
  ] as const)('keeps destination content Flags open on a blank response, verifies the real repair and detects recurrence ($issue)', async ({ issue, checks }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/destination-content-entry'
    const owner = userId + '-destination-content-' + issue, site = projectId + '-destination-content-' + issue
    try {
      destinationContentIssue = issue
      await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
      await prisma.project.create({ data: { id: site, userId: owner, name: 'Destination content fixture', url: pageUrl, canonicalHost: 'example.com' } })
      await getAuditTaskQueue('browser').resume()
      await resumeExternalQueues()
      async function watch(phase: string) {
        const run = await requestSiteRun({ projectId: site, userId: owner, scope: 'SITE', source: 'WATCH', outcomeIds: [], idempotencyKey: 'destination-content:' + phase })
        await vi.waitFor(async () => {
          await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!, workState: { not: 'COMPLETED' }, OR: [
            { workKind: { in: ['captures', 'keyboard', 'motion', 'overlays', 'journeys', 'slow-replay', 'pagespeed', 'google', 'judge'] } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'form-validation' } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'mobile-navigation' } },
          ] }, data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(run.auditId!))
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 35_000, interval: 250 })
        return run.auditId!
      }
      const source = await watch('source')
      const flags = await prisma.flag.findMany({ where: { auditId: source, checkId: { in: [...checks] } }, orderBy: { checkId: 'asc' } })
      expect(flags.map(flag => flag.checkId)).toEqual(checks)
      for (const flag of flags) expect(flag).toMatchObject({ status: 'OPEN', evidenceTargets: [{ context: expect.stringMatching(/^flow:destination:v1:/) }] })
      async function verify(flag: typeof flags[number], phase: string) {
        const key = phase + ':' + flag.checkId
        const fix = await recordSiteFlagFix({ siteId: site, flagId: flag.id, userId: owner, idempotencyKey: 'destination-content-fix:' + key,
          changeSummary: 'Restore the original destination content and next action' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: site, flagId: flag.id, userId: owner,
          attemptId: fix.attemptId, source: 'WEB', idempotencyKey: 'destination-content-verify:' + key })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Destination content verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 22_000, interval: 150 })
        return { auditId: run.verificationAuditId!, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      if (issue !== 'actions-and-privacy') {
        for (const flag of flags) {
          const unchanged = await verify(flag, 'unchanged')
          expect(unchanged.attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        }
      }
      destinationContentMode = 'blank'
      for (const flag of flags) {
        const blank = await verify(flag, 'blank')
        expect(blank.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: blank.auditId, targetKey: 'module:flow' } })
        expect(checkReceiptSchema.parse(receipt.detail).assertions).toEqual(expect.arrayContaining([
          expect.objectContaining({ key: 'destination-form-privacy', complete: false, passed: false }),
          expect.objectContaining({ key: 'destination-action-count', complete: false, passed: false }),
          expect.objectContaining({ key: 'destination-content-timing', complete: true, passed: false }),
        ]))
      }
      destinationContentMode = 'repaired'
      for (const flag of flags) {
        const fixed = await verify(flag, 'repaired')
        expect(fixed.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: fixed.auditId })
      }
      destinationContentMode = 'failed'
      const recurrence = await watch('recurrence')
      for (const flag of flags) {
        const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence, checkId: flag.checkId } })
        expect(repeated).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
        const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
        expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: repeated.id } })).toMatchObject({ improvementId: original.improvementId })
      }
    } finally {
      destinationContentMode = 'failed'
      destinationContentIssue = 'actions-and-privacy'
      await prisma.user.delete({ where: { id: owner } })
      transport.mockRestore()
    }
  }, 120_000)

  it.each(['primary-action', 'checkout-entry'])('verifies the original public action through gaps, repair and recurrence in the worker (%s)', async entry => {
    releaseResources()
    const checkout = entry === 'checkout-entry'
    const failureStatus = checkout ? 503 : 404
    const transport = fixtureTransport(), pageUrl = origin + '/' + entry
    const owner = userId + '-' + entry, site = projectId + '-' + entry
    try {
      await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
      await prisma.project.create({ data: { id: site, userId: owner, name: 'Primary action fixture', url: pageUrl, canonicalHost: 'example.com' } })
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function completeBroad(auditId: string) {
        await vi.waitFor(async () => {
          await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' }, OR: [
            { workKind: { in: ['keyboard', 'captures', 'pagespeed', 'google', 'slow-replay', 'journeys'] } },
            { workKind: 'flow', workInput: { path: ['module'], equals: 'form-validation' } },
          ] }, data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(auditId))
          expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 30_000, interval: 250 })
      }
      const source = await requestSiteRun({ projectId: site, userId: owner, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'primary-source' })
      await completeBroad(source.auditId!)
      async function actionResult(auditId: string) {
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId, targetKey: 'task:p0:flow', workState: 'COMPLETED' } })
        return (readArtifact(task.workResult, 'flow').data as { result: FlowScanResult }).result
      }
      expect(await actionResult(source.auditId!)).toMatchObject({ status: 'error_response',
        ctaText: checkout ? 'Checkout' : 'Get started' })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'flow-cta-404' } })
      expect(flag.verificationRule).toBe(PRIMARY_ACTION_VERIFICATION_RULE)
      const responseContext = (flag.evidenceTargets as Array<{ context: string }>)[0]?.context
      expect(responseContext).toMatch(/^flow:response:v1:[a-f0-9]{64}:[a-f0-9]{64}$/)
      expect(flag.evidence).not.toContain('PRIVATE_ACTION_VALUE')
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: source.auditId!, targetKey: 'module:flow', scopeKey: 'page:' + pageUrl } }))
        .toMatchObject({ detail: { assertions: expect.arrayContaining([{ key: 'primary-action-response', name: 'Primary action destination response',
          expected: expect.any(String), observed: expect.stringContaining(String(failureStatus)), passed: false, complete: true, context: responseContext }]) } })
      async function verify(phase: string, sourceFlagId = flag.id) {
        const fix = await recordSiteFlagFix({ siteId: site, flagId: sourceFlagId, userId: owner, idempotencyKey: 'primary-fix:' + phase,
          changeSummary: 'Repair the original primary action destination' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: site, flagId: sourceFlagId, userId: owner,
          attemptId: fix.attemptId, source: 'WEB', idempotencyKey: 'primary-verify:' + phase })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Primary action verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        expect((await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, workKind: { not: null } } })).map(task => task.workKind).sort())
          .toEqual(['browser', 'finalize', 'flow'])
        return { run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      const unchanged = await verify('unchanged')
      expect(unchanged.attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      const siteRecord = (await loadSiteRecord(site))!
      expect((await loadMonitoringHistory(siteRecord)).timeline.find(item => item.id === unchanged.run.verificationAuditId))
        .toMatchObject({ result: 'FLAG', flags: [{ id: flag.id, title: flag.problem }] })
      for (const mode of ['blocked', 'challenge', 'blank', 'loading', 'changed', 'removed'] as const) {
        primaryActionMode = mode
        const observed = await verify(mode)
        expect(observed.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.count({ where: { auditId: observed.run.verificationAuditId!, checkId: 'flow-cta-404' } })).toBe(0)
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      }
      primaryActionMode = 'competing'
      expect((await verify('competing')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      if (checkout) {
        primaryActionMode = 'rerouted'
        const rerouted = await verify('rerouted')
        expect(await actionResult(rerouted.run.verificationAuditId!)).toMatchObject({ status: 'success', finalUrl: origin + '/checkout/another-action' })
        expect(rerouted.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      }
      primaryActionMode = 'healthy'
      const repaired = await verify('repaired')
      expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await actionResult(repaired.run.verificationAuditId!)).toMatchObject({ status: 'success',
        ctaText: checkout ? 'Checkout' : 'Get started' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.verificationAuditId })
      expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: {
        auditId: repaired.run.verificationAuditId!, targetKey: 'check:flow-cta-404' } })).detail)).toMatchObject({ verdict: 'passed', source: 'rendered-dom' })
      const detail = await loadSiteFlagDetail((await loadSiteRecord(site))!, flag.id)
      expect(detail).toMatchObject({ verificationState: 'verified', verifying: false })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      primaryActionMode = 'failed'
      const recurrence = await requestSiteRun({ projectId: site, userId: owner, outcomeIds: [], source: 'WATCH', scope: 'SITE', idempotencyKey: 'primary-recurrence' })
      await completeBroad(recurrence.auditId!)
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'flow-cta-404' } })
      expect(repeated.status).toBe('REGRESSED')
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: repeated.id } })).toMatchObject({ improvementId: original.improvementId, kind: 'REGRESSED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.verificationAuditId })
      primaryActionMode = 'healthy'
      const secondRepair = await verify('second-repair', repeated.id)
      expect(secondRepair.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true, improvementId: original.improvementId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: repeated.id } })).toMatchObject({ status: 'FIXED', resolvedInId: secondRepair.run.verificationAuditId })
      expect((await loadMonitoringHistory(siteRecord)).timeline.find(item => item.id === secondRepair.run.verificationAuditId))
        .toMatchObject({ result: 'CLEAR', flags: [{ id: repeated.id, title: repeated.problem }] })
    } finally { primaryActionMode = 'failed'; transport.mockRestore() }
  }, 100_000)

  it('collects missing, disabled and dead-end primary controls and independently verifies their actual repairs', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/primary-control'
    const providerWasPaused = await Promise.all(externalQueues.map(resource => getAuditTaskQueue(resource).isPaused()))
    const previousPageSpeedMode = pageSpeedMode
    const owner = userId + '-controls', site = projectId + '-controls'
    try {
      await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
      await prisma.project.create({ data: { id: site, userId: owner, name: 'Primary control fixture', url: pageUrl, canonicalHost: 'example.com' } })
      await getAuditTaskQueue('browser').resume()
      for (const [mode, checkId, kind] of [
        ['missing', 'flow-no-cta-found', 'button'], ['disabled', 'flow-cta-unclickable', 'button'], ['disabled', 'flow-cta-unclickable', 'role'], ['deadend', 'flow-cta-dead-end', 'link'],
        ['deadend', 'flow-cta-dead-end', 'undeclared-link'],
        ['disabled', 'flow-cta-unclickable', 'input-button'], ['disabled', 'flow-cta-unclickable', 'input-submit'],
      ] as const) {
        primaryControlMode = mode; primaryControlKind = kind === 'undeclared-link' ? 'link' : kind
        primaryControlDeclared = kind !== 'undeclared-link'
        const session = await createAuditPage(await getAuditBrowser(), pageUrl, { profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true, deadline: Date.now() + 20_000 })
        let flags
        try {
          const observed = await runFlowScan(session.page, 'primary-control-source', pageUrl, { mode: 'primary', captureSteps: false, deadlineMs: 12_000 })
          flags = runFlowChecks(observed).map(flag => ({ ...flag, pageUrl }))
          expect(flags.map(flag => flag.checkId), JSON.stringify({ mode, kind, observed })).toContain(checkId)
          expect(observed.actionEvidence).toBeDefined()
        } finally { session.disposeNetwork(); await session.page.context().close() }
        const source = await prisma.audit.create({ data: { projectId: site, userId: owner, url: pageUrl, status: 'COMPLETED', isPublic: false,
          startedAt: new Date(), completedAt: new Date(), reportCompleteness: 'PARTIAL', executionSpec: { version: 1, engine: 'progressive-v1',
            targetUrl: pageUrl, environment: 'production', scope: 'SITE', checks: Object.fromEntries(PRIMARY_ACTION_CHECKS.map(id => [id, 1])), outcomes: [], verificationTarget: null } } })
        await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null })
        const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId } })
        expect(flag.verificationRule).toBe(PRIMARY_ACTION_VERIFICATION_RULE)
        primaryControlMode = 'healthy'
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: site, flagId: flag.id, userId: owner,
          source: 'WEB', idempotencyKey: 'primary-control-verify:' + mode + ':' + kind })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Primary control repair was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 20_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: verified.attemptId! } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.verificationAuditId })
        expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: {
          auditId: verified.verificationAuditId!, targetKey: 'check:' + checkId } })).detail)).toMatchObject({ verdict: 'passed', source: 'rendered-dom' })
        if (kind === 'undeclared-link') {
          primaryControlMode = 'deadend'
          await resumeExternalQueues(); pageSpeedMode = 'refused'
          const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
          const recurring = await requestScheduledSiteRun({ projectId: site, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
          await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: recurring.auditId! } }))
            .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 90_000, interval: 100 })
          const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId } })
          expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
          const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
          expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } }))
            .toMatchObject({ improvementId: original.improvementId })
        }
      }
    } finally {
      primaryControlMode = 'missing'; primaryControlKind = 'button'; primaryControlDeclared = true; pageSpeedMode = previousPageSpeedMode
      await Promise.all(externalQueues.map((resource, index) => providerWasPaused[index] ? getAuditTaskQueue(resource).pause() : getAuditTaskQueue(resource).resume()))
      transport.mockRestore()
    }
  }, 180_000)

  it.each(['current', 'historical'])('keeps Checkout open when the purchase walk reaches a different destination (%s capture)', async capture => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    const browserWasPaused = await getAuditTaskQueue('browser').isPaused()
    try {
      await getAuditTaskQueue('browser').resume()
      const outcome = await prisma.siteOutcome.create({ data: { projectId, slug: 'checkout-destination', name: 'Customers reach checkout', kind: 'CHECKOUT',
        confirmedAt: new Date(), bindings: { create: { key: 'checkout-destination-v1', mechanism: 'BROWSER_JOURNEY', required: true,
          config: { startUrl: origin + '/purchase-entry', steps: [{ action: 'wait', waitMs: 1000 }],
            goal: { type: 'url_pattern', pattern: '/checkout' }, safety: 'stop-at-checkout' } } } } })
      const run = async (phase: string, verificationTarget?: { kind: 'OUTCOME'; attemptId: string; outcomeId: string; parentAuditId: string }) => {
        const request = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: verificationTarget ? 'WEB' : 'WATCH',
          idempotencyKey: 'checkout-destination:' + phase, verificationTarget })
        await vi.waitFor(async () => {
          expect(await prisma.runRequest.findUnique({ where: { id: request.runId } })).toMatchObject({ status: 'COMPLETED' })
          expect(await prisma.audit.findUnique({ where: { id: request.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 35_000, interval: 100 })
        return prisma.outcomeAssessment.findUniqueOrThrow({ where: { runRequestId_outcomeId: { runRequestId: request.runId, outcomeId: outcome.id } } })
      }
      checkoutJourneyHealthy = true
      unavailableCheckoutDestination = '/checkout'
      const original = await run('failure')
      expect(original).toMatchObject({ state: 'FLAG', evidence: { reason: 'http_error' } })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: original.auditId, fingerprint: 'outcome:v1:' + outcome.id + ':checkout-destination-v1' } })
      if (capture === 'historical') {
        // Model a retained native walk written before either scope digest.
        await prisma.$executeRaw`UPDATE outcome_assessments
          SET coverage = coverage #- '{bindings,0,checkoutDestinationKey}' #- '{bindings,0,purchaseControlKey}'
          WHERE id = ${original.id}`
        await prisma.$executeRaw`UPDATE outcome_binding_executions
          SET detail = detail - 'checkoutDestinationKey' - 'purchaseControlKey'
          WHERE "auditId" = ${original.auditId} AND "outcomeId" = ${outcome.id}`
      }
      const { attemptId } = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
        idempotencyKey: 'checkout-destination-fix', changeSummary: 'Restore the original checkout destination' })

      checkoutJourneyDestination = '/checkout/other'
      const alternate = await run('alternate')
      expect(await prisma.outcomeBindingExecution.findFirstOrThrow({ where: { auditId: alternate.auditId, outcomeId: outcome.id } }))
        .toMatchObject({ disposition: 'SUCCEEDED', reason: 'checkout_reached' })
      expect(alternate).toMatchObject({ state: 'COULD_NOT_VERIFY', evidence: { reason: 'checkout_destination_changed',
        incident: { transition: 'unknown', inconclusiveFlagIds: [flag.id] } } })
      expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      expect(await prisma.improvementAttempt.findUnique({ where: { id: attemptId } })).not.toMatchObject({ outcome: 'IMPROVED' })
      expect(await loadSiteOutcomeDetail((await loadSiteRecord(projectId))!, outcome.id)).toMatchObject({
        state: 'COULD_NOT_VERIFY',
        summary: 'The browser reached a different checkout. The original issue is still open.',
        recoveryAction: 'Restore the original checkout and run the check again.',
        lastSuccessfulVerificationAt: null,
      })

      const nextFix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
        idempotencyKey: 'checkout-destination-targeted-fix', changeSummary: 'Verify the original checkout after an update' })
      const targeted = await run('targeted-alternate', { kind: 'OUTCOME', attemptId: nextFix.attemptId,
        outcomeId: outcome.id, parentAuditId: original.auditId })
      expect(targeted).toMatchObject({ state: 'COULD_NOT_VERIFY', evidence: { reason: 'checkout_destination_changed' } })
      expect(await prisma.improvementAttempt.findUnique({ where: { id: nextFix.attemptId } }))
        .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false, verificationAuditId: targeted.auditId })
      expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })

      unavailableCheckoutDestination = '/checkout/other'
      const alternateFailure = await run('alternate-failure')
      expect(alternateFailure.state).toBe('FLAG')
      const alternateFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: alternateFailure.auditId, fingerprint: flag.fingerprint } })
      expect((await getFlagDiffSummary(targeted.auditId, alternateFailure.auditId)).newIssues.map(item => item.id)).toEqual([alternateFlag.id])
      unavailableCheckoutDestination = '/checkout'
      const partialRecovery = await run('partial-recovery')
      expect(partialRecovery).toMatchObject({ state: 'COULD_NOT_VERIFY', evidence: { incident: {
        transition: 'unknown', recoveredFlagIds: [alternateFlag.id], inconclusiveFlagIds: [flag.id],
      } } })
      expect(await prisma.flag.findUnique({ where: { id: alternateFlag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: partialRecovery.auditId })
      expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      const comparison = await getFlagDiffSummary(alternateFailure.auditId, partialRecovery.auditId)
      expect(comparison.fixed.map(item => item.id)).toEqual([alternateFlag.id])
      expect(comparison.inconclusive.map(item => item.id)).toEqual([flag.id])

      unavailableCheckoutDestination = '/checkout/other'
      const recurring = await run('alternate-recurrence')
      const recurringFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId, fingerprint: flag.fingerprint } })
      expect(recurringFlag.status).toBe('REGRESSED')
      expect((await getFlagDiffSummary(partialRecovery.auditId, recurring.auditId)).regressed.map(item => item.id)).toEqual([recurringFlag.id])
      expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      unavailableCheckoutDestination = '/checkout'
      const secondPartialRecovery = await run('second-partial-recovery')
      expect(secondPartialRecovery).toMatchObject({ state: 'COULD_NOT_VERIFY', evidence: { incident: {
        recoveredFlagIds: [recurringFlag.id], inconclusiveFlagIds: [flag.id],
      } } })

      checkoutJourneyDestination = '/checkout'
      unavailableCheckoutDestination = null
      const recovered = await run('recovered')
      expect(recovered).toMatchObject({ state: 'CLEAR', evidence: { incident: { transition: 'recovery', recoveredFlagIds: [flag.id] } } })
      expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: recovered.auditId })
    } finally {
      checkoutJourneyHealthy = false
      checkoutJourneyDestination = '/checkout'
      unavailableCheckoutDestination = null
      transport.mockRestore()
      if (browserWasPaused) await getAuditTaskQueue('browser').pause()
    }
  }), 140_000)

  it('preserves Checkout failure, independent repair, recurrence and second recovery without optional media', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    const browserWasPaused = await getAuditTaskQueue('browser').isPaused()
    const media = vi.spyOn(integrityStorage, 'uploadIntegrityArtifact').mockImplementation(async () => {
      expect(getBrowserDiagnostics().activeContexts).toBe(0)
      throw new Error('Fixture private storage unavailable')
    })
    try {
      await getAuditTaskQueue('browser').resume()
      const outcome = await prisma.siteOutcome.create({ data: { projectId, slug: 'checkout-media', name: 'Customers reach checkout', kind: 'CHECKOUT',
        confirmedAt: new Date(), bindings: { create: { key: 'checkout-media-v1', mechanism: 'BROWSER_JOURNEY', required: true,
          config: { startUrl: origin + '/purchase-entry', steps: [{ action: 'wait', waitMs: 1000 }],
            goal: { type: 'url_pattern', pattern: '/checkout' }, safety: 'stop-at-checkout' } } } } })
      const audits: string[] = []
      let attemptId = ''
      let originalFlagId = ''
      const phases = [
        { state: 'FLAG', disposition: 'FAILED', reason: 'add_to_cart_noop' },
        { state: 'COULD_NOT_VERIFY', disposition: 'SUCCEEDED', reason: 'checkout_reached', alternate: true },
        { state: 'FLAG', disposition: 'FAILED', reason: 'add_to_cart_noop', alternate: true, targeted: true },
        { state: 'COULD_NOT_VERIFY', disposition: 'BLOCKED', reason: 'original_purchase_control_unavailable', alternate: true, hidden: true, targeted: true },
        { state: 'CLEAR', disposition: 'SUCCEEDED', reason: 'checkout_reached', alternate: true, repaired: true, targeted: true },
        { state: 'FLAG', disposition: 'FAILED', reason: 'add_to_cart_noop' },
        { state: 'CLEAR', disposition: 'SUCCEEDED', reason: 'checkout_reached', repaired: true },
      ]
      for (const [index, phase] of phases.entries()) {
        checkoutJourneyHealthy = Boolean(phase.alternate || phase.repaired)
        checkoutJourneyAlternateControl = Boolean(phase.alternate)
        checkoutJourneyOriginalHidden = Boolean(phase.hidden)
        checkoutJourneyOriginalAlsoHealthy = Boolean(phase.repaired)
        const fix = phase.targeted ? await recordSiteFlagFix({ siteId: projectId, flagId: originalFlagId, userId,
          idempotencyKey: 'checkout-media-targeted-fix:' + index, changeSummary: 'Verify the original cart control' }) : null
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: fix ? 'WEB' : 'WATCH',
          idempotencyKey: 'checkout-media-cycle:' + index, ...(fix ? { verificationTarget: {
            kind: 'OUTCOME', outcomeId: outcome.id, attemptId: fix.attemptId, parentAuditId: audits[0],
          } } : {}) })
        audits.push(run.auditId!)
        await vi.waitFor(async () => {
          expect(await prisma.runRequest.findUnique({ where: { id: run.runId } })).toMatchObject({ status: 'COMPLETED' })
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 100 }).catch(async error => {
          console.log(await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, workKind: { not: null } },
            select: { targetKey: true, workState: true, workErrorCode: true } }))
          throw error
        })
        const assessment = await prisma.outcomeAssessment.findUniqueOrThrow({ where: { runRequestId_outcomeId: { runRequestId: run.runId, outcomeId: outcome.id } } })
        expect(assessment.state).toBe(phase.state)
        const execution = await prisma.outcomeBindingExecution.findFirstOrThrow({ where: { auditId: run.auditId!, outcomeId: outcome.id } })
        expect(execution).toMatchObject({ disposition: phase.disposition, reason: phase.reason })
        const journey = await prisma.journeyReview.findFirstOrThrow({ where: { auditId: run.auditId!, journeyType: 'checkout' }, include: { steps: true } })
        expect(journey.goalAchieved).toBe(phase.disposition === 'SUCCEEDED')
        if (phase.disposition === 'SUCCEEDED') expect(journey.steps.find(step => step.actionType === 'checkout')?.actionDetail).toMatchObject({ destinationUrl: origin + '/checkout' })
        if (phase.hidden) expect(journey.steps.map(step => step.actionType)).not.toContain('add_to_cart')
        expect(journey.steps.every(step => step.screenshotAfterUrl === null)).toBe(true)
        expect(assessment.evidence).toMatchObject({ journeyReviewId: journey.id, screenshots: [] })
        expect(execution.executionGeneration).toBeGreaterThan(0)
        expect(media.mock.calls.some(([namespace]) => namespace === outcomeArtifactNamespace({
          runId: run.runId, outcomeId: outcome.id, bindingKey: 'checkout-media-v1',
        }, execution.executionGeneration!))).toBe(true)
        if (index === 0) {
          const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: run.auditId!, fingerprint: 'outcome:v1:' + outcome.id + ':checkout-media-v1' } })
          originalFlagId = flag.id
        }
        if (index === 1) {
          expect(assessment.evidence).toMatchObject({ reason: 'checkout_purchase_control_changed' })
          expect(await prisma.flag.findFirst({ where: { auditId: audits[0], fingerprint: 'outcome:v1:' + outcome.id + ':checkout-media-v1' } }))
            .toMatchObject({ status: 'OPEN', resolvedInId: null })
        }
        if (fix) {
          attemptId = fix.attemptId
          expect(await prisma.improvementAttempt.findUnique({ where: { id: attemptId } })).toMatchObject({
            outcome: phase.hidden ? 'INCONCLUSIVE' : phase.repaired ? 'IMPROVED' : 'UNCHANGED', comparable: !phase.hidden,
          })
        }
        if (index === 5) expect(await prisma.flag.findFirst({
          where: { auditId: run.auditId!, fingerprint: 'outcome:v1:' + outcome.id + ':checkout-media-v1' },
        })).toMatchObject({ status: 'REGRESSED' })
      }
      const original = await prisma.flag.findFirstOrThrow({ where: { auditId: audits[0], fingerprint: 'outcome:v1:' + outcome.id + ':checkout-media-v1' }, include: { improvementOccurrence: true } })
      const recurred = await prisma.flag.findFirstOrThrow({ where: { auditId: audits[5], fingerprint: 'outcome:v1:' + outcome.id + ':checkout-media-v1' }, include: { improvementOccurrence: true } })
      expect(original).toMatchObject({ status: 'FIXED', resolvedInId: audits[4] })
      expect(recurred).toMatchObject({ status: 'FIXED', fingerprint: original.fingerprint, resolvedInId: audits[6] })
      expect(recurred.improvementOccurrence?.improvementId).toBe(original.improvementOccurrence?.improvementId)
      expect(await prisma.improvementAttempt.findUnique({ where: { id: attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true, verificationAuditId: audits[4] })
    } finally {
      checkoutJourneyHealthy = false; checkoutJourneyAlternateControl = false
      checkoutJourneyOriginalHidden = false; checkoutJourneyOriginalAlsoHealthy = false
      media.mockRestore(); transport.mockRestore()
      if (browserWasPaused) await getAuditTaskQueue('browser').pause()
    }
  }), 140_000)

  it('keeps browser evidence separate for two Checkout Outcomes with the same binding key', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    const browserWasPaused = await getAuditTaskQueue('browser').isPaused()
    const media = vi.spyOn(integrityStorage, 'uploadIntegrityArtifact').mockImplementation(async (namespace, filename) => ({
      key: integrityStorage.integrityObjectKey(namespace, filename),
      url: origin + '/api/integrity-assets/' + namespace + '/' + filename, localPath: null,
    }))
    const bindingKey = 'shared-checkout'
    try {
      await getAuditTaskQueue('browser').resume()
      const flows = await Promise.all(['healthy', 'broken'].map(async flow => {
        const startUrl = origin + '/purchase-entry?flow=' + flow
        const outcome = await prisma.siteOutcome.create({ data: { projectId, slug: flow, name: flow + ' checkout', kind: 'CHECKOUT',
          confirmedAt: new Date(), bindings: { create: { key: bindingKey, mechanism: 'BROWSER_JOURNEY', required: true,
            config: { startUrl, steps: [], goal: { type: 'url_pattern', pattern: '/checkout' }, safety: 'stop-at-checkout' } } } } })
        return { outcome, startUrl, healthy: flow === 'healthy' }
      }))
      const run = await requestSiteRun({ projectId, userId, outcomeIds: flows.map(flow => flow.outcome.id), source: 'WATCH',
        idempotencyKey: 'independent-checkout-media' })
      const auditId = run.auditId!
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 35_000, interval: 100 })
      const ownedRun = await getOwnedRun(userId, run.runId, projectId)
      const evidence = await Promise.all(flows.map(async ({ outcome, startUrl, healthy }) => {
        const review = await prisma.journeyReview.findFirstOrThrow({ where: { auditId, journeyType: 'checkout', startUrl },
          include: { steps: { orderBy: { stepNumber: 'asc' } } } })
        const execution = await prisma.outcomeBindingExecution.findUniqueOrThrow({ where: { auditId_outcomeId_bindingKey: {
          auditId, outcomeId: outcome.id, bindingKey,
        } } })
        expect(execution.detail).toMatchObject({ journeyReviewId: review.id })
        const namespace = outcomeArtifactNamespace({ runId: run.runId, outcomeId: outcome.id, bindingKey }, execution.executionGeneration!)
        const screenshots = review.steps.flatMap(step => step.screenshotAfterUrl ? [step.screenshotAfterUrl] : [])
        expect(screenshots.length).toBeGreaterThan(0)
        expect(screenshots.every(url => url.startsWith(origin + '/api/integrity-assets/' + namespace + '/'))).toBe(true)
        const assessment = await prisma.outcomeAssessment.findUniqueOrThrow({ where: { runRequestId_outcomeId: {
          runRequestId: run.runId, outcomeId: outcome.id,
        } } })
        expect(assessment).toMatchObject({ state: healthy ? 'CLEAR' : 'FLAG',
          evidence: { journeyReviewId: review.id, stepCount: review.steps.length, screenshots } })
        expect(ownedRun?.outcomes.find(result => result.outcomeId === outcome.id)).toMatchObject({
          result: healthy ? 'CLEAR' : 'FLAG', evidence: { journeyReviewId: review.id, screenshots },
        })
        return { namespace, reviewId: review.id }
      }))
      expect(evidence[0].namespace).not.toBe(evidence[1].namespace)
      expect(evidence[0].reviewId).not.toBe(evidence[1].reviewId)
    } finally {
      media.mockRestore(); transport.mockRestore()
      if (browserWasPaused) await getAuditTaskQueue('browser').pause()
    }
  }), 60_000)

  it('observes delayed signup completion and preserves actionable failure, uncertainty, repair and recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    const browserWasPaused = await getAuditTaskQueue('browser').isPaused()
    try {
      await getAuditTaskQueue('browser').resume()
      const fixture = await prisma.outcomeFixture.create({ data: { projectId, configuredByUserId: userId, name: 'Reversible signup', targetUrl: origin + '/signup-flow',
        fieldMapping: { fields: { email: { by: 'label', value: 'Email' } }, submit: { by: 'role', role: 'button', value: 'Sign up' } },
        encryptedValues: encryptSecret(JSON.stringify({ email: 'synthetic@example.test' })),
        successCriterion: { type: 'text', value: 'Check your inbox' }, resetUrl: origin + '/signup-reset', cleanupUrl: origin + '/signup-cleanup' } })
      const setup = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'FIXTURE_SETUP', fixtureId: fixture.id,
        idempotencyKey: 'signup-functional-setup' })
      await vi.waitFor(async () => {
        expect(await prisma.runRequest.findUnique({ where: { id: setup.runId } })).toMatchObject({ status: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 })
      expect(await prisma.outcomeFixture.findUnique({ where: { id: fixture.id } })).toMatchObject({
        lastDryRunVersion: 1, lastDryRunResult: { disposition: 'SUCCEEDED', detail: { cleanupStatus: 'succeeded' } } })
      await authorizeOutcomeFixture(projectId, fixture.id, userId)
      const outcome = await prisma.siteOutcome.create({ data: { projectId, slug: 'signup-functional', name: 'Signup completes', kind: 'SIGNUP',
        bindings: { create: { key: 'signup-v1', mechanism: 'SAFE_FORM', required: true,
          config: { startUrl: origin + '/signup-flow', safety: 'reversible', authorized: true, fixtureId: fixture.id } } } } })
      const audits: string[] = []
      let attemptId = ''
      const phases = [
        { mode: 'missing', cleanup: true }, { mode: 'preexisting', cleanup: true },
        { mode: 'success', cleanup: false }, { mode: 'success', cleanup: true }, { mode: 'missing', cleanup: true },
      ] as const
      for (const [index, { mode, cleanup }] of phases.entries()) {
        signupMode = mode
        signupCleanupOk = cleanup
        const submissionsBefore = signupSubmissions
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'signup-functional:' + index })
        audits.push(run.auditId!)
        await vi.waitFor(async () => {
          expect(await prisma.runRequest.findUnique({ where: { id: run.runId } })).toMatchObject({ status: 'COMPLETED' })
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 20_000, interval: 100 })
        expect(signupSubmissions - submissionsBefore).toBe(mode === 'preexisting' ? 0 : 1)
        const execution = await prisma.outcomeBindingExecution.findFirstOrThrow({ where: { auditId: run.auditId!, outcomeId: outcome.id } })
        expect(execution.disposition).toBe(mode === 'missing' ? 'FAILED' : mode === 'success' && cleanup ? 'SUCCEEDED' : 'BLOCKED')
        expect(JSON.stringify(execution.detail)).not.toContain('synthetic@example.test')
        const assessment = await prisma.outcomeAssessment.findUniqueOrThrow({ where: { runRequestId_outcomeId: { runRequestId: run.runId, outcomeId: outcome.id } } })
        expect(assessment.state).toBe(mode === 'missing' ? 'FLAG' : mode === 'success' && cleanup ? 'CLEAR' : 'COULD_NOT_VERIFY')
        if (!cleanup) expect(execution).toMatchObject({ reason: 'fixture_cleanup_unproven', detail: {
          cleanupStatus: 'failed', successObservation: { presentBeforeSubmit: false, presentAfterSubmit: true } } })
        const flags = await prisma.flag.findMany({ where: { auditId: run.auditId! } })
        expect(flags).toHaveLength(mode === 'missing' ? 1 : 0)
        if (mode === 'missing') {
          expect(execution.detail).toMatchObject({ failureFlagId: flags[0].id })
          expect(assessment.improvementId).toBeTruthy()
          expect(flags[0]).toMatchObject({ fingerprint: 'outcome:v1:' + outcome.id + ':signup-v1', checkId: 'outcome-signup-failed' })
          expect(flags[0].evidence).not.toContain('synthetic@example.test')
        }
        if (index === 0) attemptId = (await recordSiteFlagFix({ siteId: projectId, flagId: flags[0].id, userId,
          idempotencyKey: 'signup-functional-fix', changeSummary: 'Restore signup completion feedback' })).attemptId
        if (index === 1 || index === 2) expect(await prisma.flag.findFirst({ where: { auditId: audits[0] } })).toMatchObject({ status: 'OPEN' })
      }
      const failed = await prisma.flag.findFirstOrThrow({ where: { auditId: audits[0] } })
      const recurred = await prisma.flag.findFirstOrThrow({ where: { auditId: audits[4] } })
      expect(failed).toMatchObject({ status: 'FIXED', resolvedInId: audits[3] })
      expect(recurred.status).toBe('REGRESSED')
      const occurrences = await prisma.improvementOccurrence.findMany({ where: { flagId: { in: [failed.id, recurred.id] } } })
      expect(new Set(occurrences.map(item => item.improvementId)).size).toBe(1)
      expect(await prisma.improvementAttempt.findUnique({ where: { id: attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true,
        verificationAuditId: audits[3] })
      const verificationHistory = await prisma.improvementCycleEvent.findMany({ where: { attemptId, type: 'OUTCOME_ISSUED' },
        orderBy: { occurredAt: 'asc' }, select: { outcome: true, verificationAuditId: true } })
      expect(verificationHistory).toEqual([{ outcome: 'INCONCLUSIVE', verificationAuditId: audits[1] }, { outcome: 'IMPROVED', verificationAuditId: audits[3] }])
    } finally {
      signupMode = 'success'; signupCleanupOk = true; transport.mockRestore()
      if (browserWasPaused) await getAuditTaskQueue('browser').pause()
    }
  }), 60_000)

  it('preserves the latest Watch delivery across stale readers and expired senders using the real notification ledger', async () => withNativeScenario(async ({ projectId, userId }) => {
    const originalName = (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).name
    const originalRecoveryPreference = (await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).notifyOnRecovery
    function deferred<T>() {
      let resolve!: (value: T) => void
      const promise = new Promise<T>(complete => { resolve = complete })
      return { promise, resolve }
    }
    const forwardedFetch = globalThis.fetch
    const providerRequests: Array<{ key: string | null; body: { to: string; subject: string; html: string } }> = []
    const providerResponses: Array<Response | Promise<Response>> = []
    const accepted = () => new Response(JSON.stringify({ id: 'fixture-provider-accepted' }), { status: 200, headers: { 'content-type': 'application/json' } })
    const rejected = () => new Response(JSON.stringify({ name: 'rate_limit_exceeded', message: 'Fixture provider retry required' }),
      { status: 429, headers: { 'content-type': 'application/json' } })
    let providerTransport: ReturnType<typeof vi.spyOn> | undefined
    let reader: ReturnType<typeof vi.spyOn> | undefined
    let releaseRead: ReturnType<typeof deferred<void>> | undefined
    const heldResponses: Array<ReturnType<typeof deferred<Response>>> = []
    const deliveries: Array<Promise<void>> = []
    try {
      notificationBoundary.provider = new Resend('re_fixture_not_a_real_key')
      providerTransport = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (url.origin !== 'https://api.resend.com') return forwardedFetch(input, options)
        if (url.pathname !== '/emails') throw new Error('Unexpected fixture provider operation')
        providerRequests.push({ key: new Headers(options?.headers).get('Idempotency-Key'), body: JSON.parse(String(options?.body)) })
        return await (providerResponses.shift() ?? accepted())
      })
      // Earlier tests leave genuine Watch results pending while the provider is
      // unavailable. Settle their real delivery intents before measuring this
      // bounded retry scenario. No previous classification or evidence is reset.
      const earlier = await prisma.audit.findMany({ where: { status: 'COMPLETED', recheckTrigger: 'WATCH',
        improvementProjectedAt: { not: null }, user: { lifecycleStatus: 'ACTIVE', emailVerified: true },
        project: { deletedAt: null, user: { lifecycleStatus: 'ACTIVE' } },
        watchNotificationStatus: { in: ['PENDING', 'FAILED'] },
        watchNotificationAttempts: { lt: prisma.audit.fields.watchNotificationAttemptCeiling } }, select: { id: true, parentId: true } })
      for (const audit of earlier) await notifyWatchRegression(audit.id)
      expect(await prisma.audit.count({ where: { id: { in: earlier.map(audit => audit.id) },
        watchNotificationStatus: { in: ['PENDING', 'FAILED', 'SENDING'] } } })).toBe(0)
      providerRequests.length = 0
      const firstAcceptance = deferred<Response>()
      heldResponses.push(firstAcceptance)
      providerResponses.push(firstAcceptance.promise)
      await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))
      expect(await setProjectWatch({ projectId, userId, interval: 'weekly' })).toMatchObject({ ok: true })
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      availabilityStatus = 503
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'notification-ledger-source' })
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: source.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      const auditId = source.auditId!
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId, checkId: 'outcome-availability-failed' } })
      expect((await getFlagDiffSummary(null, auditId)).newIssues.map(item => item.id)).toContain(flag.id)
      // The worker must commit useful results without waiting for email acceptance.
      const completed = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
      expect(completed).toMatchObject({ watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0 })
      expect(providerRequests).toHaveLength(0)
      const backgroundDelivery = notifyWatchRegression(auditId)
      deliveries.push(backgroundDelivery)
      await vi.waitFor(() => expect(providerRequests).toHaveLength(1), { timeout: 3000, interval: 20 })
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({
        improvementProjectedAt: completed.improvementProjectedAt, watchNotificationStatus: 'SENDING',
      })
      firstAcceptance.resolve(accepted())
      await backgroundDelivery
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'SENT' })
      providerRequests.length = 0
      async function resetDelivery() {
        // Reset only this fixture's operational delivery state. Website evidence,
        // incident identity and the committed comparison remain unchanged.
        await prisma.audit.update({ where: { id: auditId }, data: { watchRegressionCount: null, watchRecoveryCount: null,
          watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0, watchNotifiedAt: null,
          watchNotificationLeaseUntil: null, watchNotificationLastError: null } })
      }
      // Exercise the entry points with genuine committed comparison evidence.
      // Neither historical facts nor a queued alert complete an unfinished run.
      for (const invalid of [
        { status: 'QUEUED' as const }, { status: 'CHECKING' as const }, { status: 'FAILED' as const },
        { completedAt: null }, { improvementProjectedAt: null },
      ]) {
        await resetDelivery()
        await prisma.audit.update({ where: { id: auditId }, data: invalid })
        await prisma.project.update({ where: { id: projectId }, data: { watchLastRunAt: new Date(0) } })
        if (!('improvementProjectedAt' in invalid)) await classifyWatchResult(auditId)
        await notifyWatchRegression(auditId)
        expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({ watchLastRunAt: new Date(0) })
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({
          watchRegressionCount: null, watchRecoveryCount: null, watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0 })
        expect(providerRequests).toHaveLength(0)
        await prisma.audit.update({ where: { id: auditId }, data: {
          status: completed.status, completedAt: completed.completedAt, improvementProjectedAt: completed.improvementProjectedAt } })
      }
      await prisma.audit.update({ where: { id: auditId }, data: { improvementProjectedAt: null } })
      await classifyWatchResult(auditId)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({
        watchRegressionCount: 1, watchRecoveryCount: 0, watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0 })
      expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({ watchLastRunAt: completed.completedAt })
      expect(providerRequests).toHaveLength(0)
      await prisma.audit.update({ where: { id: auditId }, data: { improvementProjectedAt: completed.improvementProjectedAt } })
      await resetDelivery()
      const originalReader = prisma.audit.findUnique.bind(prisma.audit)
      let readHeld = deferred<void>()
      releaseRead = deferred<void>()
      let holdNextRead = true
      reader = vi.spyOn(prisma.audit, 'findUnique').mockImplementation(async args => {
        const snapshot = await originalReader(args)
        if (holdNextRead && args.where.id === auditId && args.select?.watchRegressionCount) {
          holdNextRead = false
          readHeld.resolve()
          await releaseRead!.promise
        }
        return snapshot
      })
      const heldReader = reader.getMockImplementation()!
      const pendingRead = notifyWatchRegression(auditId)
      deliveries.push(pendingRead)
      await readHeld.promise
      await notifyWatchRegression(auditId)
      const delivered = await originalReader({ where: { id: auditId } })
      expect(delivered).toMatchObject({ watchNotificationStatus: 'SENT', watchNotificationAttempts: 1, watchNotifiedAt: expect.any(Date) })
      releaseRead.resolve()
      await pendingRead
      reader.mockRestore(); reader = undefined
      expect(providerRequests).toHaveLength(1)
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'SENT', watchNotificationAttempts: 1,
        watchNotifiedAt: delivered!.watchNotifiedAt })

      // A blocked old HTTP call returns after a newer claim has accepted mail.
      // Its rejection must not replace the newer provider acceptance.
      await resetDelivery()
      const rejectedOldSend = deferred<Response>()
      heldResponses.push(rejectedOldSend)
      providerResponses.push(rejectedOldSend.promise, accepted())
      const oldRejection = notifyWatchRegression(auditId)
      deliveries.push(oldRejection)
      await vi.waitFor(() => expect(providerRequests).toHaveLength(2), { timeout: 3000, interval: 20 })
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'SENDING', watchNotificationAttempts: 1 })
      await prisma.audit.update({ where: { id: auditId }, data: { watchNotificationLeaseUntil: new Date(0) } })
      expect(await retryPendingWatchNotifications(1)).toBe(1)
      const reclaimed = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
      expect(reclaimed).toMatchObject({ watchNotificationStatus: 'SENT', watchNotificationAttempts: 2 })
      rejectedOldSend.resolve(rejected())
      await oldRejection
      const retained = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
      expect(retained).toMatchObject({ watchNotificationStatus: 'SENT', watchNotificationAttempts: 2,
        watchNotifiedAt: reclaimed.watchNotifiedAt, watchNotificationLastError: null })
      expect(watchAlertDelivery({ status: retained.watchNotificationStatus, attempts: retained.watchNotificationAttempts })).toBe('accepted')
      await notifyWatchRegression(auditId)
      expect(providerRequests).toHaveLength(3)

      // The converse also matters: old acceptance cannot release a live newer
      // sender or publish its lifecycle event before that sender completes.
      await resetDelivery()
      const previousSend = deferred<Response>(), currentSend = deferred<Response>()
      heldResponses.push(previousSend, currentSend)
      providerResponses.push(previousSend.promise, currentSend.promise)
      const oldAcceptance = notifyWatchRegression(auditId)
      deliveries.push(oldAcceptance)
      await vi.waitFor(() => expect(providerRequests).toHaveLength(4), { timeout: 3000, interval: 20 })
      await prisma.audit.update({ where: { id: auditId }, data: { watchNotificationLeaseUntil: new Date(0) } })
      const current = notifyWatchRegression(auditId)
      deliveries.push(current)
      await vi.waitFor(() => expect(providerRequests).toHaveLength(5), { timeout: 3000, interval: 20 })
      const currentClaim = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
      previousSend.resolve(accepted())
      await oldAcceptance
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'SENDING', watchNotificationAttempts: 2,
        watchNotificationLeaseUntil: currentClaim.watchNotificationLeaseUntil, watchNotifiedAt: null })
      await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'OFF' } })
      await notifyWatchRegression(auditId)
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'SENDING', watchNotificationAttempts: 2,
        watchNotificationLeaseUntil: currentClaim.watchNotificationLeaseUntil })
      await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'FLAGS' } })
      currentSend.resolve(accepted())
      await current
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'SENT', watchNotificationAttempts: 2 })

      await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'OFF' } })
      await prisma.audit.update({ where: { id: auditId }, data: { watchNotificationStatus: 'SENDING', watchNotificationAttempts: 5,
        watchNotificationLeaseUntil: new Date(0), watchNotifiedAt: null } })
      await notifyWatchRegression(auditId)
      expect(await prisma.audit.findUnique({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'NOT_APPLICABLE', watchNotificationLeaseUntil: null })
      expect(providerRequests).toHaveLength(5)
      for (const request of providerRequests) {
        expect(request.key).toBe(`fixflags-watch-${auditId}-v1`)
        expect(request.body).toMatchObject({ to: userId + '@example.test', subject: 'example.com: 1 problem to review',
          html: expect.stringContaining(`/sites/${projectId}/flags/${flag.id}?source=watch-email`) })
      }

      const alternateOwner = userId + '-notification-owner'
      await prisma.user.create({ data: { id: alternateOwner, email: alternateOwner + '@example.test' } })
      for (const change of ['preferences', 'account', 'site', 'recipient', 'owner', 'ceiling', 'status', 'undated', 'projection'] as const) {
        await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'FLAGS' } })
        await resetDelivery()
        await prisma.project.update({ where: { id: projectId }, data: { watchLastRunAt: new Date(0) } })
        readHeld = deferred<void>()
        releaseRead = deferred<void>()
        holdNextRead = true
        reader = vi.spyOn(prisma.audit, 'findUnique').mockImplementation(heldReader)
        const sending = notifyWatchRegression(auditId)
        deliveries.push(sending)
        await readHeld.promise
        if (change === 'preferences') await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'OFF' } })
        if (change === 'account') await prisma.user.update({ where: { id: userId }, data: { lifecycleStatus: 'SUSPENDED' } })
        if (change === 'site') await prisma.project.update({ where: { id: projectId }, data: { deletedAt: new Date() } })
        if (change === 'recipient') await prisma.user.update({ where: { id: userId }, data: { email: 'changed-' + userId + '@example.test' } })
        if (change === 'owner') await prisma.project.update({ where: { id: projectId }, data: { userId: alternateOwner } })
        if (change === 'ceiling') await prisma.audit.update({ where: { id: auditId }, data: { watchNotificationAttemptCeiling: 0 } })
        if (change === 'status') await prisma.audit.update({ where: { id: auditId }, data: { status: 'FAILED' } })
        if (change === 'undated') await prisma.audit.update({ where: { id: auditId }, data: { completedAt: null } })
        if (change === 'projection') await prisma.audit.update({ where: { id: auditId }, data: { improvementProjectedAt: null } })
        releaseRead.resolve(); await sending
        reader.mockRestore(); reader = undefined
        expect(providerRequests).toHaveLength(5)
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } }))
          .toMatchObject({ watchNotificationStatus: 'PENDING', watchNotificationAttempts: 0, watchNotificationLeaseUntil: null })
        if (['account', 'site', 'owner', 'status', 'undated', 'projection'].includes(change)) {
          expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({ watchLastRunAt: new Date(0) })
        }
        if (change !== 'ceiling') expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } }))
          .toMatchObject({ watchRegressionCount: null, watchRecoveryCount: null })
        await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'FLAGS', deletedAt: null, userId } })
        await prisma.user.update({ where: { id: userId }, data: { lifecycleStatus: 'ACTIVE', email: userId + '@example.test' } })
        await prisma.audit.update({ where: { id: auditId }, data: { watchNotificationAttemptCeiling: 5,
          status: completed.status, completedAt: completed.completedAt, improvementProjectedAt: completed.improvementProjectedAt } })
      }

      // Older ineligible rows cannot consume the bounded retry batch. These
      // fixture records supply no passing website or comparison evidence.
      const inactiveOwner = userId + '-inactive'
      await prisma.user.create({ data: { id: inactiveOwner, email: inactiveOwner + '@example.test', lifecycleStatus: 'SUSPENDED' } })
      const unavailableProjects = [projectId + '-inactive', projectId + '-removed']
      for (const [index, id] of unavailableProjects.entries()) {
        const ownerId = index ? alternateOwner : inactiveOwner
        await prisma.project.create({ data: { id, userId: ownerId, name: 'Ineligible notification fixture', canonicalHost: 'example.com', url: origin,
          ...(index ? { deletedAt: new Date() } : {}) } })
        const old = new Date('2026-01-01T00:00:00Z')
        await prisma.audit.createMany({ data: Array.from({ length: 20 }, () => ({ url: origin, userId: ownerId, projectId: id,
          status: 'COMPLETED' as const, recheckTrigger: 'WATCH' as const, completedAt: old, improvementProjectedAt: old,
          createdAt: old, updatedAt: old, watchRegressionCount: 1, watchRecoveryCount: 0, watchNotificationStatus: 'PENDING' as const })) })
      }
      await resetDelivery()
      const corrupt = await prisma.audit.create({ data: { url: origin, userId, projectId, status: 'COMPLETED', recheckTrigger: 'WATCH',
        completedAt: new Date('2026-01-01T00:00:00Z'), improvementProjectedAt: new Date('2026-01-01T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'),
        watchRegressionCount: 1, watchRecoveryCount: 0, watchNotificationStatus: 'SENDING', watchNotificationLeaseUntil: null,
        verificationReceipts: { create: { targetKey: FLAG_COMPARISON_TARGET, scopeKey: 'product', source: 'DETERMINISTIC',
          status: 'COMPLETED', detail: { kind: 'malformed-fixture-comparison' } } } } })
      expect(await retryPendingWatchNotifications(1)).toBe(1)
      expect(providerRequests).toHaveLength(5)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: corrupt.id } })).toMatchObject({
        watchNotificationStatus: 'SENDING', watchNotificationAttempts: 0, watchNotificationLastError: 'Notification classification could not complete' })
      expect(await retryPendingWatchNotifications(1)).toBe(1)
      expect(providerRequests).toHaveLength(6)
      expect(providerRequests[5].body.html).toContain(`/sites/${projectId}/flags/${flag.id}?source=watch-email`)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'SENT', watchNotificationAttempts: 1 })

      // A historical body has no selected finding identities. Restrictive
      // preferences admit a fresh scoped intent while retaining that body.
      // The existing genuine availability Flag and comparison stay unchanged.
      const stored = watchEmailPayloadSchema.parse((await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).watchNotificationPayload)
      const legacy = { version: 1 as const, ...watchEmailProviderBody(stored) }
      await resetDelivery()
      await prisma.audit.update({ where: { id: auditId }, data: { watchNotificationPayload: legacy } })
      await prisma.project.update({ where: { id: projectId }, data: { notifyOnRecovery: false } })
      await prisma.user.update({ where: { id: userId }, data: { name: 'Current notification owner' } })
      providerResponses.push(rejected())
      await notifyWatchRegression(auditId)
      expect(providerRequests).toHaveLength(7)
      const revised = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
      expect(revised).toMatchObject({ watchNotificationStatus: 'FAILED', watchNotificationAttempts: 1 })
      const revisedPayload = watchEmailPayloadSchema.parse(revised.watchNotificationPayload)
      expect(revisedPayload.selection).toEqual({ projectId, regressions: ['id:' + flag.id], recoveries: [] })
      expect(revisedPayload.previous).toEqual([legacy])
      expect(providerRequests[6].key).toBe(revisedPayload.deliveryKey)
      expect(providerRequests[6].key).not.toBe(`fixflags-watch-${auditId}-v1`)
      expect(providerRequests[6].body.html).toContain(`/sites/${projectId}/flags/${flag.id}?source=watch-email`)
      await prisma.user.update({ where: { id: userId }, data: { name: 'Later notification owner' } })
      await notifyWatchRegression(auditId)
      expect(providerRequests).toHaveLength(7)
      expect(revised.watchNotificationNextAttemptAt!.getTime()).toBeGreaterThan(Date.now())
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({
        watchNotificationStatus: 'FAILED', watchNotificationAttempts: 1, watchNotificationPayload: revisedPayload })
      // This fixture now models a due retry. The customer reliability journey
      // separately observes the real backoff without rewriting its timestamp.
      await prisma.audit.update({ where: { id: auditId }, data: { watchNotificationNextAttemptAt: new Date(0) } })
      await notifyWatchRegression(auditId)
      expect(providerRequests).toHaveLength(8)
      expect(providerRequests[7]).toEqual(providerRequests[6])
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({
        watchNotificationStatus: 'SENT', watchNotificationAttempts: 2, watchNotificationPayload: revisedPayload })

      // Missing historical leases have no active owner. Reclaim the same frozen
      // intent through the actual bounded sweep and installed provider SDK.
      await prisma.audit.update({ where: { id: auditId }, data: {
        watchNotificationStatus: 'SENDING', watchNotificationAttempts: 1,
        watchNotificationLeaseUntil: null, watchNotifiedAt: null,
        updatedAt: new Date('2025-01-01T00:00:00Z'),
      } })
      expect(await retryPendingWatchNotifications(1)).toBe(1)
      expect(providerRequests).toHaveLength(9)
      expect(providerRequests[8]).toEqual(providerRequests[7])
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({
        watchNotificationStatus: 'SENT', watchNotificationAttempts: 2, watchNotificationPayload: revisedPayload })

      await prisma.audit.update({ where: { id: auditId }, data: {
        watchNotificationStatus: 'SENDING', watchNotificationAttempts: 5,
        watchNotificationAttemptCeiling: 5, watchNotificationLeaseUntil: null,
        updatedAt: new Date('2025-01-01T00:00:00Z'),
      } })
      expect(await retryPendingWatchNotifications(1)).toBe(1)
      const exhausted = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
      expect(exhausted).toMatchObject({ watchNotificationStatus: 'FAILED', watchNotificationAttempts: 5 })
      expect(watchAlertDelivery({ status: exhausted.watchNotificationStatus, attempts: exhausted.watchNotificationAttempts,
        attemptCeiling: exhausted.watchNotificationAttemptCeiling, leaseUntil: exhausted.watchNotificationLeaseUntil })).toBe('undelivered')
      expect(providerRequests).toHaveLength(9)

      await prisma.audit.update({ where: { id: auditId }, data: {
        watchNotificationStatus: 'SENDING', watchNotificationAttempts: 1, watchNotificationLeaseUntil: null,
      } })
      await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'OFF' } })
      await notifyWatchRegression(auditId)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ watchNotificationStatus: 'NOT_APPLICABLE' })
      expect(providerRequests).toHaveLength(9)
    } finally {
      releaseRead?.resolve()
      heldResponses.forEach(response => response.resolve(rejected()))
      await Promise.allSettled(deliveries)
      reader?.mockRestore(); providerTransport?.mockRestore(); notificationBoundary.provider = null
      await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'FLAGS', deletedAt: null, userId,
        notifyOnRecovery: originalRecoveryPreference } })
      await prisma.user.update({ where: { id: userId }, data: { lifecycleStatus: 'ACTIVE', email: userId + '@example.test', name: originalName } })
      availabilityStatus = 200
    }
  }), 60_000)

  it('runs opted-in uptime independently of a customer session and retains real challenge uncertainty', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    try {
      expect(await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))).toBe(true)
      expect(await setProjectWatch({ projectId, userId, interval: 'weekly' })).toMatchObject({ ok: true })
      const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
      expect(project).toMatchObject({ watchInterval: 'WEEKLY', watchNextRunAt: expect.any(Date) })
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      for (const challenged of [false, true]) {
        availabilityChallenged = challenged
        const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH',
          idempotencyKey: 'automatic-availability:' + challenged })
        await vi.waitFor(async () => {
          expect(await prisma.runRequest.findUnique({ where: { id: admitted.runId } })).toMatchObject({ status: 'COMPLETED' })
        }, { timeout: 15_000, interval: 100 })
        const observed = await prisma.outcomeBindingExecution.findFirstOrThrow({ where: { auditId: admitted.auditId!, outcomeId: outcome.id } })
        expect(observed).toMatchObject({ disposition: challenged ? 'BLOCKED' : 'SUCCEEDED', reason: challenged ? 'bot_wall' : 'available' })
        const assessment = await prisma.outcomeAssessment.findUniqueOrThrow({ where: { runRequestId_outcomeId: { runRequestId: admitted.runId, outcomeId: outcome.id } } })
        expect(assessment.state).toBe(challenged ? 'COULD_NOT_VERIFY' : 'CLEAR')
        expect(await prisma.flag.count({ where: { auditId: admitted.auditId! } })).toBe(0)
      }
    } finally { availabilityChallenged = false; transport.mockRestore() }
  }), 30_000)

  it.each(['header', 'title'] as const)('preserves an actual HTTP 200 challenge response in browser refusal evidence: %s', async mode => {
    const transport = fixtureTransport()
    monitoredChallenge = mode
    try {
      await expect(pageSessions.createAuditPage(await getAuditBrowser(), origin + '/monitored', {
        profile: DESKTOP_CAPTURE_PROFILE, deadline: Date.now() + 8000,
      })).rejects.toMatchObject({ code: 'HTTP_FORBIDDEN', httpStatus: 200, contentType: 'text/html', finalUrl: origin + '/monitored' })
    } finally { monitoredChallenge = null; transport.mockRestore() }
  })

  it('verifies an original HTTP page through failed page responses, HTTPS redirection and monitoring recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = 'http://example.com/transport'
    try {
      const document = await collectDocument(pageUrl, Date.now() + 8000)
      const metadata = parseMetadataFromHtml(document.body!, document.finalUrl)
      const checked = await runAllChecks(document.finalUrl, metadata, null, null, [], undefined, undefined, undefined, undefined, true, ['security'])
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, isPublic: false, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date(),
        executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'no-https': 1 }, outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, checked.flags.map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'no-https' } })
      for (const mode of ['http', 'unavailable', 'uncollected', 'https'] as const) {
        transportMode = mode === 'uncollected' ? 'https' : mode
        if (mode === 'uncollected') await getAuditTaskQueue('http').pause()
        const fixed = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'transport-fix:' + mode,
          changeSummary: 'Enable HTTPS and redirect the original page' })
        const admitted = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId, attemptId: fixed.attemptId,
          source: 'MCP', idempotencyKey: 'transport-verify:' + mode })
        if (!admitted.ok || !('verificationAuditId' in admitted)) throw new Error('Transport verification was not admitted')
        if (mode === 'uncollected') {
          await vi.waitFor(async () => {
            expect(await prisma.auditExecutionTask.updateMany({ where: { auditId: admitted.verificationAuditId, workKind: 'http' },
              data: { workRecoveryUntil: new Date(0) } })).toMatchObject({ count: 1 })
          })
          await dispatchReadyTasks(await reconcileTasks(admitted.verificationAuditId!))
          await getAuditTaskQueue('http').resume()
        }
        await vi.waitFor(async () => { expect(await prisma.audit.findUnique({ where: { id: admitted.verificationAuditId } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }) }, { timeout: 15_000, interval: 100 })
        const expected = mode === 'https' ? 'IMPROVED' : mode === 'uncollected' ? 'INCONCLUSIVE' : 'UNCHANGED'
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fixed.attemptId } }))
          .toMatchObject({ outcome: expected, comparable: mode !== 'uncollected' })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: admitted.verificationAuditId, workKind: { not: null } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'http'])
        if (mode === 'uncollected') {
          expect(tasks.find(task => task.workKind === 'http')).toMatchObject({ workState: 'EXHAUSTED', workResult: null })
          const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: admitted.verificationAuditId, targetKey: 'module:security' } })
          expect(checkReceiptSchema.parse(receipt.detail).assertions).toContainEqual(expect.objectContaining({ key: 'https', passed: false, complete: false }))
          expect(projectCheckResults(admitted.verificationAuditId!, [receipt])).toContainEqual(expect.objectContaining({ name: 'Page uses HTTPS', status: 'unknown' }))
          expect(await getOwnedRun(userId, admitted.runId)).toMatchObject({ result: 'COULD_NOT_VERIFY' })
        }
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: mode === 'https' ? 'FIXED' : 'OPEN' })
      }
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      transportMode = 'http'
      const again = await requestSiteRun({ projectId, userId, scope: 'SITE', url: pageUrl, source: 'WATCH', outcomeIds: [], idempotencyKey: 'transport-recurrence' })
      // Browser and provider queues remain paused. Their missing observations
      // expire honestly without preventing independent transport recurrence.
      await vi.waitFor(async () => {
        await prisma.auditExecutionTask.updateMany({ where: { auditId: again.auditId!, workKind: { notIn: ['http', 'check', 'finalize', 'discovery'] },
          workState: { not: 'COMPLETED' } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(again.auditId!))
        expect(await prisma.audit.findUnique({ where: { id: again.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 20_000, interval: 100 })
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: again.auditId!, checkId: 'no-https' }, include: { improvementOccurrence: true } }))
        .toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId } })
      expect((await loadSiteHome(projectId))!.cards.find(card => card.id === 'security')).toMatchObject({ state: 'problem', openFlagCount: 1 })
    } finally { transportMode = 'http'; await getAuditTaskQueue('http').resume(); transport.mockRestore() }
  }), 60_000)

  it('detects and independently verifies resource transport without requiring unrelated metadata inventories', async () => withNativeScenario(async ({ projectId, userId }) => {
    const pageUrl = origin + '/resource-transport', operations: string[] = []
    await prisma.project.update({ where: { id: projectId }, data: { url: pageUrl } })
    const nativePost = ParserWorker.prototype.postMessage
    const parser = vi.spyOn(ParserWorker.prototype, 'postMessage').mockImplementation(function(this: ParserWorker, ...args: Parameters<ParserWorker['postMessage']>) {
      if (args[0]?.url === pageUrl) operations.push(args[0].operation)
      nativePost.apply(this, args)
    })
    const complete = async (auditId: string, broad = false) => vi.waitFor(async () => {
      if (broad) {
        await prisma.auditExecutionTask.updateMany({ where: { auditId, workKind: { notIn: ['http', 'check', 'finalize', 'discovery'] },
          workState: { not: 'COMPLETED' } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(auditId))
      }
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 20_000, interval: 100 })
    try {
      resourceTransportMode = 'failed'
      const source = await requestSiteRun({ projectId, userId, url: pageUrl, source: 'WEB', scope: 'SITE', outcomeIds: [], idempotencyKey: 'resource-source' })
      await complete(source.auditId!, true)
      const http = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, workKind: 'http', pageUrl } })
      expect(readArtifact(http.workResult, 'http').data).toMatchObject({ metadata: null, document: { complete: true, status: 200 } })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'security-mixed-content' } })
      expect(flag).toMatchObject({ confidence: 1, severity: 'CRITICAL', evidenceTargets: [{ context: RESOURCE_TRANSPORT_CONTEXT }] })
      expect(flag.evidence).toContain('http://127.cdn.example/legacy.js')
      expect(flag.evidence).not.toContain('PRIVATE_RESOURCE_TOKEN')
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      for (const phase of ['failed', 'incomplete', 'challenge', 'healthy'] as const) {
        resourceTransportMode = phase; operations.length = 0
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'resource-fix:' + phase,
          changeSummary: 'Serve the declared resources securely' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId, attemptId: fix.attemptId,
          idempotencyKey: 'resource-verify:' + phase })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Resource verification was not admitted')
        await complete(run.verificationAuditId!)
        expect(operations).toEqual(phase === 'challenge' ? [] : ['resource-transport'])
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, workKind: { not: null } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'http'])
        const attempt = await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })
        expect(attempt).toMatchObject({ outcome: phase === 'healthy' ? 'IMPROVED' : phase === 'failed' ? 'UNCHANGED' : 'INCONCLUSIVE',
          comparable: phase === 'healthy' || phase === 'failed' })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.verificationAuditId!, targetKey: 'module:security' } })
        expect(receipt.detail).toMatchObject({ assertions: expect.arrayContaining([
          expect.objectContaining({ key: 'resource-transport', passed: phase === 'healthy', complete: phase === 'failed' || phase === 'healthy' }),
        ]) })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: phase === 'healthy' ? 'FIXED' : 'OPEN' })
      }
      resourceTransportMode = 'failed'
      const watch = await requestSiteRun({ projectId, userId, source: 'WATCH', scope: 'SITE', outcomeIds: [], idempotencyKey: 'resource-recurrence' })
      await complete(watch.auditId!, true)
      const again = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId } })
      expect(again).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: again.id } })).toMatchObject({ improvementId: original.improvementId })
    } finally { resourceTransportMode = 'failed'; parser.mockRestore() }
  }), 90_000)

  it('projects current public transport evidence into Site Security health through the real worker', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/security-coverage'
    const owner = userId + '-security-coverage', site = projectId + '-security-coverage'
    try {
      await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
      await prisma.project.create({ data: { id: site, userId: owner, url: pageUrl, canonicalHost: 'example.com', name: 'Security coverage fixture' } })
      await getAuditTaskQueue('browser').resume()
      // The prior Site identity supplies category admission, not passing evidence.
      const baseline = await prisma.audit.create({ data: { projectId: site, userId: owner, url: pageUrl, isPublic: false, status: 'COMPLETED',
        startedAt: new Date(), completedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl,
          environment: 'production', scope: 'SITE', checks: { 'no-https': 1, 'security-mixed-content': 1 }, outcomes: [], verificationTarget: null } } })
      const admitted = await requestSiteRun({ projectId: site, userId: owner, scope: 'CATEGORY', categoryArea: 'security', outcomeIds: [], source: 'WEB',
        idempotencyKey: 'security-coverage-native' })
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: admitted.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 25_000, interval: 100 })
      const audit = await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! }, include: { flags: true, verifierExecutions: true } })
      expect(readExecutionSpec(audit.executionSpec)?.category?.sourceAuditId).toBe(baseline.id)
      const receipt = audit.verifierExecutions.find(row => row.targetKey === 'module:security')!
      expect(receipt.taskId).toBeTruthy()
      expect(receipt.detail).toMatchObject({ complete: true, execution: { taskId: receipt.taskId }, assertions: expect.arrayContaining([
        expect.objectContaining({ key: 'resource-transport', passed: true, complete: true }),
      ]) })
      const facts = buildCoverageFacts({ auditStatus: audit.status, completedAt: audit.completedAt, now: new Date(),
        evidenceCoverage: audit.evidenceCoverage, flags: audit.flags, verifierExecutions: audit.verifierExecutions })
      expect(facts.find(fact => fact.area === 'security')).toMatchObject({ state: 'healthy', evidenced: true })
      expect((await loadSiteHome(site))!.cards.find(card => card.id === 'security')).toMatchObject({ state: 'healthy', openFlagCount: 0 })
    } finally { transport.mockRestore() }
  }, 35_000)

  it('retains header failures through Watch rollup changes, recovery and recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const pageUrl = origin + '/headers', transport = fixtureTransport()
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function run(phase: string, source: 'WEB' | 'WATCH' = 'WATCH') {
        const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [], scope: 'SITE', source,
          url: pageUrl, idempotencyKey: 'watch-header-rollup:' + phase })
        await completeDocumentScope(admitted.auditId!)
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: admitted.auditId! } })
        return { audit, summary: await getFlagDiffSummary(audit.parentId, audit.id) }
      }

      headerMode = 'failed'
      const first = await run('original', 'WEB')
      const original = await prisma.flag.findFirstOrThrow({ where: { auditId: first.audit.id, checkId: 'security-headers-missing' } })
      expect(original).toMatchObject({ status: 'OPEN', severity: 'POLISH' })

      headerMode = 'partial'
      const partial = await run('partial')
      const remaining = await prisma.flag.findFirstOrThrow({ where: { auditId: partial.audit.id, checkId: 'security-hsts-too-short' } })
      expect(remaining).toMatchObject({ status: 'OPEN', severity: 'IMPORTANT' })
      expect(partial.summary.unchanged).toEqual(expect.arrayContaining([expect.objectContaining({ id: remaining.id })]))
      expect(partial.summary.newIssues.map(item => item.id)).not.toContain(remaining.id)
      expect(partial.summary.regressed.map(item => item.id)).not.toContain(remaining.id)
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'OPEN' })

      headerMode = 'healthy'
      const recovered = await run('recovered')
      for (const flag of [original, remaining]) {
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: recovered.audit.id })
      }

      headerPolicyOverrides = { 'content-security-policy': '' }
      const repeated = await run('repeated')
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: repeated.audit.id, checkId: 'security-csp-missing' } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED' })
      expect(repeated.summary.regressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: recurrence.id })]))
      expect(repeated.summary.newIssues.map(item => item.id)).not.toContain(recurrence.id)
    } finally { headerMode = 'failed'; headerPolicyOverrides = null; transport.mockRestore() }
  }), 90_000)

  it('independently verifies every originally failed response header through HTTP, the task ledger and fix projection', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    try {
      const pageUrl = origin + '/headers'
      headerMode = 'failed'
      const observed = await collectDocument(pageUrl, Date.now() + 8000)
      expect(observed).toMatchObject({ status: 200, complete: true })
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date() } })
      await persistControlledNativeSource(source.id, runSecurityHeaderChecks(observed.finalUrl, observed.headers).map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'security-headers-missing': 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'security-headers-missing' } })
      expect(flag.evidenceTargets).toHaveLength(4)
      for (const mode of ['partial', 'partial-unknown', 'unknown', 'challenge', 'forbidden', 'rate-limited', 'unavailable', 'redirected', 'external', 'no-content', 'healthy'] as const) {
        headerMode = mode === 'partial-unknown' || mode === 'unknown' ? 'healthy' : mode
        headerPolicyOverrides = mode === 'partial-unknown' || mode === 'unknown'
          ? { 'strict-transport-security': 'max-age=31536000invalid', ...(mode === 'partial-unknown' ? { 'x-content-type-options': '' } : {}) } : null
        const fixed = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
          idempotencyKey: 'headers-fix:' + mode, changeSummary: 'Restore the recorded response header configuration' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'headers-verify:' + mode,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!, parentAuditId: source.id, attemptId: fixed.attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        const expected = mode === 'partial' || mode === 'partial-unknown' ? 'UNCHANGED' : mode === 'healthy' ? 'IMPROVED' : 'INCONCLUSIVE'
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fixed.attemptId } })).toMatchObject({ outcome: expected,
          comparable: expected !== 'INCONCLUSIVE', verificationAuditId: run.auditId })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, targetKey: { startsWith: 'task:' } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'http'])
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: mode === 'healthy' ? 'FIXED' : 'OPEN' })
        if (mode === 'external' || mode === 'no-content') {
          const observation = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:security-headers' } })
          expect(checkReceiptSchema.parse(observation.detail)).toMatchObject({ complete: false, passed: false })
        }
        if (mode === 'partial') expect(await prisma.flag.findMany({ where: { auditId: run.auditId! }, select: { checkId: true } })).toEqual([{ checkId: 'security-hsts-too-short' }])
        if (mode === 'partial-unknown') {
          const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'check:security-headers-missing' } })
          expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'failed', source: 'http', assertion: { complete: true, passed: false,
            observed: expect.stringContaining('1 of 4 original comparisons remain unavailable.') } })
          const observation = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:security-headers' } })
          expect(checkReceiptSchema.parse(observation.detail)).toMatchObject({ complete: false })
        }
        if (mode === 'unknown' || mode === 'unavailable') expect(await prisma.auditVerificationReceipt.count({ where: { auditId: run.auditId!, targetKey: 'check:security-headers-missing' } })).toBe(0)
        if (mode === 'healthy') {
          const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'check:security-headers-missing' } })
          expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'http', assertion: { complete: true, passed: true } })
        }
      }
    } finally { headerMode = 'failed'; headerPolicyOverrides = null; transport.mockRestore() }
  }), 45_000)

  it('verifies effective CSP script and framing repairs and preserves their scheduled recurrence', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/headers'
    const owner = userId + '-csp', siteId = projectId + '-csp'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'CSP fixture', canonicalHost: 'example.com', url: pageUrl } })
    const bad = "script-src 'self' 'unsafe-inline' 'unsafe-eval'; object-src 'none'; frame-ancestors *"
    const good = bad + ", script-src 'self'; object-src 'none'; frame-ancestors 'self'"
    const ids = ['security-csp-unsafe-inline', 'security-csp-unsafe-eval', 'security-csp-frame-ancestors-permissive']
    const complete = (auditId: string, bounded = false) => vi.waitFor(async () => {
      if (bounded) {
        await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' },
          workKind: { in: ['browser', 'captures', 'pagespeed', 'google', 'keyboard', 'flow', 'slow-replay', 'journeys', 'motion', 'overlays'] } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(auditId))
      }
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 45_000, interval: 100 })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      headerMode = 'healthy'; headerPolicyOverrides = { 'content-security-policy': bad }
      const document = await collectDocument(pageUrl, Date.now() + 10_000)
      const detected = runSecurityHeaderChecks(pageUrl, document.headers)
      expect(detected.map(flag => flag.checkId).sort()).toEqual([...ids].sort())
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date(),
        executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE', checks: Object.fromEntries(ids.map(id => [id, 1])), outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, detected.map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null })
      const flags = await prisma.flag.findMany({ where: { auditId: source.id } })
      for (const phase of ['unchanged', 'repaired'] as const) {
        headerPolicyOverrides = { 'content-security-policy': phase === 'unchanged' ? bad : good }
        for (const flag of flags) {
          const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id, idempotencyKey: 'csp-fix:' + phase + ':' + flag.checkId,
            changeSummary: 'Restrict the original effective CSP permission' })
          const admitted = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id, attemptId: fix.attemptId,
            idempotencyKey: 'csp-verify:' + phase + ':' + flag.checkId })
          if (!admitted.ok || !('verificationAuditId' in admitted)) throw new Error('CSP verification was not admitted')
          await complete(admitted.verificationAuditId!)
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({ outcome: phase === 'repaired' ? 'IMPROVED' : 'UNCHANGED', comparable: true })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: phase === 'repaired' ? 'FIXED' : 'OPEN' })
          const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: admitted.verificationAuditId!, targetKey: { startsWith: 'task:' } } })
          expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'http'])
        }
      }
      headerPolicyOverrides = { 'content-security-policy': bad }
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const watch = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
      await complete(watch.auditId!, true)
      for (const flag of flags) {
        const recurring = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId } })
        expect(recurring).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
        const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
        expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurring.id } })).toMatchObject({ improvementId: original.improvementId })
      }
    } finally { headerMode = 'failed'; headerPolicyOverrides = null; transport.mockRestore() }
  }, 120_000)

  it.each([
    { checkId: 'security-csp-missing', header: 'content-security-policy',
      broken: 'report-to diagnostics', uncorrected: 'unrecognized-extension on', repaired: "default-src 'self'", uncertain: true },
    { checkId: 'security-csp-weak-object-src', header: 'content-security-policy',
      broken: "default-src 'self'; object-src https:", uncorrected: "default-src 'self'; object-src \"none\"",
      repaired: "default-src 'self'", uncertain: true },
    { checkId: 'security-frame-options-too-permissive', header: 'x-frame-options',
      broken: 'ALLOWALL', uncorrected: 'unknown, invalid', permissive: 'DENY, SAMEORIGIN',
      repaired: ['SAMEORIGIN', 'sameorigin'], uncertain: false },
    { checkId: 'security-frame-options-missing', header: 'x-frame-options',
      broken: '', uncorrected: 'ALLOWALL', repaired: ['DENY', 'deny'], uncertain: false },
    { checkId: 'security-content-type-options-missing', header: 'x-content-type-options',
      broken: 'nosniff-disabled', uncorrected: 'other, nosniff', repaired: 'nosniff, other', uncertain: false },
    { checkId: 'security-referrer-policy-weak', header: 'referrer-policy',
      broken: 'no-referrer, no-referrer-when-downgrade', uncorrected: 'unrecognized', repaired: 'unsafe-url, strict-origin-when-cross-origin', uncertain: true },
    { checkId: 'security-hsts-too-short', header: 'strict-transport-security',
      broken: 'max-age=60; includeSubDomains; preload', uncorrected: 'max-age=31536000invalid; includeSubDomains; preload',
      repaired: 'max-age="31536000"; includeSubDomains; preload', uncertain: true },
    { checkId: 'security-hsts-no-subdomains', header: 'strict-transport-security',
      broken: 'max-age=31536000; no-includeSubDomains; preload', uncorrected: 'max-age=31536000invalid; includeSubDomains; preload',
      repaired: 'max-age=31536000; includeSubDomains; preload', uncertain: true },
    { checkId: 'security-hsts-no-preload', header: 'strict-transport-security',
      broken: 'max-age=31536000; includeSubDomains; note="preload"', uncorrected: 'max-age=31536000; includeSubDomains; preload; preload',
      repaired: 'max-age=31536000; includeSubDomains; preload', uncertain: true },
    { checkId: 'security-permissions-policy-overbroad', header: 'permissions-policy',
      broken: 'camera=(*)', uncorrected: 'camera = *', repaired: 'camera=*, camera=(), microphone=(), geolocation=()', uncertain: true },
    { checkId: 'security-coop-missing', header: 'cross-origin-opener-policy', broken: '', uncorrected: '"same-origin"',
      permissive: 'unsafe-none', repaired: 'same-origin;report-to="reports"', uncertain: true },
    { checkId: 'security-coep-missing', header: 'cross-origin-embedder-policy', broken: '', uncorrected: 'require-corp, require-corp',
      permissive: 'unsafe-none', repaired: 'credentialless;report-to="reports"', uncertain: true },
    { checkId: 'security-corp-missing', header: 'cross-origin-resource-policy', broken: '', uncorrected: 'SAME-ORIGIN',
      permissive: 'cross-origin', repaired: 'same-origin', uncertain: true },
  ])('verifies response policy $checkId through the worker and preserves recurrence', async scenario => {
    const transport = fixtureTransport(), pageUrl = origin + '/headers'
    const owner = userId + '-' + scenario.checkId, siteId = projectId + '-' + scenario.checkId
    const historicalMissingCsp = scenario.checkId === 'security-csp-missing'
    const historicalFrame = scenario.checkId === 'security-frame-options-missing'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Response policy fixture', canonicalHost: 'example.com', url: pageUrl } })
    const complete = (auditId: string, bounded = false) => vi.waitFor(async () => {
      if (bounded) {
        await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' },
          workKind: { in: ['browser', 'captures', 'pagespeed', 'google', 'keyboard', 'flow', 'slow-replay', 'journeys', 'motion', 'overlays'] } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(auditId))
      }
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 45_000, interval: 100 })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      headerMode = 'healthy'; headerPolicyOverrides = { [scenario.header]: historicalMissingCsp ? '' : scenario.broken }
      const document = await collectDocument(pageUrl, Date.now() + 10_000)
      const detected = runSecurityHeaderChecks(pageUrl, document.headers)
      expect(detected.map(flag => flag.checkId)).toEqual([scenario.checkId])
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'COMPLETED',
        startedAt: new Date(), completedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl,
          environment: 'production', scope: 'SITE', checks: { [scenario.checkId]: 1 }, outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, detected.map(flag => ({ ...flag, pageUrl,
        ...(historicalMissingCsp || historicalFrame ? { evidenceTargets: flag.evidenceTargets?.map(target => ({
          ...target, context: historicalFrame ? target.context?.replace('security-header:v3:frame-protection:', 'security-header:v2:frame-protection:')
            : target.context?.replace('security-header:v2:content-security-policy:', 'security-header:content-security-policy:'),
        })) } : {}),
      })), { MESSAGE: null, EXPERIENCE: null, REACH: null })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: scenario.checkId } })
      for (const phase of ['unchanged', 'uncorrected', ...('permissive' in scenario ? ['permissive' as const] : []), 'repaired'] as const) {
        headerPolicyOverrides = { [scenario.header]: phase === 'unchanged' ? scenario.broken : phase === 'uncorrected' ? scenario.uncorrected
          : phase === 'permissive' && 'permissive' in scenario ? scenario.permissive : scenario.repaired }
        const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id, idempotencyKey: 'response-policy-fix:' + phase,
          changeSummary: 'Correct the response policy declaration' })
        const admitted = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id, attemptId: fix.attemptId,
          idempotencyKey: 'response-policy-verify:' + phase })
        if (!admitted.ok || !('verificationAuditId' in admitted)) throw new Error('Response policy verification was not admitted')
        await complete(admitted.verificationAuditId!)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: phase === 'repaired' ? 'IMPROVED' : phase === 'permissive' || phase === 'uncorrected' && scenario.uncertain ? 'INCONCLUSIVE' : 'UNCHANGED',
          comparable: phase !== 'permissive' && (phase !== 'uncorrected' || !scenario.uncertain) })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: phase === 'repaired' ? 'FIXED' : 'OPEN' })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: admitted.verificationAuditId!, targetKey: { startsWith: 'task:' } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'http'])
      }
      headerPolicyOverrides = { [scenario.header]: scenario.broken }
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const watch = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
      await complete(watch.auditId!, true)
      const recurring = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId } })
      expect(recurring).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurring.id } })).toMatchObject({ improvementId: original.improvementId })
    } finally { headerMode = 'failed'; headerPolicyOverrides = null; transport.mockRestore() }
  }, 120_000)

  it('preserves one uptime incident through a gap, proves recovery and recognizes recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    try {
      await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))
      expect(await setProjectWatch({ projectId, userId, interval: 'weekly' })).toMatchObject({ ok: true })
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      const audits: string[] = []
      let automaticAttemptId: string | undefined
      for (const [index, state] of [503, 'challenge', 503, 200, 503].entries()) {
        availabilityStatus = typeof state === 'number' ? state : 200
        availabilityChallenged = state === 'challenge'
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'uptime-cycle:' + index })
        audits.push(run.auditId!)
        await vi.waitFor(async () => {
          expect(await prisma.runRequest.findUnique({ where: { id: run.runId } })).toMatchObject({ status: 'COMPLETED' })
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        if (index === 2) {
          const sourceFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: run.auditId!, checkId: 'outcome-availability-failed' } })
          automaticAttemptId = (await recordSiteFlagFix({ siteId: projectId, flagId: sourceFlag.id, userId,
            idempotencyKey: 'uptime-ready-to-verify', changeSummary: 'Restore the public page response' })).attemptId
        }
      }
      const first = await prisma.flag.findFirstOrThrow({ where: { auditId: audits[0], checkId: 'outcome-availability-failed' } })
      const continued = await prisma.flag.findFirstOrThrow({ where: { auditId: audits[2], checkId: 'outcome-availability-failed' } })
      const recurred = await prisma.flag.findFirstOrThrow({ where: { auditId: audits[4], checkId: 'outcome-availability-failed' } })
      expect(first).toMatchObject({ status: 'FIXED', resolvedInId: audits[3] })
      expect(continued).toMatchObject({ status: 'FIXED', resolvedInId: audits[3] })
      expect(recurred).toMatchObject({ status: 'REGRESSED', resolvedInId: null })
      const occurrences = await prisma.improvementOccurrence.findMany({ where: { flagId: { in: [first.id, continued.id, recurred.id] } } })
      expect(new Set(occurrences.map(item => item.improvementId)).size).toBe(1)
      expect(await prisma.improvementAttempt.findUnique({ where: { id: automaticAttemptId! } })).toMatchObject({ outcome: 'IMPROVED', comparable: true, verificationAuditId: audits[3] })
      const counts = await prisma.audit.findMany({ where: { id: { in: audits } }, select: { id: true, watchRegressionCount: true, watchRecoveryCount: true } })
      expect(audits.map(id => counts.find(item => item.id === id))).toMatchObject([
        { watchRegressionCount: 1, watchRecoveryCount: 0 }, { watchRegressionCount: 0, watchRecoveryCount: 0 },
        { watchRegressionCount: 0, watchRecoveryCount: 0 }, { watchRegressionCount: 0, watchRecoveryCount: 1 },
        { watchRegressionCount: 1, watchRecoveryCount: 0 },
      ])
      const history = await loadMonitoringHistory((await loadSiteRecord(projectId))!)
      expect(history.timeline.find(item => item.id === audits[3])).toMatchObject({ result: 'CLEAR', completionState: 'COMPLETED' })
      expect(history.timeline.find(item => item.id === audits[1])).toMatchObject({ result: 'COULD_NOT_VERIFY', completionState: 'PARTIAL' })
      const saved = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
      const liveLease = new Date(Date.now() + 60_000)
      await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: liveLease } })
      await notifyWatchRegression(audits[0])
      expect(await prisma.project.findUnique({ where: { id: projectId } })).toMatchObject({ watchLastRunAt: saved.watchLastRunAt, watchLeaseUntil: liveLease })
      await prisma.project.update({ where: { id: projectId }, data: { watchLeaseUntil: null } })
    } finally { availabilityStatus = 200; availabilityChallenged = false; transport.mockRestore() }
  }), 60_000)

  it('keeps availability access restrictions inconclusive across incidents, repairs, history and recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    try {
      await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))
      expect(await setProjectWatch({ projectId, userId, interval: 'weekly' })).toMatchObject({ ok: true })
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      const restrictedAudits: string[] = []
      let originalFlagId = '', originalImprovementId = '', attemptId = ''
      const phases = ['interrupted-error', 401, 403, 429, 'sign-in', 'challenge', 206, 'late-challenge', 'oversized-label',
        'late-missing', 'article', 'late-missing'] as const
      for (const [index, phase] of phases.entries()) {
        availabilityStatus = typeof phase === 'number' ? phase : phase === 'interrupted-error' ? 503 : 200
        availabilityInterrupted = phase === 'interrupted-error'
        availabilityRedirect = phase === 'sign-in' || phase === 'challenge' ? phase : null
        availabilityHeading = typeof phase === 'number' || phase === 'interrupted-error' || phase === 'sign-in' || phase === 'challenge' ? 'normal' : phase
        const status = phase === 'challenge' ? 302 : availabilityStatus
        const restricted = Boolean(availabilityRedirect) || [206, 401, 403, 429].includes(status)
        const browserUncertain = phase === 'late-challenge' || phase === 'oversized-label'
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH',
          idempotencyKey: 'availability-access:' + index })
        const auditId = run.auditId!
        if (restricted || browserUncertain) restrictedAudits.push(auditId)
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: auditId } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
        const assessment = await prisma.outcomeAssessment.findUniqueOrThrow({ where: { runRequestId_outcomeId: { runRequestId: run.runId, outcomeId: outcome.id } } })
        expect(await probeUptime(origin + '/')).toMatchObject({
          result: restricted ? 'UNKNOWN' : status === 200 ? 'ONLINE' : 'FAILED', statusCode: status,
        })
        const expectedResult = restricted || browserUncertain ? 'COULD_NOT_VERIFY' : phase === 'article' ? 'CLEAR' : 'FLAG'
        expect(assessment.state).toBe(expectedResult)
        expect(await getOwnedRun(userId, run.runId)).toMatchObject({ result: expectedResult })
        if (index === 0) {
          const attempts = await prisma.outcomeBindingAttempt.findMany({ where: { auditId, outcomeId: outcome.id }, orderBy: { attempt: 'asc' } })
          expect(attempts).toMatchObject([
            { disposition: 'FAILED', reason: 'http_unavailable', detail: { status: 503, source: 'public-http' } },
            { disposition: 'FAILED', reason: 'http_unavailable', detail: { status: 503, source: 'public-http' } },
          ])
          const flag = await prisma.flag.findFirstOrThrow({ where: { auditId, checkId: 'outcome-availability-failed' }, include: { improvementOccurrence: true } })
          originalFlagId = flag.id; originalImprovementId = flag.improvementOccurrence!.improvementId
          attemptId = (await recordSiteFlagFix({ siteId: projectId, userId, flagId: flag.id,
            idempotencyKey: 'availability-access-fix', changeSummary: 'Restore the public page response' })).attemptId
        }
        if (restricted || browserUncertain) {
          expect(await prisma.flag.count({ where: { auditId, checkId: 'outcome-availability-failed' } })).toBe(0)
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: originalFlagId } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).not.toMatchObject({ outcome: 'IMPROVED' })
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ watchRegressionCount: 0, watchRecoveryCount: 0 })
          expect(await prisma.outcomeBindingExecution.findFirstOrThrow({ where: { auditId, outcomeId: outcome.id } })).toMatchObject({
            disposition: 'BLOCKED', reason: phase === 'challenge' || phase === 'late-challenge' ? 'bot_wall'
              : phase === 206 || phase === 'oversized-label' ? 'response_unavailable' : 'access_restricted',
            detail: expect.objectContaining({ status, source: browserUncertain ? 'rendered-navigation' : 'public-http' }) })
        }
        if (phase === 'oversized-label') {
          const history = await loadMonitoringHistory((await loadSiteRecord(projectId))!)
          for (const restrictedAudit of restrictedAudits)
            expect(history.timeline.find(entry => entry.id === restrictedAudit)).toMatchObject({ result: 'COULD_NOT_VERIFY', completionState: 'PARTIAL' })
        }
        if (phase === 'late-missing') {
          expect(await prisma.outcomeBindingAttempt.findMany({ where: { auditId, outcomeId: outcome.id }, orderBy: { attempt: 'asc' } }))
            .toMatchObject(Array.from({ length: 2 }, () => ({ disposition: 'FAILED', reason: 'missing_page',
              detail: { status: 200, publicHttpStatus: 200, source: 'rendered-navigation' } })))
          if (index < phases.length - 1)
            expect(await prisma.flag.findUniqueOrThrow({ where: { id: originalFlagId } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        }
        if (phase === 'article') {
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: originalFlagId } })).toMatchObject({ status: 'FIXED', resolvedInId: auditId })
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true, verificationAuditId: auditId })
        }
        if (index === phases.length - 1) {
          const flag = await prisma.flag.findFirstOrThrow({ where: { auditId, checkId: 'outcome-availability-failed' }, include: { improvementOccurrence: true } })
          expect(flag.status).toBe('REGRESSED')
          expect(flag.improvementOccurrence?.improvementId).toBe(originalImprovementId)
        }
      }
      const history = await loadMonitoringHistory((await loadSiteRecord(projectId))!)
      expect(history.timeline.slice(0, 3)).toMatchObject([{ result: 'FLAG' }, { result: 'CLEAR' }, { result: 'FLAG' }])
    } finally { availabilityStatus = 200; availabilityRedirect = null; availabilityInterrupted = false; availabilityHeading = 'normal'; transport.mockRestore() }
  }), 60_000)

  it('refuses an Outcome repair recheck after its binding target changes', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    try {
      availabilityStatus = 503
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' }, include: { bindings: true } })
      const binding = outcome.bindings[0]
      const before = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'repair-scope-source' })
      await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: before.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: before.auditId!, checkId: 'outcome-availability-failed' } })
      const site = (await loadSiteRecord(projectId))!
      expect(await loadSiteFlags(site)).toContainEqual(expect.objectContaining({ sourceFlagId: flag.id }))
      const saved = await recordSiteFlagFix({ siteId: projectId, userId, flagId: flag.id,
        idempotencyKey: 'repair-scope-declaration', changeSummary: 'Restore the original page response' })
      const command = { type: 'VERIFY_FLAG' as const, siteId: projectId, userId, flagId: flag.id,
        attemptId: saved.attemptId, idempotencyKey: 'repair-scope-recheck' }
      const changed = { config: { startUrl: origin + '/independent-page', expectedSelector: 'body' }, version: binding.version + 1 }
      await prisma.outcomeExecutionBinding.update({ where: { id: binding.id }, data: changed })
      await expect(executeSiteCommand(command)).rejects.toMatchObject({ status: 409 })
      expect(await prisma.runRequest.count({ where: { projectId, idempotencyKey: command.idempotencyKey } })).toBe(0)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: saved.attemptId } })).toMatchObject({ verificationAuditId: null, outcome: null })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })

      await prisma.outcomeExecutionBinding.update({ where: { id: binding.id }, data: { config: binding.config!, version: binding.version } })
      availabilityStatus = 200
      const accepted = await executeSiteCommand(command)
      if (!accepted.ok || !('verificationAuditId' in accepted)) throw new Error('Original verification was not admitted')
      await vi.waitFor(async () => expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: saved.attemptId } }))
        .toMatchObject({ outcome: 'IMPROVED', comparable: true, verificationAuditId: accepted.verificationAuditId }), { timeout: 15_000, interval: 100 })
      expect(await loadSiteFlags(site)).not.toContainEqual(expect.objectContaining({ sourceFlagId: flag.id }))
      await prisma.outcomeExecutionBinding.update({ where: { id: binding.id }, data: changed })
      expect(await executeSiteCommand(command)).toMatchObject({ ok: true, runId: accepted.runId, verificationAuditId: accepted.verificationAuditId })
    } finally { availabilityStatus = 200; transport.mockRestore() }
  }), 60_000)

  it('keeps a proven historical uptime Improvement identity when migrating its single bound responsibility', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    try {
      const outcome = await prisma.siteOutcome.create({ data: { projectId, slug: 'legacy-uptime', name: 'Historical availability', kind: 'AVAILABILITY',
        confirmedAt: new Date(), bindings: { create: { key: 'legacy-http', mechanism: 'HTTP_AVAILABILITY', required: true,
          config: { startUrl: origin + '/', expectedSelector: 'body' } } } } })
      availabilityStatus = 503
      const before = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'legacy-source' })
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: before.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: before.auditId!, checkId: 'outcome-availability-failed' }, include: { improvementOccurrence: true } })
      const improvementId = flag.improvementOccurrence!.improvementId
      const assessment = await prisma.outcomeAssessment.findFirstOrThrow({ where: { auditId: before.auditId!, outcomeId: outcome.id } })
      const historicalEvidence = { ...(assessment.evidence as Record<string, unknown>) }
      delete historicalEvidence.incident
      // Model the prior persisted contract while retaining its real execution,
      // version, scope and original IDs. No positive website result is invented.
      await prisma.outcomeAssessment.update({ where: { id: assessment.id }, data: { evidence: historicalEvidence as import('@prisma/client').Prisma.InputJsonValue } })
      await prisma.flag.update({ where: { id: flag.id }, data: { fingerprint: 'outcome:availability:legacy-http' } })
      await prisma.improvement.update({ where: { id: improvementId }, data: { fingerprint: 'check:outcome-availability-failed' } })
      const runs: string[] = []
      for (const [index, status] of [403, 503, 403, 200, 503].entries()) {
        availabilityStatus = status
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'legacy-followup:' + index })
        runs.push(run.auditId!)
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
      }
      expect(await outcomeMonitoringDiff(runs[0])).toMatchObject({ inconclusive: [{ id: flag.id }] })
      const migrated = await prisma.flag.findFirstOrThrow({ where: { auditId: runs[1], checkId: 'outcome-availability-failed' } })
      expect(await outcomeMonitoringDiff(runs[2])).toMatchObject({ inconclusive: [{ id: migrated.id }] })
      expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: runs[3] })
      const current = await prisma.flag.findFirstOrThrow({ where: { auditId: runs[4], checkId: 'outcome-availability-failed' }, include: { improvementOccurrence: true } })
      expect(current).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId } })
      expect(await prisma.improvement.count({ where: { projectId, outcomeId: outcome.id } })).toBe(1)
    } finally { availabilityStatus = 200; transport.mockRestore() }
  }), 60_000)

  it('verifies a repaired form during Watch while a second form on the page fails', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/public-form'
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function runAudit(phase: string, source: 'WEB' | 'WATCH') {
        const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [], scope: 'SITE', source,
          url: pageUrl, idempotencyKey: 'watch-form-scope:' + phase })
        const auditId = admitted.auditId!
        await vi.waitFor(async () => {
          await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' }, OR: [
            { workKind: { in: ['captures', 'keyboard', 'motion', 'overlays', 'journeys', 'slow-replay', 'pagespeed', 'google', 'judge'] } },
            { workKind: 'flow', NOT: { workInput: { path: ['module'], equals: 'form-validation' } } },
          ] }, data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(auditId))
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 200 })
        return prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
      }
      async function run(phase: string, source: 'WEB' | 'WATCH' = 'WATCH') {
        const audit = await runAudit(phase, source)
        const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, checkId: 'flow-form-no-validation' } })
        return { audit, flag, summary: await getFlagDiffSummary(audit.parentId, audit.id) }
      }

      publicFormMode = 'inventory'
      const limited = await runAudit('inventory', 'WEB')
      const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: limited.id, targetKey: 'module:form-validation' } })
      const coverage = checkReceiptSchema.parse(receipt.detail)
      expect(coverage).toMatchObject({ applicable: true, complete: false, passed: false })
      expect(coverage.assertions.map(assertion => assertion.key)).toEqual(['empty-form-validation', 'form-feedback'])
      expect(coverage.assertions.every(assertion => assertion.complete === false && assertion.context === undefined)).toBe(true)
      expect(await prisma.flag.count({ where: { auditId: limited.id, checkId: 'flow-form-no-validation' } })).toBe(0)

      publicFormMode = 'broken'
      const original = await run('original')
      const formTask = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: original.audit.id, targetKey: 'task:p0:form-validation' } })
      expect(formTask.workInput).not.toHaveProperty('verificationContexts')
      expect(original.flag.evidenceTargets).toMatchObject([{ selector: '#primary' }])
      publicFormMode = 'healthy'; extraPublicForm = true
      const repaired = await run('repaired')
      expect(repaired.flag).toMatchObject({ evidenceTargets: [{ selector: '#secondary' }], status: 'OPEN' })
      expect(repaired.summary.fixed).toEqual(expect.arrayContaining([expect.objectContaining({ id: original.flag.id })]))
      expect(repaired.summary.newIssues).toEqual(expect.arrayContaining([expect.objectContaining({ id: repaired.flag.id })]))
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.audit.id })

      publicFormMode = 'broken'
      const recurrence = await run('recurrence')
      expect(recurrence.flag).toMatchObject({ status: 'REGRESSED', evidenceTargets: expect.arrayContaining([
        expect.objectContaining({ selector: '#primary' }), expect.objectContaining({ selector: '#secondary' }),
      ]) })
      expect(recurrence.summary.regressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: recurrence.flag.id })]))
      expect(publicFormSubmissions).toBe(0)
    } finally { publicFormMode = 'broken'; extraPublicForm = false; transport.mockRestore() }
  }), 90_000)

  it('proves Public form validation, safe limits and comparable repairs through Chromium and the worker', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    await getAuditTaskQueue('browser').resume()
    try {
      const pageUrl = origin + '/public-form', token = randomUUID()
      const ordinary = await pageSessions.createAuditPage(await getAuditBrowser(), pageUrl, {
        profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true, deadline: Date.now() + 8000,
      })
      try {
        await ordinary.page.evaluate(() => document.querySelector('form')?.setAttribute('data-fixflags-local-validation', 'forged'))
        expect((await probeFormValidation(ordinary.page, { isolated: true })).evidence).toMatchObject({ disposition: 'unknown', reason: 'submit_handler_suppressed' })
        expect(await ordinary.page.evaluate(() => (window as unknown as { validationCalls: number }).validationCalls)).toBe(0)
      } finally { ordinary.disposeNetwork(); await ordinary.page.context().close() }
      const session = await pageSessions.createAuditPage(await getAuditBrowser(), pageUrl, {
        profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true, localFormValidationToken: token, deadline: Date.now() + 10_000,
      })
      let probe
      try {
        probe = await probeFormValidation(session.page, { isolated: true, localValidationToken: token, deadline: Date.now() + 4000 })
        expect(probe.evidence).toMatchObject({ disposition: 'failed', reason: 'missing_feedback' })
        expect(await session.page.evaluate(() => (window as unknown as { validationCalls: number }).validationCalls)).toBe(1)
      } finally { session.disposeNetwork(); await session.page.context().close() }
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date() } })
      await persistControlledNativeSource(source.id, checkFormValidation(probe.evidence).flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'flow-form-no-validation': 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'flow-form-no-validation' } })
      let slowFlag: typeof flag | undefined
      for (const mode of ['blocked', 'socket', 'peer', 'popup', 'hidden', 'prefilled', 'outside', 'replacement', 'unrelated', 'slow', 'healthy'] as const) {
        publicFormMode = mode
        const target = mode === 'healthy' ? slowFlag! : flag
        const fixed = await recordSiteFlagFix({ siteId: projectId, flagId: target.id, userId,
          idempotencyKey: 'public-form-fix:' + mode, changeSummary: 'Restore local required-field feedback on the same form' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
          idempotencyKey: 'public-form-verify:' + mode, verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: target.checkId!,
            parentAuditId: target.auditId, attemptId: fixed.attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        const expected = mode === 'unrelated' ? 'UNCHANGED' : mode === 'slow' || mode === 'healthy' ? 'IMPROVED' : 'INCONCLUSIVE'
        expect(await prisma.improvementAttempt.findUnique({ where: { id: fixed.attemptId } })).toMatchObject({ outcome: expected,
          comparable: expected !== 'INCONCLUSIVE', verificationAuditId: run.auditId })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, targetKey: { startsWith: 'task:' } }, select: { workKind: true } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['finalize', 'flow'])
        const observed = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:form-validation' } })
        expect(JSON.stringify(observed.detail)).not.toContain('PRIVATE_FORM_VALUE')
        if (expected === 'INCONCLUSIVE') {
          expect(observed.detail).toMatchObject({ complete: false, passed: false })
          expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
          expect(await prisma.flag.count({ where: { auditId: run.auditId! } })).toBe(0)
        }
        if (mode === 'replacement') expect(checkReceiptSchema.parse(observed.detail).assertions).toContainEqual(expect.objectContaining({
          key: 'empty-form-validation', complete: false, observed: 'Validation remains unknown (form changed).',
        }))
        if (mode === 'slow') slowFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: run.auditId!, checkId: 'flow-form-slow-feedback' } })
        if (mode === 'slow' || mode === 'healthy') expect(await prisma.flag.findUnique({ where: { id: target.id } })).toMatchObject({ status: 'FIXED', resolvedInId: run.auditId })
      }
      expect(publicFormSubmissions).toBe(0)
      expect(await prisma.flag.findUnique({ where: { id: slowFlag!.id } })).toMatchObject({ status: 'FIXED' })
      publicFormMode = 'healthy'
      const measured = await pageSessions.createAuditPage(await getAuditBrowser(), pageUrl, {
        profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true, localFormValidationToken: token, deadline: Date.now() + 8000,
      })
      try {
        const click = measured.page.$.bind(measured.page)
        vi.spyOn(measured.page, '$').mockImplementation(async selector => {
          const element = await click(selector)
          if (element) {
            const nativeClick = element.click.bind(element)
            vi.spyOn(element, 'click').mockImplementation(async options => {
              await nativeClick(options)
              await new Promise(resolve => setTimeout(resolve, 1200))
            })
          }
          return element
        })
        const delayedRead = await probeFormValidation(measured.page, { isolated: true, localValidationToken: token, deadline: Date.now() + 6000 })
        expect(delayedRead.evidence).toMatchObject({ disposition: 'passed', reason: 'client_feedback' })
        expect(delayedRead.feedbackMs!).toBeLessThan(1000)
        expect(checkFormValidation(delayedRead.evidence).flags).toEqual([])
      } finally { measured.disposeNetwork(); await measured.page.context().close() }
    } finally { publicFormMode = 'broken'; transport.mockRestore() }
  }), 45_000)

  it('independently verifies validation on associated form controls through the worker', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/public-form', token = randomUUID()
    publicFormExternal = true
    publicFormMode = 'broken'
    await getAuditTaskQueue('browser').resume()
    try {
      const session = await pageSessions.createAuditPage(await getAuditBrowser(), pageUrl, {
        profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true, localFormValidationToken: token, deadline: Date.now() + 10_000,
      })
      let evidence
      try {
        evidence = (await probeFormValidation(session.page, { isolated: true, localValidationToken: token, deadline: Date.now() + 4000 })).evidence
        expect(evidence).toMatchObject({ disposition: 'failed', reason: 'missing_feedback' })
      } finally { session.disposeNetwork(); await session.page.context().close() }
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date() } })
      await persistControlledNativeSource(source.id, checkFormValidation(evidence).flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'flow-form-no-validation': 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'flow-form-no-validation' } })
      for (const mode of ['broken', 'healthy'] as const) {
        publicFormMode = mode
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
          idempotencyKey: 'associated-form-fix:' + mode, changeSummary: 'Restore feedback on the original form-associated controls' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
          idempotencyKey: 'associated-form-verify:' + mode, verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!,
            parentAuditId: source.id, attemptId: fix.attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUnique({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: mode === 'broken' ? 'UNCHANGED' : 'IMPROVED', comparable: true, verificationAuditId: run.auditId })
        expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: mode === 'broken' ? 'OPEN' : 'FIXED' })
        expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:form-validation' } }))
          .toMatchObject({ detail: { complete: true, passed: mode === 'healthy', assertions: expect.arrayContaining([expect.objectContaining({ key: 'empty-form-validation',
            context: evidence!.context, passed: mode === 'healthy', complete: true })]) } })
      }
      expect(publicFormSubmissions).toBe(0)
    } finally { publicFormExternal = false; publicFormMode = 'broken'; transport.mockRestore() }
  }), 30_000)

  it('retains metadata through literal component IDs and verifies an independent repair and monitored recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/literal-identifiers'
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { url: true } })
    await prisma.project.update({ where: { id: projectId }, data: { url: pageUrl } })
    await getAuditTaskQueue('browser').resume()
    try {
      const source = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'literal-ids-source' })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, workKind: 'discovery' } }))
        .toMatchObject({ workState: 'COMPLETED' }), { timeout: 20_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: source.auditId!, workKind: { in: ['google', 'pagespeed'] } },
        data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(source.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: source.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 60_000, interval: 100 })
      const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'task:p0:browser' } })
      expect(browser).toMatchObject({ workState: 'COMPLETED', workAttempts: 1, workErrorCode: null })
      expect(readArtifact(browser.workResult, 'browser').data.metadata)
        .toMatchObject({ title: 'Project planning for teams', inputsWithoutLabel: 0, buttonsWithoutText: 0, linksWithoutText: 0 })
      expect(readArtifact(browser.workResult, 'browser').data.metadataFailure).toBeUndefined()
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'no-privacy-policy' } })
      literalIdsRepaired = true
      const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'literal-ids-fix', changeSummary: 'Publish the missing privacy policy link' })
      const verified = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC', idempotencyKey: 'literal-ids-verify',
        verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!, parentAuditId: source.auditId!, attemptId: fix.attemptId } })
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: verified.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 100 })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }))
        .toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED' })
      literalIdsRepaired = false
      const tick = new Date(Date.now() + 8 * 86400_000)
      await pauseExternalQueues()
      const watch = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: tick, now: tick })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, workKind: 'discovery' } }))
        .toMatchObject({ workState: 'COMPLETED' }), { timeout: 20_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: watch.auditId!, workKind: { in: ['google', 'pagespeed'] } },
        data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(watch.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: watch.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 90_000, interval: 200 })
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId! } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } }))
        .toMatchObject({ improvementId: original.improvementId })
    } finally {
      literalIdsRepaired = false
      await prisma.project.update({ where: { id: projectId }, data: { url: project.url } })
      await resumeExternalQueues(); transport.mockRestore()
    }
  }), 150_000)

  it('records associated form field counts through the worker without claiming conversion recovery', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/field-inventory'
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { url: true } })
    await prisma.project.update({ where: { id: projectId }, data: { url: pageUrl } })
    await getAuditTaskQueue('browser').resume()
    try {
      const session = await pageSessions.createAuditPage(await getAuditBrowser(), pageUrl, {
        profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true, deadline: Date.now() + 10_000,
      })
      let checked
      try {
        const metadata = parseMetadataFromHtml(await session.page.content(), pageUrl, 'rendered')
        expect(metadata).toMatchObject({ totalFormInputs: 7, maxConversionFormInputs: 7 })
        checked = await runAllChecks(pageUrl, metadata, null, null, [], undefined, undefined, undefined, undefined, true,
          ['conversion-friction'], { renderedScope: auditPageObservation(session.page)!.scope })
      } finally { session.disposeNetwork(); await session.page.context().close() }
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date() } })
      await persistControlledNativeSource(source.id, checked.flags.filter(flag => flag.checkId === 'friction-form-too-many-fields')
        .map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'friction-form-too-many-fields': CHECK_REGISTRY['friction-form-too-many-fields'].version })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'friction-form-too-many-fields' } })
      for (const phase of ['unchanged', 'healthy'] as const) {
        formInventoryCount = phase === 'healthy' ? 5 : 7
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'form-inventory-fix:' + phase,
          changeSummary: 'Keep only the project details needed for signup' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
          idempotencyKey: 'form-inventory-verify:' + phase, verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!,
            parentAuditId: source.id, attemptId: fix.attemptId } })
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }))
          .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        const observed = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:conversion-friction' } })
        expect(checkReceiptSchema.parse(observed.detail).assertions.find(assertion => assertion.key === 'conversion-field-count'))
          .toMatchObject({ complete: true, passed: phase === 'healthy', disposition: 'observed' })
        const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'task:p0:browser' } })
        expect(readArtifact(browser.workResult, 'browser').data.metadata)
          .toMatchObject({ totalFormInputs: formInventoryCount, maxConversionFormInputs: formInventoryCount })
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      formInventoryCount = 7
      const tick = new Date(Date.now() + 8 * 86400_000)
      const watch = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: tick, now: tick })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: watch.auditId!, workKind: 'discovery' } }))
        .toMatchObject({ workState: 'COMPLETED' }), { timeout: 20_000, interval: 100 })
      // This fixture has no provider credentials. Preserve their incomplete
      // coverage while allowing independent native observations to finalize.
      await prisma.auditExecutionTask.updateMany({ where: { auditId: watch.auditId!, workKind: { in: ['google', 'pagespeed'] } },
        data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(watch.auditId!))
      await resumeExternalQueues()
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: watch.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 90_000, interval: 200 })
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId! } })
      expect(recurrence).toMatchObject({ status: 'OPEN', fingerprint: flag.fingerprint })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: original.improvementId })
    } finally {
      formInventoryCount = 7
      await prisma.project.update({ where: { id: projectId }, data: { url: project.url } })
      await resumeExternalQueues()
      transport.mockRestore()
    }
  }), 150_000)

  it('records browser loading clearance independently of delayed metadata and nonblocking loading UI', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/loading-observation'
    try {
      for (const clearMs of [1000, 5200, null]) {
        loadingUiClearMs = clearMs
        const measured = await captureScreenshots(pageUrl, 'loading-observation-' + suffix, undefined,
          { runFlow: false, captureMedia: false, deadline: Date.now() + 40_000 })
        expect(measured.captureFailures).toEqual([])
        expect(measured.captureMetrics).not.toBeNull()
        const windows = [measured.loadExperience!, measured.captureMetrics!.desktopLoadExperience!]
        for (const window of windows) {
          expect(window.loadingVisibleAtInitial).toBe(true)
          expect(window.loadingVisibleAtFinal).toBe(clearMs === null)
          if (clearMs === null) expect(window.loadingClearedMs).toBeNull()
          else {
            expect(window.loadingClearedMs).toBeGreaterThanOrEqual(clearMs)
            expect(window.loadingClearedMs!).toBeLessThan(clearMs + 1200)
          }
        }
        const interaction = runInteractionChecks(measured.captureMetrics)
        const mobile = runMobileUXQualityChecks(measured.captureMetrics)
        expect(interaction.map(flag => flag.checkId)).toEqual(clearMs === null ? ['loading-indicator-stuck'] : clearMs > 3000 ? ['loading-state-slow'] : [])
        expect(mobile.filter(flag => flag.checkId === 'mobile-load-delay-content')).toHaveLength(clearMs !== null && clearMs > 4000 ? 1 : 0)
      }
      loadingUiClearMs = 4600
      loadingUiReturns = true
      const returned = await captureScreenshots(pageUrl, 'loading-observation-returned-' + suffix, undefined,
        { runFlow: false, captureMedia: false, deadline: Date.now() + 40_000 })
      expect(returned.captureFailures).toEqual([])
      expect(returned.loadExperience).toMatchObject({ loadingVisibleAtInitial: true, loadingVisibleAtFinal: true })
      expect(returned.loadExperience!.loadingClearedMs).toBeGreaterThan(4000)
      expect(runInteractionChecks(returned.captureMetrics).map(flag => flag.checkId)).toEqual(['loading-indicator-stuck'])
      expect(runMobileUXQualityChecks(returned.captureMetrics).map(flag => flag.checkId)).not.toContain('mobile-load-delay-content')
    } finally { loadingUiClearMs = 1000; loadingUiReturns = false; transport.mockRestore() }
  }, 90_000)

  it('requires completed activation to verify an overlay observed after a failed click', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/overlay-observation'
    const owner = 'after-overlay-owner-' + suffix, siteId = 'after-overlay-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'After-action overlay fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      overlayMode = 'covered'
      const blocked = await createAuditPage(await getAuditBrowser(), pageUrl, { profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true })
      let original
      try {
        await expect(blocked.page.locator('#original-action').click({ timeout: 500 })).rejects.toThrow()
        const recorded = createOverlayInteractionRecorder(blocked.page)
        original = await recorded.inspect('#original-action', 'cta', 'primary_action_after')
        expect(original.observation?.controls[0].disposition).toBe('failed')
      } finally { blocked.disposeNetwork(); await blocked.page.context().close() }
      overlayMode = 'healthy'
      const current = await createAuditPage(await getAuditBrowser(), pageUrl, { profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true })
      try {
        const target = original!.observation!.controls[0]
        const recorder = createOverlayInteractionRecorder(current.page, { expectedTargets: [{ kind: target.kind, selector: target.selector, label: target.label, context: target.context }] })
        const clear = await recorder.inspect('#original-action', 'cta', 'primary_action_after')
        expect(clear.observation?.controls[0].disposition).toBe('unknown')
        const before = await recorder.inspect('#original-action', 'cta', 'primary_action')
        await current.page.locator('#original-action').click({ timeout: 3000 })
        recorder.activated(before)
        expect(recorder.observations().find(observation => observation.phase === 'primary_action_after')?.controls[0].disposition).toBe('passed')
      } finally { current.disposeNetwork(); await current.page.context().close() }
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'COMPLETED', isPublic: false,
        startedAt: new Date(), completedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl,
          environment: 'production', scope: 'SITE', checks: { 'overlay-blocks-cta': 1 }, outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, runObservedOverlayChecks(original!.observation!), { MESSAGE: null, EXPERIENCE: null, REACH: null })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'overlay-blocks-cta' } })
      for (const mode of ['blank', 'healthy'] as const) {
        overlayMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'after-overlay-fix:' + mode,
          changeSummary: 'Restore activation of the originally covered control' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'after-overlay-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('After-action overlay verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode).toMatchObject({
          outcome: mode === 'healthy' ? 'IMPROVED' : 'INCONCLUSIVE', comparable: mode === 'healthy' })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: mode === 'healthy' ? 'FIXED' : 'OPEN' })
      }
    } finally { overlayMode = 'covered'; await prisma.user.delete({ where: { id: owner } }); transport.mockRestore() }
  }, 90_000)

  it('independently verifies the original mobile navigation links through the worker and recognizes recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/mobile-navigation'
    const owner = 'mobile-nav-owner-' + suffix, siteId = 'mobile-nav-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Mobile navigation fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume(); mobileNavigationMode = 'missing'
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
        startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'flow-mobile-menu-broken': 2 }, outcomes: [], verificationTarget: null } } })
      const session = await createAuditPage(await getAuditBrowser(), pageUrl, { profile: MOBILE_CAPTURE_PROFILE, journeySafe: true })
      let flags
      try {
        const observed = await collectMobileNavigation(session.page, Date.now() + 8000)
        flags = mobileNavigationFlags(observed.observations, pageUrl)
      } finally { session.disposeNetwork(); await session.page.context().close() }
      expect(flags).toHaveLength(1)
      await persistControlledNativeSource(source.id, flags!, {})
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'flow-mobile-menu-broken' } })
      expect(flag.verificationRule).toBe(MOBILE_NAVIGATION_RULE)
      for (const mode of ['missing', 'noop', 'removed', 'changed', 'blank', 'challenge', 'healthy'] as const) {
        mobileNavigationMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'mobile-navigation-fix:' + mode,
          changeSummary: 'Restore the original mobile navigation' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'mobile-navigation-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Mobile navigation verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 100 })
        const comparable = ['missing', 'noop', 'healthy'].includes(mode)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode).toMatchObject({
          outcome: mode === 'healthy' ? 'IMPROVED' : comparable ? 'UNCHANGED' : 'INCONCLUSIVE', comparable })
        expect(await prisma.auditExecutionTask.findMany({ where: { auditId: verified.verificationAuditId!, targetKey: { startsWith: 'task:' } }, select: { workKind: true, workInput: true } }), mode)
          .toEqual(expect.arrayContaining([expect.objectContaining({ workKind: 'flow', workInput: expect.objectContaining({ module: 'mobile-navigation' }) })]))
        expect(await prisma.auditExecutionTask.count({ where: { auditId: verified.verificationAuditId!, workKind: { in: ['browser', 'pagespeed', 'google', 'journeys'] } } }), mode).toBe(0)
        if (mode === 'healthy') expect(await getOwnedRun(owner, verified.runId)).toMatchObject({ result: 'CLEAR' })
        else expect((await getOwnedRun(owner, verified.runId))?.result, mode).not.toBe('CLEAR')
        if (mode === 'challenge') expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: verified.verificationAuditId!, targetKey: 'module:mobile-navigation' } })).toMatchObject({ status: 'FAILED' })
      }
      mobileNavigationMode = 'missing'; await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'mobile-navigation-recurrence' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, targetKey: 'task:discovery' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 25_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['google', 'pagespeed'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      // This Watch discovers the six original destinations too. Its completion
      // budget covers the complete seven-page native cohort.
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 90_000, interval: 100 })
      const collectedPages = await prisma.auditExecutionTask.findMany({ where: { auditId: recurrence.auditId!, workKind: 'browser' },
        select: { pageUrl: true, workInput: true, workState: true, workResult: true } })
      const expectedPages = [pageUrl, ...Array.from({ length: 6 }, (_, index) => origin + '/mobile-feature-' + index)]
      expect(collectedPages).toHaveLength(expectedPages.length * 2)
      expect([...new Set(collectedPages.map(task => task.pageUrl))].sort()).toEqual(expectedPages.sort())
      for (const url of expectedPages) {
        const captures = collectedPages.filter(task => task.pageUrl === url)
        expect(captures.map(task => taskInputSchema.parse(task.workInput).device).sort()).toEqual(['desktop', 'mobile'])
        for (const task of captures) {
          const device = taskInputSchema.parse(task.workInput).device
          expect(task.workState).toBe('COMPLETED')
          expect(readArtifact(task.workResult, 'browser').data).toMatchObject({ snapshot: {
            consoleCoverage: { pageUrl: url, [device!]: { complete: true, finalUrl: url,
              profile: captureProfileKey(device === 'mobile' ? MOBILE_CAPTURE_PROFILE : DESKTOP_CAPTURE_PROFILE) } },
          } })
        }
      }
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: flag.checkId }, include: { improvementOccurrence: true } })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(repeated).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: original.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
    } finally { mobileNavigationMode = 'missing'; await prisma.user.delete({ where: { id: owner } }); await resumeExternalQueues(); transport.mockRestore() }
  }, 180_000)

  it('verifies the collapsed missing-action Flag across its original journey types through the worker', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/journey-entry'
    const owner = 'journey-action-owner-' + suffix, siteId = 'journey-action-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Shared journey action fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume(); journeyMode = 'missing'; journeyCtaMode = 'missing'
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
        startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'journey-hidden-cta': 1 }, outcomes: [], verificationTarget: null } } })
      const findings = []
      for (const journeyType of ['first-visit', 'pricing-evaluation', 'signup'] as const) {
        const observed = await runJourneyTemplate(await getAuditBrowser(), { auditId: source.id, startUrl: pageUrl, journeyType,
          journeyPageOnly: true, expectedJourneyRoute: [], deadlineMs: Date.now() + 15_000 })
        findings.push(...observed.findings)
      }
      await persistControlledNativeSource(source.id, nativeJourneyFlags(findings), {})
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'journey-hidden-cta' } })
      expect(flag.evidenceTargets).toHaveLength(3)
      for (const mode of ['hidden', 'visible'] as const) {
        journeyCtaMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'journey-action-fix:' + mode, changeSummary: 'Show the primary action' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'journey-action-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Shared journey Flag verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 35_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode).toMatchObject({ outcome: mode === 'visible' ? 'IMPROVED' : 'UNCHANGED', comparable: true })
        expect(await getOwnedRun(owner, verified.runId)).toMatchObject({ result: mode === 'visible' ? 'CLEAR' : 'FLAG' })
      }
    } finally { journeyCtaMode = 'visible'; await prisma.user.delete({ where: { id: owner } }); transport.mockRestore() }
  }, 100_000)

  it.each([false, true])('independently observes every original signup route and retains earlier incomplete evidence across continuations (parser unavailable: %s)', async parserUnavailable => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/journey-cohort'
    const owner = 'journey-cohort-owner-' + suffix, siteId = 'journey-cohort-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Original signup routes', url: pageUrl, canonicalHost: 'example.com' } })
    const nativePost = ParserWorker.prototype.postMessage
    let crashes = 0
    const parserFault = parserUnavailable ? vi.spyOn(ParserWorker.prototype, 'postMessage').mockImplementation(function(this: ParserWorker, ...args: Parameters<ParserWorker['postMessage']>) {
      const input = args[0]
      if (input?.operation === 'metadata' && input.url === pageUrl) { crashes++; void this.terminate(); return }
      nativePost.apply(this, args)
    }) : undefined
    try {
      await getAuditTaskQueue('browser').resume()
      journeyCohortMode = 'missing'; journeySubmissions = 0
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING',
        startedAt: new Date(), isPublic: false, executionSpec: { version: 1, scope: 'SITE', targetUrl: pageUrl, environment: 'production',
          checks: { 'journey-signup-no-form': 1 }, outcomes: [], verificationTarget: null } } })
      const flags = []
      for (const [selector, label] of [['#first-route', 'Start free'], ['#second-route', 'Create account']]) {
        const observed = await runJourneyTemplate(await getAuditBrowser(), { auditId: source.id, startUrl: pageUrl,
          journeyType: 'signup', expectedJourneyRoute: [{ selector, label }], journeyPageOnly: true, deadlineMs: Date.now() + 20_000 })
        const native = nativeJourneyFlags(observed.findings).filter(flag => flag.checkId === 'journey-signup-no-form')
        expect(native).toHaveLength(1)
        flags.push(...native)
      }
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null })
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const original = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'journey-signup-no-form' }, include: { improvementOccurrence: true } })
      expect(original.evidenceTargets).toHaveLength(2)
      for (const mode of ['blocked-first', 'partial', 'healthy'] as const) {
        journeyCohortMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: original.id, userId: owner, idempotencyKey: 'journey-cohort-fix:' + mode,
          changeSummary: 'Restore both original signup destinations' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: original.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'journey-cohort-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Original signup routes were not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: verified.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode)
          .toMatchObject({ outcome: mode === 'healthy' ? 'IMPROVED' : mode === 'partial' ? 'UNCHANGED' : 'INCONCLUSIVE', comparable: mode !== 'blocked-first' })
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: verified.verificationAuditId!, workKind: 'journeys' } })
        expect(task, JSON.stringify({ mode, state: task.workState, error: task.workErrorCode, generation: task.workGeneration }))
          .toMatchObject({ workState: 'COMPLETED', workGeneration: 2 })
        if (parserUnavailable) {
          const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: verified.verificationAuditId!, targetKey: 'task:p0:browser' } })
          expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null, metadataFailure: { attempts: 2 } })
        }
        expect(await prisma.auditVerificationReceipt.count({ where: { auditId: verified.verificationAuditId!, targetKey: OBSERVATION_TARGET } })).toBe(2)
        if (mode === 'blocked-first') {
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: verified.verificationAuditId! } }))
            .toMatchObject({ reportCompleteness: 'PARTIAL', failedModules: expect.arrayContaining(['journey-evaluation']) })
          expect(hasRecordedRecoveryEvidence({ auditId: verified.verificationAuditId!, flag: original,
            executionSpec: (await prisma.audit.findUniqueOrThrow({ where: { id: verified.verificationAuditId! } })).executionSpec,
            executions: await prisma.auditVerifierExecution.findMany({ where: { auditId: verified.verificationAuditId! } }),
          })).toBe(false)
        }
        if (mode === 'partial') expect((await recordedPageEvidence(verified.verificationAuditId!))[0].flags)
          .toEqual(expect.arrayContaining([expect.objectContaining({ checkId: original.checkId })]))
        expect(journeySubmissions).toBe(0)
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: original.id } })
      journeyCohortMode = 'partial'
      await getAuditTaskQueue('browser').pause(); await pauseExternalQueues()
      const care = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'journey-cohort-care' })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: care.auditId!, workKind: 'journeys' } }))
        .not.toBeNull(), { timeout: 10_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: care.auditId!, workKind: { notIn: ['http', 'browser', 'journeys', 'finalize'] } },
        data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(care.auditId!)); await resumeExternalQueues(); await getAuditTaskQueue('browser').resume()
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: care.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 60_000, interval: 100 })
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: care.auditId!, checkId: original.checkId }, include: { improvementOccurrence: true } }))
        .toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
      expect(journeySubmissions).toBe(0)
      if (parserUnavailable) expect(crashes).toBeGreaterThanOrEqual(8)
    } finally {
      parserFault?.mockRestore()
      journeyCohortMode = 'missing'
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      await prisma.user.delete({ where: { id: owner } }); transport.mockRestore()
    }
  }, 120_000)

  it('verifies signup page conditions on the original journey through the worker and preserves recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/journey-entry'
    const owner = 'journey-condition-owner-' + suffix, siteId = 'journey-condition-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Public signup page fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      journeyMode = 'missing'; journeySubmissions = 0
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
        startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'journey-signup-no-form': 1 }, outcomes: [], verificationTarget: null } } })
      const observed = await runJourneyTemplate(await getAuditBrowser(), { auditId: source.id, startUrl: pageUrl, journeyType: 'signup', deadlineMs: Date.now() + 20_000 })
      expect(observed.findings.find(finding => finding.checkId === 'journey-signup-no-form')).toMatchObject({ verificationRule: JOURNEY_VERIFICATION_RULE, affectedPaths: [pageUrl] })
      await persistJourneyResult(source.id, observed, undefined, ['journey-signup-no-form'])
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'journey-signup-no-form' } })
      expect(flag).toMatchObject({ source: 'JOURNEY', pageUrl })
      for (const mode of ['missing', 'hidden', 'reranked', 'disabled', 'changed', 'blank', 'challenge', 'healthy'] as const) {
        journeyMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'journey-condition-fix:' + mode,
          changeSummary: 'Restore visible fields on the original signup route' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'journey-condition-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Journey condition verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 35_000, interval: 100 }).catch(async error => {
          const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: verified.verificationAuditId!, targetKey: { startsWith: 'task:' } },
            select: { targetKey: true, workState: true, workErrorCode: true } })
          throw new Error(JSON.stringify({ mode, tasks }), { cause: error })
        })
        const comparable = ['missing', 'hidden', 'reranked', 'healthy'].includes(mode)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode).toMatchObject({
          outcome: mode === 'healthy' ? 'IMPROVED' : comparable ? 'UNCHANGED' : 'INCONCLUSIVE', comparable })
        expect(await prisma.auditExecutionTask.count({ where: { auditId: verified.verificationAuditId!, workKind: 'journeys', workState: 'COMPLETED' } })).toBe(1)
        if (mode === 'reranked') {
          const route = await prisma.journeyStep.findFirstOrThrow({ where: { journeyReview: { auditId: verified.verificationAuditId!, journeyType: 'signup' }, stepNumber: 2 } })
          expect(route).toMatchObject({ url: origin + '/journey-signup', elementRef: '#signup-entry',
            actionDetail: { href: origin + '/journey-signup', text: 'Get started' } })
        }
        if (mode === 'healthy') expect(await getOwnedRun(owner, verified.runId)).toMatchObject({ result: 'CLEAR' })
        else expect((await getOwnedRun(owner, verified.runId))?.result, mode).not.toBe('CLEAR')
        if (mode === 'blank' || mode === 'challenge') expect(await prisma.flag.count({ where: { auditId: verified.verificationAuditId!, checkId: 'journey-signup-no-form' } }), mode).toBe(0)
        expect(journeySubmissions, mode).toBe(0)
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
      // Later findings on other pages must not evict this repaired route from
      // ordinary care. These stored fixtures exercise historical selection;
      // the recurrence below still needs an independent native observation.
      await prisma.flag.createMany({ data: Array.from({ length: 120 }, (_, index) => ({
        auditId: source.id, checkId: flag.checkId, pageUrl: origin + '/unrelated-journey-' + index,
        source: 'JOURNEY' as const, rubric: flag.rubric, severity: flag.severity, position: index + 1,
        problem: flag.problem, evidence: flag.evidence, whyItMatters: flag.whyItMatters, fix: flag.fix, confidence: flag.confidence,
        verificationRule: JOURNEY_VERIFICATION_RULE, evidenceTargets: [],
        createdAt: new Date(Date.now() + index),
      })) })
      journeyMode = 'missing'
      await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'journey-condition-recurrence' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, targetKey: 'task:discovery' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 25_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['google', 'pagespeed'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 55_000, interval: 100 })
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: flag.checkId }, include: { improvementOccurrence: true } })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(repeated).toMatchObject({ status: 'REGRESSED', pageUrl, improvementOccurrence: { improvementId: original.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.journeyFinding.count({ where: { journeyReview: { auditId: recurrence.auditId! }, checkId: flag.checkId, flagId: repeated.id } })).toBeGreaterThan(0)
    } finally { journeyMode = 'missing'; await prisma.user.delete({ where: { id: owner } }); await resumeExternalQueues(); transport.mockRestore() }
  }, 300_000)

  it('independently replays a recorded journey overlay even when current page classification changes', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/overlay-observation'
    const owner = 'journey-overlay-owner-' + suffix, siteId = 'journey-overlay-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Journey overlay fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      await getAuditTaskQueue('browser').resume()
      overlayMode = 'hover-primary'
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
        startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'overlay-blocks-nav': 1 }, outcomes: [], verificationTarget: null } } })
      const observed = await runJourneyTemplate(await getAuditBrowser(), { auditId: source.id, startUrl: pageUrl, journeyType: 'signup', deadlineMs: Date.now() + 20_000 })
      expect(observed.findings.some(finding => finding.checkId === 'overlay-blocks-nav' && finding.verificationRule === OVERLAY_VERIFICATION_RULE)).toBe(true)
      await persistJourneyResult(source.id, observed, undefined, ['overlay-blocks-nav'])
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'overlay-blocks-nav' } })
      expect(flag.source).toBe('JOURNEY')
      for (const mode of ['hover-primary', 'blank', 'healthy'] as const) {
        overlayMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'journey-overlay-fix:' + mode,
          changeSummary: 'Restore the originally blocked signup entry' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'journey-overlay-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Journey overlay verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 30_000, interval: 100 })
        const expected = mode === 'healthy' ? 'IMPROVED' : mode === 'blank' ? 'INCONCLUSIVE' : 'UNCHANGED'
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode).toMatchObject({ outcome: expected, comparable: mode !== 'blank' })
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: verified.verificationAuditId! } })
        expect(readExecutionSpec(audit.executionSpec)?.verificationScopes?.some(scope => scope.overlayPhases?.includes('journey_signup_nav'))).toBe(true)
        expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workKind: 'journeys', workState: 'COMPLETED' } })).toBe(1)
        if (mode === 'healthy') expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.verificationAuditId })
      }
    } finally { overlayMode = 'covered'; await prisma.user.delete({ where: { id: owner } }); transport.mockRestore() }
  }, 120_000)

  it('verifies original interaction overlay flags through the worker and preserves monitoring recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/overlay-observation'
    const owner = 'interaction-overlay-owner-' + suffix, siteId = 'interaction-overlay-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Interaction overlay fixture', url: pageUrl, canonicalHost: 'example.com' } })
    const originals: Array<Awaited<ReturnType<typeof prisma.flag.findFirstOrThrow>>> = []
    try {
      await getAuditTaskQueue('browser').resume()
      for (const mode of ['hover-primary', 'hover-navigation', 'hover-form'] as const) {
        overlayMode = mode
        const checkId = mode === 'hover-primary' ? 'overlay-blocks-cta' : mode === 'hover-navigation' ? 'overlay-blocks-nav' : 'overlay-blocks-form'
        const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
          startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
            checks: { [checkId]: 1 }, outcomes: [], verificationTarget: null } } })
        const session = await createAuditPage(await getAuditBrowser(), pageUrl, { profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true })
        let observed
        try {
          if (mode === 'hover-form') {
            const result = await probeFormValidation(session.page)
            observed = scopedOverlayResult('form', result.formOverlay, result.formLabel, result.formOverlayObservation)
          } else observed = runFlowChecks(await runFlowScan(session.page, source.id, pageUrl,
            { captureSteps: false, mode: mode === 'hover-primary' ? 'primary' : undefined, includeFormValidation: false }))
        } finally { session.disposeNetwork(); await session.page.context().close() }
        await persistControlledNativeSource(source.id, observed!.filter(flag => flag.checkId === checkId), { MESSAGE: null, EXPERIENCE: null, REACH: null })
        await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
        await materializeAttentionForAudit(source.id)
        const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId } })
        originals.push(flag)
        for (const phase of ['unchanged', 'blank', 'healthy'] as const) {
          overlayMode = phase === 'unchanged' ? mode : phase
          const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'interaction-overlay-fix:' + checkId + ':' + phase,
            changeSummary: 'Remove the cover that appears during the originally recorded interaction' })
          const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
            idempotencyKey: 'interaction-overlay-check:' + checkId + ':' + phase, source: 'MCP' })
          if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Interaction overlay verification was not admitted')
          await vi.waitFor(async () => {
            expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
          }, { timeout: 25_000, interval: 100 })
          const audit = await prisma.audit.findUniqueOrThrow({ where: { id: verified.verificationAuditId! } })
          const spec = readExecutionSpec(audit.executionSpec)!
          expect(spec.verificationScopes?.some(scope => scope.overlayPhases?.length), mode + ':' + phase).toBe(true)
          expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workKind: { in: ['google', 'pagespeed', 'overlays'] } } })).toBe(0)
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode + ':' + phase).toMatchObject({
            outcome: phase === 'healthy' ? 'IMPROVED' : phase === 'blank' ? 'INCONCLUSIVE' : 'UNCHANGED', comparable: phase !== 'blank' })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: phase === 'healthy' ? 'FIXED' : 'OPEN' })
          if (phase === 'healthy') expect(await getOwnedRun(owner, verified.runId)).toMatchObject({ result: 'CLEAR', completionState: 'FULL' })
        }
      }
      overlayMode = 'covered'
      await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'interaction-overlay-recurrence' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, targetKey: 'task:discovery' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 25_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['google', 'pagespeed'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 45_000, interval: 100 })
      for (const original of originals) {
        const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: original.checkId }, include: { improvementOccurrence: true } })
        const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: original.id } })
        expect(repeated).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId, kind: 'REGRESSED' } })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
        if (original.checkId === 'overlay-blocks-nav') {
          const contexts = Array.isArray(repeated.evidenceTargets) ? repeated.evidenceTargets.map(value => value && typeof value === 'object' && !Array.isArray(value) ? value.context : null) : []
          expect(contexts.some(context => typeof context === 'string' && context.includes(':page_load:nav:'))).toBe(true)
          expect(contexts.some(context => typeof context === 'string' && context.includes(':pricing_navigation:nav:'))).toBe(true)
          expect(contexts.some(context => typeof context === 'string' && context.includes(':journey_'))).toBe(true)
          expect(await prisma.journeyFinding.count({ where: { journeyReview: { auditId: recurrence.auditId! }, checkId: original.checkId, flagId: repeated.id } })).toBeGreaterThan(0)
        }
      }
    } finally { overlayMode = 'covered'; await prisma.user.delete({ where: { id: owner } }); await resumeExternalQueues(); transport.mockRestore() }
  }, 180_000)

  it('records covers that appear during original hover and form phases and independently rechecks the same condition', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/overlay-observation'
    try {
      const browser = await getAuditBrowser()
      for (const mode of ['hover-primary', 'hover-navigation', 'hover-form'] as const) {
        overlayMode = mode
        expect(runObservedOverlayChecks(await collectOverlayObservation(browser, pageUrl, { device: 'desktop', deadline: Date.now() + 15_000 }))).toEqual([])
        const session = await createAuditPage(browser, pageUrl, { profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true })
        let flags
        const started = Date.now()
        try {
          if (mode === 'hover-form') {
            const result = await probeFormValidation(session.page)
            flags = scopedOverlayResult('form', result.formOverlay, result.formLabel, result.formOverlayObservation)
          } else flags = runFlowChecks(await runFlowScan(session.page, 'overlay-phase-' + suffix, pageUrl,
            { captureSteps: false, mode: mode === 'hover-primary' ? 'primary' : undefined, includeFormValidation: false }))
        } finally { session.disposeNetwork(); await session.page.context().close() }
        const checkId = mode === 'hover-primary' ? 'overlay-blocks-cta' : mode === 'hover-navigation' ? 'overlay-blocks-nav' : 'overlay-blocks-form'
        const flag = flags!.find(flag => flag.checkId === checkId)!
        expect(flag, mode).toMatchObject({ verificationRule: OVERLAY_VERIFICATION_RULE })
        const phase = mode === 'hover-primary' ? 'primary_action' : mode === 'hover-navigation' ? 'pricing_navigation' : 'form_validation'
        expect(flag.evidenceTargets?.some(target => target.context?.includes(':' + phase + ':')), mode).toBe(true)
        expect(Date.now() - started, mode).toBeLessThan(7000)
        overlayMode = 'healthy'
        const current = await createAuditPage(browser, pageUrl, { profile: DESKTOP_CAPTURE_PROFILE, journeySafe: true })
        try {
          const expectedTargets = flag.evidenceTargets!.map(target => ({ kind: target.context!.split(':')[4] as 'nav' | 'cta' | 'form',
            selector: target.selector!, label: target.label, context: target.context! }))
          if (mode === 'hover-form') {
            const recorder = (await import('@/lib/audit/browser/overlay-interaction')).createOverlayInteractionRecorder(current.page, { expectedTargets })
            await probeFormValidation(current.page, { overlayRecorder: recorder, overlayOnly: true })
            expect(recorder.observations().filter(observation => observation.phase === phase).flatMap(overlayAssertions).every(assertion => assertion.passed && assertion.complete)).toBe(true)
          } else {
            const result = await runFlowScan(current.page, 'overlay-repair-' + suffix, pageUrl, { captureSteps: false,
              overlayOnly: true, expectedOverlayTargets: expectedTargets, mode: mode === 'hover-primary' ? 'primary' : undefined, includeFormValidation: false })
            expect(result.overlayObservations!.filter(observation => observation.phase === phase).flatMap(overlayAssertions).every(assertion => assertion.passed && assertion.complete)).toBe(true)
          }
        } finally { current.disposeNetwork(); await current.page.context().close() }
      }
    } finally { overlayMode = 'covered'; transport.mockRestore() }
  }, 90_000)

  it('observes persistent covers and original-control scope without clicking or submitting', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/overlay-observation'
    try {
      const browser = await getAuditBrowser()
      for (const device of ['desktop', 'mobile'] as const) {
        overlayMode = 'covered'
        const source = await collectOverlayObservation(browser, pageUrl, { device, deadline: Date.now() + 15_000 })
        expect(source.complete, device).toBe(true)
        const flags = runObservedOverlayChecks(source)
        expect(flags.map(flag => flag.checkId).sort(), device).toEqual(['overlay-blocks-cta', 'overlay-blocks-form', 'overlay-blocks-nav'])
        expect(flags.every(flag => flag.verificationRule === OVERLAY_VERIFICATION_RULE)).toBe(true)
        const expectedTargets = source.controls.map(({ kind, selector, label, context }) => ({ kind, selector, label, context }))
        for (const mode of ['healthy', 'transient', 'consent', 'hidden', 'blank', 'challenge'] as const) {
          overlayMode = mode
          const current = await collectOverlayObservation(browser, pageUrl, { device, expectedTargets, deadline: Date.now() + 15_000 })
          expect(runObservedOverlayChecks(current), mode + ':' + device).toEqual([])
          const assertions = overlayAssertions(current)
          if (['healthy', 'transient', 'consent'].includes(mode)) expect(assertions.every(assertion => assertion.passed && assertion.complete), mode + ':' + device).toBe(true)
          else expect(assertions.some(assertion => !assertion.passed && assertion.complete === false), mode + ':' + device).toBe(true)
        }
      }
      expect(requests.filter(request => request === 'POST /overlay-observation')).toEqual([])
    } finally { overlayMode = 'covered'; transport.mockRestore() }
  }, 90_000)

  it('independently verifies the original initial overlay cohort through missing evidence, device repair and recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/overlay-observation'
    const owner = 'overlay-owner-' + suffix, siteId = 'overlay-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Overlay repair fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      overlayMode = 'covered'
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
        startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'overlay-blocks-cta': 1 }, outcomes: [], verificationTarget: null } } })
      const observed = []
      for (const device of ['desktop', 'mobile'] as const) {
        const observation = await collectOverlayObservation(await getAuditBrowser(), pageUrl, { device, deadline: Date.now() + 15_000 })
        expect(observation, device + ' original overlay collection: ' + JSON.stringify(getBrowserDiagnostics()))
          .toMatchObject({ complete: true, restricted: false, contentVisible: true })
        const flags = runObservedOverlayChecks(observation).filter(flag => flag.checkId === 'overlay-blocks-cta')
        expect(flags, device + ' original covered CTA').toHaveLength(1)
        observed.push(...flags)
      }
      await persistControlledNativeSource(source.id, observed, { MESSAGE: null, EXPERIENCE: null, REACH: null })
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'overlay-blocks-cta' } })
      let resolution: string | null = null
      for (const mode of ['blank', 'hidden', 'challenge', 'desktop-healthy', 'healthy'] as const) {
        overlayMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'overlay-fix:' + mode,
          changeSummary: 'Remove the persistent cover from the originally observed controls on both devices' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'overlay-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Overlay repair verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verified.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 20_000, interval: 100 })
        const expected = mode === 'desktop-healthy' ? 'UNCHANGED' : mode === 'healthy' ? 'IMPROVED' : 'INCONCLUSIVE'
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode).toMatchObject({ outcome: expected,
          comparable: mode === 'desktop-healthy' || mode === 'healthy' })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } }), mode).toMatchObject({ status: mode === 'healthy' ? 'FIXED' : 'OPEN' })
        if (mode === 'healthy') {
          resolution = verified.verificationAuditId!
          expect(await getOwnedRun(owner, verified.runId)).toMatchObject({ result: 'CLEAR', completionState: 'FULL' })
          expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: resolution,
            targetKey: 'check:overlay-blocks-cta' } })).detail)).toMatchObject({ verdict: 'passed', source: 'rendered-dom' })
        }
      }
      overlayMode = 'covered'
      await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'overlay-recurrence' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, targetKey: 'task:discovery' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 20_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['google', 'pagespeed'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 40_000, interval: 100 })
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'overlay-blocks-cta' }, include: { improvementOccurrence: true } })
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(repeated).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: resolution })
      expect(await prisma.auditExecutionTask.count({ where: { auditId: recurrence.auditId!, workKind: 'overlays', workState: 'COMPLETED' } })).toBeGreaterThanOrEqual(2)
    } finally { overlayMode = 'covered'; await prisma.user.delete({ where: { id: owner } }); await resumeExternalQueues(); transport.mockRestore() }
  }, 120_000)

  it('observes native initial motion without duplicate, hidden or paused effects and honors startup-only preferences', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/motion-observation'
    try {
      for (const mode of ['refused-side-action', 'mixed', 'paused', 'hidden', 'intro', 'script-ignored', 'script-honored', 'transition-ignored', 'transition-honored'] as const) {
        motionMode = mode
        const measured = await captureScreenshots(pageUrl, 'motion-' + mode + '-' + suffix, undefined,
          { captureMedia: false, runFlow: false, deadline: Date.now() + 20_000 })
        const data = measured.captureMetrics!
        expect(data.motionComplete, mode).toBe(true)
        const failed = ['mixed', 'intro', 'script-ignored', 'transition-ignored'].includes(mode)
        expect(data.motionIgnoresReducedPreference, mode).toBe(failed)
        const flags = runInteractionChecks(data).filter(flag => flag.checkId === 'motion-ignores-reduced-preference')
        expect(flags.length, mode).toBe(failed ? 1 : 0)
        if (mode === 'refused-side-action') {
          expect(motionWriteRequests).toBe(0)
          expect(data.motionObservation).toMatchObject({
            before: { restricted: false, complete: true, contentVisible: true,
              targets: [expect.objectContaining({ family: 'css', selector: '#original' })] },
            after: { restricted: false, complete: true, contentVisible: true, targets: [] },
          })
        }
        if (failed) expect(flags[0]).toMatchObject({ verificationRule: MOTION_VERIFICATION_RULE,
          evidenceTargets: expect.arrayContaining([expect.objectContaining({ selector: '#original', source: 'measured', device: 'mobile' })]) })
        if (mode === 'mixed') expect(motionAssertions(data.motionObservation)[0].observed).toContain('3 moving elements under normal preference, 2 under reduced preference')
        if (mode === 'intro') expect(data.motionObservation!.after.targets.map(target => target.selector)).toContain('#original')
        if (mode === 'script-honored') {
          expect(data.motionObservation!.before.targets).toEqual([expect.objectContaining({ family: 'script', selector: '#original' })])
          expect(data.motionObservation!.after.targets).toEqual([])
        }
      }
    } finally { motionMode = 'ignored'; transport.mockRestore() }
  }, 90_000)

  it('retains native paired motion failures through unavailable layout metrics, independent repair and recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/motion-observation'
    const measure = nativeCaptureMetrics.measureMobileLayout
    let layoutUnavailable = true, layoutFaults = 0
    const fault = vi.spyOn(nativeCaptureMetrics, 'measureMobileLayout').mockImplementation(async (...args) => {
      if (layoutUnavailable && args[0].url() === pageUrl) { layoutFaults++; throw new Error('Controlled mobile layout measurement unavailable') }
      return measure(...args)
    })
    await getAuditTaskQueue('browser').resume()
    motionMode = 'ignored'
    const complete = (auditId: string) => vi.waitFor(async () => {
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId, workKind: 'finalize' } })).toMatchObject({ workState: 'COMPLETED' })
    }, { timeout: 60_000, interval: 100 })
    async function observe() {
      const spec = { version: 1 as const, engine: 'progressive-v1' as const, browserCollection: 'per-profile-v1' as const,
        scope: 'SITE' as const, targetUrl: pageUrl, environment: 'production', outcomes: [], verificationTarget: null,
        checks: { 'motion-ignores-reduced-preference': CHECK_REGISTRY['motion-ignores-reduced-preference'].version } }
      const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', startedAt: new Date(), includeAi: false, executionSpec: spec } })
      const graph = pageTaskPlan({ pageUrl, position: 0, primary: true, role: 'primary' }, spec)
        .filter(task => ['browser', 'motion', 'check'].includes(task.kind))
      await persistTaskPlan(audit.id, [...graph, { kind: 'finalize', key: 'finalize', scope: 'site',
        input: { pageUrl, position: 0, primary: true, role: 'primary' }, dependencies: graph.map(task => task.key) }])
      await dispatchReadyTasks(await reconcileTasks(audit.id)); await complete(audit.id)
      return audit.id
    }
    try {
      const sourceId = await observe()
      expect(layoutFaults).toBe(1)
      const mobile = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: sourceId, targetKey: 'task:p0:browser-mobile' } })
      expect(readArtifact(mobile.workResult, 'browser').data.snapshot).toMatchObject({ captureMetrics: null,
        motionWindow: { complete: true, contentVisible: false, targets: expect.arrayContaining([expect.objectContaining({ selector: '#original' })]) } })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: sourceId, checkId: 'motion-ignores-reduced-preference' } })
      expect(flag).toMatchObject({ verificationRule: MOTION_VERIFICATION_RULE,
        evidenceTargets: expect.arrayContaining([expect.objectContaining({ selector: '#original', device: 'mobile' })]) })
      expect(checkReceiptSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: sourceId, targetKey: 'module:interaction' } })).detail))
        .toMatchObject({ complete: false, passed: false })
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      layoutUnavailable = false; motionMode = 'honored'
      const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'partial-motion-fix',
        changeSummary: 'Honor reduced motion on the original effect' })
      const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        attemptId: fix.attemptId, idempotencyKey: 'partial-motion-check' })
      if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Partial-motion verification was not admitted')
      await complete(verified.verificationAuditId!)
      const verificationBrowsers = await prisma.auditExecutionTask.findMany({ where: { auditId: verified.verificationAuditId, workKind: 'browser' } })
      expect(verificationBrowsers.map(task => task.workInput)).toEqual([expect.objectContaining({ device: 'mobile' })])
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.verificationAuditId })
      layoutUnavailable = true; motionMode = 'ignored'
      const recurrenceId = await observe()
      expect(layoutFaults).toBe(2)
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: recurrenceId, checkId: 'motion-ignores-reduced-preference' }, include: { improvementOccurrence: true } }))
        .toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.verificationAuditId })
    } finally { fault.mockRestore(); motionMode = 'ignored'; transport.mockRestore() }
  }), 180_000)

  it('verifies the original reduced-motion cohort through padding, unavailable evidence, repair and monitoring recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/motion-observation'
    const owner = 'motion-owner-' + suffix, siteId = 'motion-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Motion repair fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      motionMode = 'ignored'
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
        startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'motion-ignores-reduced-preference': 1 }, outcomes: [], verificationTarget: null } } })
      const measured = await captureScreenshots(pageUrl, source.id, undefined, { captureMedia: false, runFlow: false, deadline: Date.now() + 20_000 })
      const flags = runInteractionChecks(measured.captureMetrics).filter(flag => flag.checkId === 'motion-ignores-reduced-preference')
      expect(flags).toHaveLength(1)
      await persistControlledNativeSource(source.id, flags.map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null })
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'motion-ignores-reduced-preference' } })
      let resolution: string | null = null
      for (const mode of ['padding', 'blank', 'challenge', 'honored'] as const) {
        motionMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'motion-fix:' + mode,
          changeSummary: 'Honor reduced motion on the originally observed animation' })
        const verification = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'motion-check:' + mode, source: 'MCP' })
        if (!verification.ok || !('verificationAuditId' in verification)) throw new Error('Motion verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: verification.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 25_000, interval: 100 })
        const expected = mode === 'padding' ? 'UNCHANGED' : mode === 'honored' ? 'IMPROVED' : 'INCONCLUSIVE'
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode)
          .toMatchObject({ outcome: expected, comparable: mode === 'padding' || mode === 'honored' })
        if (mode === 'padding') {
          const motion = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: verification.verificationAuditId!, workKind: 'motion' } })
          expect(motion.workState).toBe('COMPLETED')
          expect(motionAssertions(readArtifact(motion.workResult, 'motion').data)[0].passed).toBe(true)
        }
        if (mode === 'honored') {
          resolution = verification.verificationAuditId!
          expect(await getOwnedRun(owner, verification.runId)).toMatchObject({ result: 'CLEAR', completionState: 'FULL' })
          expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: resolution,
            targetKey: 'check:' + flag.checkId } })).detail)).toMatchObject({ verdict: 'passed', source: 'rendered-dom' })
        }
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } }), mode).toMatchObject({ status: mode === 'honored' ? 'FIXED' : 'OPEN' })
      }
      motionMode = 'ignored'
      await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'motion-recurrence' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, targetKey: 'task:discovery' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 20_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['google', 'pagespeed'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 35_000, interval: 100 })
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: flag.checkId }, include: { improvementOccurrence: true } })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(repeated).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: original.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: resolution })
    } finally { motionMode = 'ignored'; await prisma.user.delete({ where: { id: owner } }); await resumeExternalQueues(); transport.mockRestore() }
  }, 120_000)

  it('retains native desktop loading failure through mobile refusal, independent repair and recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/loading-observation'
    await getAuditTaskQueue('browser').resume()
    loadingUiMode = 'mobile-unavailable'; loadingUiClearMs = 5200
    const complete = (auditId: string) => vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } }))
      .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 60_000, interval: 100 }).catch(async cause => {
        const audit = await prisma.audit.findUnique({ where: { id: auditId }, select: { status: true, failureCode: true, failedModules: true } })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId }, select: { targetKey: true, workState: true, workErrorCode: true } })
        throw new Error('Native loading observation unfinished: ' + JSON.stringify({ audit, tasks }), { cause })
      })
    async function observe() {
      const spec = { version: 1 as const, engine: 'progressive-v1' as const, browserCollection: 'per-profile-v1' as const,
        scope: 'SITE' as const, targetUrl: pageUrl, environment: 'production', outcomes: [], verificationTarget: null,
        checks: { 'loading-state-slow': CHECK_REGISTRY['loading-state-slow'].version } }
      const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', startedAt: new Date(), includeAi: false, executionSpec: spec } })
      const graph = pageTaskPlan({ pageUrl, position: 0, primary: true, role: 'primary' }, spec)
        .filter(task => ['browser', 'check'].includes(task.kind))
      await persistTaskPlan(audit.id, [...graph, { kind: 'finalize', key: 'finalize', scope: 'site',
        input: { pageUrl, position: 0, primary: true, role: 'primary' }, dependencies: graph.map(task => task.key) }])
      await dispatchReadyTasks(await reconcileTasks(audit.id)); await complete(audit.id)
      return audit.id
    }
    try {
      const sourceId = await observe()
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: sourceId, checkId: 'loading-state-slow' } })
      expect(flag.evidenceTargets).toMatchObject([{ device: 'desktop' }])
      expect(flag.evidenceTargets).toHaveLength(1)
      const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect((await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: sourceId, targetKey: 'task:p0:browser-mobile' } })).workResult)
        .toMatchObject({ data: { snapshot: { captureMetrics: null } } })
      expect(checkReceiptSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: sourceId, targetKey: 'module:interaction' } })).detail))
        .toMatchObject({ complete: false, passed: false })
      for (const reloadMs of [900, 4200]) {
        loadingUiReloadMs = reloadMs
        const interrupted = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'desktop-loading-reload-fix:' + reloadMs,
          changeSummary: 'Replace the document while the original loader is visible' })
        const reloaded = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId, attemptId: interrupted.attemptId,
          idempotencyKey: 'desktop-loading-reload-check:' + reloadMs })
        if (!reloaded.ok || !('verificationAuditId' in reloaded)) throw new Error('Reloaded loading verification was not admitted')
        const auditId = reloaded.verificationAuditId!
        await complete(auditId)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: interrupted.attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        expect(await prisma.flag.count({ where: { auditId, checkId: flag.checkId } })).toBe(0)
        expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId, targetKey: 'check:' + flag.checkId } })).toBeNull()
        const receipt = checkReceiptSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId, targetKey: 'module:interaction' } })).detail)
        expect(receipt.assertions).toContainEqual(expect.objectContaining({ key: 'loading-delay', passed: false, complete: false,
          observed: 'The desktop page changed documents or routes during the loading observation.' }))
      }
      loadingUiReloadMs = undefined
      loadingUiClearMs = 500
      const fixed = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'desktop-only-loading-fix',
        changeSummary: 'Restore the recorded desktop loading condition' })
      const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        attemptId: fixed.attemptId, idempotencyKey: 'desktop-only-loading-check' })
      if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Desktop loading verification was not admitted')
      await complete(verified.verificationAuditId!)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fixed.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.verificationAuditId })
      loadingUiClearMs = 5200
      const recurrenceId = await observe()
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: recurrenceId, checkId: 'loading-state-slow' }, include: { improvementOccurrence: true } }))
        .toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: occurrence.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.verificationAuditId })
    } finally { loadingUiMode = 'page'; loadingUiClearMs = 1000; loadingUiReloadMs = undefined; transport.mockRestore() }
  }), 180_000)

  it('verifies loading failures, retains advisory uncertainty and reopens recovered incidents on recurrence', async () => {
    releaseResources()
    const started = performance.now()
    const phase = (name: string) => process.stdout.write(`Native loading cohort: ${name} after ${Math.round(performance.now() - started)}ms\n`)
    const transport = fixtureTransport(), pageUrl = origin + '/loading-observation'
    const owner = 'loading-owner-' + suffix, siteId = 'loading-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Loading repair fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      const sources: Array<Awaited<ReturnType<typeof prisma.flag.findFirstOrThrow>>> = []
      for (const clearMs of [5200, null]) {
        loadingUiClearMs = clearMs
        const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING', isPublic: false,
          startedAt: new Date(), executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
            checks: { 'loading-state-slow': 1, 'loading-indicator-stuck': 1, 'mobile-load-delay-content': 2 }, outcomes: [], verificationTarget: null } } })
        const measured = await captureScreenshots(pageUrl, source.id, undefined, { captureMedia: false, runFlow: false, deadline: Date.now() + 40_000 })
        const flags = [...runInteractionChecks(measured.captureMetrics), ...runMobileUXQualityChecks(measured.captureMetrics)]
          .filter(flag => ['loading-state-slow', 'loading-indicator-stuck', 'mobile-load-delay-content'].includes(flag.checkId))
        expect(flags.map(flag => flag.checkId).sort()).toEqual(clearMs === null ? ['loading-indicator-stuck'] : ['loading-state-slow', 'mobile-load-delay-content'])
        await persistControlledNativeSource(source.id, flags.map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null })
        await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
        await materializeAttentionForAudit(source.id)
        sources.push(...await prisma.flag.findMany({ where: { auditId: source.id } }))
      }
      const delay = sources.find(flag => flag.checkId === 'loading-state-slow')!
      phase('source observations committed')
      async function verify(flag: typeof delay, phase: string) {
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'loading-fix:' + flag.checkId + ':' + phase,
          changeSummary: 'Restore promptly visible page content under the recorded loading conditions' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner, attemptId: fix.attemptId,
          idempotencyKey: 'loading-check:' + flag.checkId + ':' + phase, source: 'MCP' })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Loading repair verification was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 20_000, interval: 100 })
        return { run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      loadingUiMode = 'blank'
      expect((await verify(delay, 'blank')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: delay.id } })).toMatchObject({ status: 'OPEN' })
      loadingUiMode = 'page'; loadingUiClearMs = 5200; loadingUiDesktopMs = 1000
      expect((await verify(delay, 'partial')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      loadingUiMode = 'challenge'
      expect((await verify(delay, 'challenge')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      phase('unavailable and unchanged comparisons retained')
      loadingUiMode = 'page'; loadingUiClearMs = 1000; loadingUiDesktopMs = undefined
      for (const flag of sources) {
        loadingUiMode = flag.checkId === 'loading-state-slow' ? 'page' : 'desktop-challenge'
        const verified = await verify(flag, 'healthy')
        const advisory = flag.checkId === 'mobile-load-delay-content'
        const diagnostics = verified.attempt.outcome === (advisory ? 'INCONCLUSIVE' : 'IMPROVED') ? [] : await prisma.auditExecutionTask.findMany({
          where: { auditId: verified.run.verificationAuditId!, OR: [{ targetKey: { startsWith: 'check:' } }, { targetKey: { startsWith: 'module:' } }, { workKind: 'check' }] },
          select: { targetKey: true, detail: true, workState: true, workErrorCode: true, workResult: true },
        })
        expect(verified.attempt, JSON.stringify({ checkId: flag.checkId, originalTargets: flag.evidenceTargets, diagnostics }))
          .toMatchObject({ outcome: advisory ? 'INCONCLUSIVE' : 'IMPROVED', comparable: !advisory })
        if (advisory) {
          // A measured advisory clearance cannot certify the original incident.
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
          expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: verified.run.verificationAuditId!, targetKey: 'check:' + flag.checkId } })).toBeNull()
          expect(await getOwnedRun(owner, verified.run.runId)).toMatchObject({ result: 'COULD_NOT_VERIFY', completionState: 'PARTIAL' })
          continue
        }
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verified.run.verificationAuditId })
        expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verified.run.verificationAuditId!,
          targetKey: 'check:' + flag.checkId } })).detail)).toMatchObject({ verdict: 'passed', source: 'rendered-dom' })
        expect(await getOwnedRun(owner, verified.run.runId)).toMatchObject({ result: 'CLEAR', completionState: 'FULL' })
      }
      phase('independent repairs and advisory outcomes committed')
      for (const clearMs of [5200, null]) {
        loadingUiMode = 'page'
        loadingUiClearMs = clearMs
        await pauseExternalQueues()
        const run = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'loading-recurrence:' + clearMs })
        await vi.waitFor(async () => {
          expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: run.auditId!, targetKey: 'task:discovery' } })).toMatchObject({ workState: 'COMPLETED' })
        }, { timeout: clearMs === null ? 25_000 : 15_000, interval: 100 }).catch(async error => {
          const pending = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, workKind: { not: null }, workState: { not: 'COMPLETED' } },
            select: { targetKey: true, workKind: true, workState: true, workErrorCode: true, workAttempts: true } })
          throw new Error('Loading recurrence discovery unfinished: ' + JSON.stringify(pending), { cause: error })
        })
        await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!, workKind: { in: ['google', 'pagespeed'] } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(run.auditId!)); await resumeExternalQueues()
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 35_000, interval: 100 })
        const repeated = await prisma.flag.findMany({ where: { auditId: run.auditId!, checkId: { in: sources.map(flag => flag.checkId!) } }, include: { improvementOccurrence: true } })
        expect(repeated.map(flag => flag.checkId).sort()).toEqual(clearMs === null ? ['loading-indicator-stuck'] : ['loading-state-slow', 'mobile-load-delay-content'])
        for (const flag of repeated) {
          const original = sources.find(source => source.checkId === flag.checkId)!
          const occurrence = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: original.id } })
          const advisory = flag.checkId === 'mobile-load-delay-content'
          expect(flag.status).toBe(advisory ? 'OPEN' : 'REGRESSED')
          expect(flag.improvementOccurrence).toMatchObject({ improvementId: occurrence.improvementId, kind: advisory ? 'OBSERVED' : 'REGRESSED' })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject(advisory
            ? { status: 'OPEN', resolvedInId: null } : { status: 'FIXED', resolvedInId: expect.any(String) })
        }
        phase('recurrence committed for ' + (clearMs === null ? 'persistent loading' : 'delayed clearance'))
      }
    } finally {
      loadingUiMode = 'page'; loadingUiClearMs = 1000; loadingUiDesktopMs = undefined
      await prisma.user.delete({ where: { id: owner } }); await resumeExternalQueues(); transport.mockRestore()
    }
  }, 240_000)

  it('observes every retained slow action across native batches and preserves repair and recurrence evidence', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/slow-cohort'
    const owner = 'slow-cohort-owner-' + suffix, siteId = 'slow-cohort-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Original slow controls', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      slowCohortMode = 'all'
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl,
        status: 'CAPTURING', startedAt: new Date(), isPublic: false, executionSpec: { version: 1, targetUrl: pageUrl,
          environment: 'production', scope: 'SITE', checks: { 'slow-3g-cta-delayed': 1 }, outcomes: [], verificationTarget: null } } })
      const controls = Array.from({ length: 21 }, (_, i) => ({ selector: '#cohort-' + i, label: 'Get started ' + i,
        context: JSON.stringify({ profile: SLOW_REPLAY_PROFILE, pageUrl, href: null }) }))
      const native: ReturnType<typeof runSlowReplayChecks> = []
      for (const batch of [controls.slice(0, 20), controls.slice(20)]) {
        const observed = await runSlowReplay(await getAuditBrowser(), source.id, pageUrl,
          { expectedActions: batch, deadline: Date.now() + 20_000 })
        expect(observed).toMatchObject({ navigationComplete: true, complete: true })
        native.push(...runSlowReplayChecks(observed).map(flag => ({ ...flag, pageUrl })))
      }
      await persistControlledNativeSource(source.id, native, { MESSAGE: null, EXPERIENCE: null, REACH: null })
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'slow-3g-cta-delayed' }, include: { improvementOccurrence: true } })
      expect(flag.evidenceTargets).toHaveLength(21)
      for (const mode of ['last', 'first', 'healthy'] as const) {
        slowCohortMode = mode
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner, idempotencyKey: 'slow-cohort-fix:' + mode,
          changeSummary: 'Restore timely visibility of every original control' })
        const verified = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner,
          attemptId: fix.attemptId, idempotencyKey: 'slow-cohort-check:' + mode, source: 'MCP' })
        if (!verified.ok || !('verificationAuditId' in verified)) throw new Error('Slow cohort verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: verified.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 35_000, interval: 100 })
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: verified.verificationAuditId!, workKind: 'slow-replay' } })
        expect(task, JSON.stringify({ mode, state: task.workState, error: task.workErrorCode, generation: task.workGeneration }))
          .toMatchObject({ workState: 'COMPLETED', workGeneration: 2 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }), mode)
          .toMatchObject({ outcome: mode === 'healthy' ? 'IMPROVED' : 'UNCHANGED', comparable: true })
        const observations = await prisma.auditVerificationReceipt.findMany({ where: { auditId: verified.verificationAuditId!, targetKey: OBSERVATION_TARGET } })
        expect(observations).toHaveLength(2)
        const observed = observations.flatMap(row => slowReplayResultSchema.parse(readArtifact(row.detail, 'slow-replay').data.result).actions ?? [])
        expect(new Set(observed.map(action => action.label)).size).toBe(21)
        if (mode !== 'healthy') {
          expect((await recordedPageEvidence(verified.verificationAuditId!))[0].flags).toEqual(expect.arrayContaining([
            expect.objectContaining({ checkId: flag.checkId, evidenceTargets: expect.arrayContaining([
              expect.objectContaining({ label: 'Get started ' + (mode === 'first' ? 0 : 20) }),
            ]) }),
          ]))
        }
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
      slowCohortMode = 'last'
      await getAuditTaskQueue('browser').pause(); await pauseExternalQueues()
      const care = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'slow-cohort-care' })
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: care.auditId!, workKind: 'slow-replay' } }))
        .not.toBeNull(), { timeout: 10_000, interval: 100 })
      // This bounded care fixture proves slow-action continuity. Other methods
      // are explicitly unavailable, rather than presented as full Site coverage.
      await prisma.auditExecutionTask.updateMany({ where: { auditId: care.auditId!, workKind: { notIn: ['http', 'browser', 'slow-replay', 'finalize'] } },
        data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(care.auditId!)); await resumeExternalQueues(); await getAuditTaskQueue('browser').resume()
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: care.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date), reportCompleteness: 'PARTIAL' }), { timeout: 45_000, interval: 100 })
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: care.auditId!, checkId: flag.checkId }, include: { improvementOccurrence: true } }))
        .toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: flag.improvementOccurrence!.improvementId, kind: 'REGRESSED' } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
    } finally {
      slowCohortMode = 'all'
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      await prisma.user.delete({ where: { id: owner } }); transport.mockRestore()
    }
  }, 180_000)

  it('collects faithful slow connection timing and independently verifies text and action repairs through the worker', async () => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/slow-entry'
    const owner = 'slow-replay-owner-' + suffix, siteId = 'slow-replay-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Slow connection fixture', url: pageUrl, canonicalHost: 'example.com' } })
    try {
      await getAuditTaskQueue('browser').resume()
      slowReplayMode = 'delayed'
      slowReplayEntryPopulated = true
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'CAPTURING',
        isPublic: false, startedAt: new Date(), reportCompleteness: 'PARTIAL', executionSpec: {
          version: 1, engine: 'progressive-v1', targetUrl: pageUrl, environment: 'production', scope: 'SITE',
          checks: { 'slow-3g-blank-screen': 1, 'slow-3g-cta-delayed': 1 }, outcomes: [], verificationTarget: null,
        } } })
      const observation = await runSlowReplay(await getAuditBrowser(), source.id, pageUrl, { deadline: Date.now() + 20_000, pageKey: 'source' })
      await prisma.audit.update({ where: { id: source.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
      expect(observation).toMatchObject({ navigationComplete: true, complete: true })
      expect(observation.scope).toMatchObject({ pageUrl, finalUrl: origin + '/slow-visibility', access: 'public' })
      expect(observation.captures?.map(capture => capture.targetMs)).toEqual([2000, 5000, 8000])
      expect(observation.captures?.every(capture => capture.startedAtMs >= capture.targetMs && capture.startedAtMs < capture.targetMs + 2000)).toBe(true)
      const findings = runSlowReplayChecks(observation)
      expect(findings.map(flag => flag.checkId).sort()).toEqual(['slow-3g-blank-screen', 'slow-3g-cta-delayed'])
      expect(observation.timeToContentMs).toBeGreaterThan(5000)
      expect(observation.actions).toEqual([expect.objectContaining({ selector: '#action', label: 'Get started', timeToVisibleMs: expect.any(Number) })])
      await persistControlledNativeSource(source.id, findings.map(flag => ({ ...flag, pageUrl })), { MESSAGE: null, EXPERIENCE: null, REACH: null })
      await materializeAttentionForAudit(source.id)
      const flags = await prisma.flag.findMany({ where: { auditId: source.id }, include: { improvementOccurrence: true } })
      const contentFlag = flags.find(flag => flag.checkId === 'slow-3g-blank-screen')!
      const stillDelayed = await recordSiteFlagFix({ siteId, flagId: contentFlag.id, userId: owner,
        idempotencyKey: 'slow-replay-entry-content-fix', changeSummary: 'Show information on the introductory page' })
      const entryOnly = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: contentFlag.id, userId: owner,
        attemptId: stillDelayed.attemptId, idempotencyKey: 'slow-replay-entry-content-check', source: 'MCP' })
      if (!entryOnly.ok || !('verificationAuditId' in entryOnly)) throw new Error('Slow destination verification was not admitted')
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: entryOnly.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: stillDelayed.attemptId } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: contentFlag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      slowReplayMode = 'challenge'
      const attempted = await recordSiteFlagFix({ siteId, flagId: flags[0].id, userId: owner,
        idempotencyKey: 'slow-replay-gap-fix', changeSummary: 'Restore timely mobile content' })
      const gap = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flags[0].id, userId: owner,
        attemptId: attempted.attemptId, idempotencyKey: 'slow-replay-gap-check', source: 'MCP' })
      if (!gap.ok || !('verificationAuditId' in gap)) throw new Error('Slow visibility gap check was not admitted')
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: gap.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempted.attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flags[0].id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: gap.verificationAuditId!, targetKey: 'module:slow-replay' } }))
        .toMatchObject({ status: 'COMPLETED', detail: expect.objectContaining({ module: 'slow-replay', passed: false, complete: false,
          limitation: 'The slow connection page was not collected. Timing remains unknown.' }) })
      slowReplayMode = 'healthy'
      await persistProjectScanAccess(siteId, owner, { headers: { 'X-Slow-Fixture': 'PRIVATE_SLOW_ACCESS' } })
      for (const flag of flags) {
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner,
          idempotencyKey: 'slow-replay-access-fix:' + flag.checkId, changeSummary: 'Check the original mobile page conditions' })
        const changed = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner,
          attemptId: fix.attemptId, idempotencyKey: 'slow-replay-access-check:' + flag.checkId, source: 'MCP' })
        if (!changed.ok || !('verificationAuditId' in changed)) throw new Error('Slow visibility access check was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: changed.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: changed.verificationAuditId!, workKind: 'slow-replay' } })
        expect(readArtifact(task.workResult, 'slow-replay').data.result).toMatchObject({ scope: { access: expect.stringMatching(/^credentialed:[a-f0-9]{64}$/) } })
        expect(JSON.stringify(task.workResult)).not.toContain('PRIVATE_SLOW_ACCESS')
      }
      await persistProjectScanAccess(siteId, owner, null)
      slowReplayMode = 'competing'
      const action = flags.find(flag => flag.checkId === 'slow-3g-cta-delayed')!
      const competingFix = await recordSiteFlagFix({ siteId, flagId: action.id, userId: owner,
        idempotencyKey: 'slow-replay-competing-fix', changeSummary: 'Check the original delayed action' })
      const competing = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: action.id, userId: owner,
        attemptId: competingFix.attemptId, idempotencyKey: 'slow-replay-competing-check', source: 'MCP' })
      if (!competing.ok || !('verificationAuditId' in competing)) throw new Error('Original action comparison was not admitted')
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: competing.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      const competingAttempt = await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: competingFix.attemptId } })
      const competingTask = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: competing.verificationAuditId!, workKind: 'slow-replay' } })
      const competingObservation = slowReplayResultSchema.parse(readArtifact(competingTask.workResult, 'slow-replay').data.result)
      expect(competingAttempt, JSON.stringify({ actions: competingObservation.actions, captures: competingObservation.captures,
        observedForMs: competingObservation.observedForMs, scope: competingObservation.scope, targets: action.evidenceTargets }))
        .toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      const competingFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: competing.verificationAuditId!, checkId: action.checkId } })
      slowReplayMode = 'healthy'
      for (const flag of flags) {
        const fix = await recordSiteFlagFix({ siteId, flagId: flag.id, userId: owner,
          idempotencyKey: 'slow-replay-fix:' + flag.checkId, changeSummary: 'Render the original mobile content and action promptly' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, flagId: flag.id, userId: owner,
          attemptId: fix.attemptId, idempotencyKey: 'slow-replay-check:' + flag.checkId, source: 'MCP' })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Slow visibility repair was not admitted')
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: run.verificationAuditId!, workKind: 'slow-replay' } })
        expect((await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, workKind: { not: null } },
          select: { workKind: true } })).map(row => row.workKind).sort()).toEqual(['finalize', 'slow-replay'])
        const repairedObservation = slowReplayResultSchema.parse(readArtifact(task.workResult, 'slow-replay').data.result)
        expect(repairedObservation).toMatchObject({ navigationComplete: true, complete: true })
        if (flag.checkId === 'slow-3g-cta-delayed') expect(repairedObservation.actions).toEqual(expect.arrayContaining([
          expect.objectContaining({ selector: '#renamed', label: 'Get started', timeToVisibleMs: expect.any(Number) }),
        ]))
        expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: {
          auditId: run.verificationAuditId!, targetKey: 'check:' + flag.checkId,
        } })).detail)).toMatchObject({ comparable: true, verdict: 'passed', source: 'rendered-dom' })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: run.verificationAuditId })
        expect(await getOwnedRun(owner, run.runId)).toMatchObject({ result: 'CLEAR', completionState: 'FULL' })
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: competingFlag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
      expect(await loadSiteFlags((await loadSiteRecord(siteId))!)).toEqual([])
      for (const recurrenceMode of ['competing', 'delayed'] as const) {
        slowReplayMode = recurrenceMode
        await pauseExternalQueues()
        const recurrence = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], scope: 'SITE', source: 'WATCH', idempotencyKey: 'slow-replay-recurrence:' + recurrenceMode })
        await vi.waitFor(async () => {
          expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, targetKey: 'task:discovery' } })).toMatchObject({ workState: 'COMPLETED' })
        }, { timeout: 10_000, interval: 100 }).catch(async error => {
          const pending = await prisma.auditExecutionTask.findMany({ where: { auditId: recurrence.auditId!, workState: { not: 'COMPLETED' }, workKind: { not: null } },
            select: { targetKey: true, workKind: true, workState: true, workErrorCode: true, workAttempts: true } })
          throw new Error('Slow connection discovery unfinished: ' + JSON.stringify(pending), { cause: error })
        })
        await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['pagespeed', 'google'] } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
        await vi.waitFor(async () => {
          const slow = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: recurrence.auditId!, workKind: 'slow-replay', pageUrl } })
          expect(slow.workState).toBe('COMPLETED')
          const result = slowReplayResultSchema.parse(readArtifact(slow.workResult, 'slow-replay').data.result)
          expect(result.actions).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Get started' })]))
        }, { timeout: 30_000, interval: 100 })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 55_000, interval: 100 }).catch(async error => {
          const pending = await prisma.auditExecutionTask.findMany({ where: { auditId: recurrence.auditId!, workState: { not: 'COMPLETED' }, workKind: { not: null } },
            select: { targetKey: true, workKind: true, workState: true, workErrorCode: true, workAttempts: true } })
          throw new Error('Slow connection recurrence unfinished: ' + JSON.stringify(pending), { cause: error })
        })
        for (const original of flags) {
          if (recurrenceMode === 'competing' && original.checkId === 'slow-3g-blank-screen') {
            expect(await prisma.flag.count({ where: { auditId: recurrence.auditId!, checkId: original.checkId } })).toBe(0)
            continue
          }
          const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: original.checkId }, include: { improvementOccurrence: true } })
          const ongoing = recurrenceMode === 'delayed' && original.checkId === 'slow-3g-cta-delayed'
          expect(repeated.status, recurrenceMode + ':' + original.checkId).toBe(ongoing ? 'OPEN' : 'REGRESSED')
          expect(repeated.improvementOccurrence).toMatchObject({ improvementId: original.improvementOccurrence!.improvementId, kind: ongoing ? 'OBSERVED' : 'REGRESSED' })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'FIXED', resolvedInId: expect.any(String) })
        }
      }
    } finally {
      slowReplayMode = 'delayed'
      slowReplayEntryPopulated = false
      await prisma.user.delete({ where: { id: owner } })
      await resumeExternalQueues()
      transport.mockRestore()
    }
  }, 180_000)

  it('runs independent visitor checks through the worker and records the outcome without a speed request', async () => withNativeScenario(async ({ projectId, userId }) => {
    await getAuditTaskQueue('crux').resume()
    const pageUrl = origin + '/performance-fixture?view=detail#details'
    const forwarded = globalThis.fetch
    const providerRequests: unknown[] = []
    let mode: 'measured' | 'quota' | 'protected' = 'measured'
    const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (String(input) !== 'https://chromeuxreport.googleapis.com/v1/records:queryRecord') return forwarded(input, options)
      providerRequests.push(JSON.parse(String(options?.body)))
      expect(new Headers(options?.headers).get('x-goog-api-key')).toBe('local-crux-fixture')
      if (mode === 'quota') return new Response(null, { status: 429 })
      return Response.json({ record: { key: { formFactor: 'PHONE', url: origin + '/performance-fixture' },
        metrics: { interaction_to_next_paint: { percentiles: { p75: 650 } } },
        collectionPeriod: { firstDate: { year: 2026, month: 10, day: 6 }, lastDate: { year: 2026, month: 11, day: 2 } } } })
    })
    vi.stubEnv('CRUX_API_KEY', 'local-crux-fixture')
    try {
      for (const scenario of ['measured', 'quota', 'protected'] as const) {
        mode = scenario
        const spec = { version: 1 as const, engine: 'progressive-v1' as const, scope: 'DIAGNOSTIC' as const,
          fieldCollection: 'crux-v1' as const, targetUrl: pageUrl, environment: 'production', outcomes: [], checks: { 'inp-critical': 1 },
          verificationTarget: { kind: 'DIAGNOSTIC' as const, pageUrl, checkId: 'inp-critical', parentAuditId: 'source', attemptId: 'attempt' },
          ...(scenario === 'protected' ? { scanAccess: { kind: 'explicit' as const, origin } } : {}) }
        const graph = initialTaskPlan(spec)
        expect(graph.map(task => task.kind).sort()).toEqual(['check', 'crux', 'finalize'])
        const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', executionSpec: spec } })
        await persistTaskPlan(audit.id, graph)
        await dispatchReadyTasks(await reconcileTasks(audit.id))
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: audit.id } }))
          .toMatchObject({ status: 'COMPLETED' }), { timeout: 20_000, interval: 100 })
        const collected = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'crux' } })
        expect(readArtifact(collected.workResult, 'crux').data).toMatchObject({ requests: scenario === 'protected' ? 0 : 1,
          status: scenario === 'protected' ? 'not_eligible' : scenario })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: audit.id, targetKey: 'module:performance' } })
        expect(receipt.detail).toMatchObject({ execution: { source: 'crux', auditId: audit.id }, assertions: [expect.objectContaining({
          key: 'inp', complete: scenario === 'measured', passed: false, disposition: 'observed',
        })] })
      }
      expect(providerRequests).toEqual([0, 1].map(() => ({ url: origin + '/performance-fixture', formFactor: 'PHONE', metrics: ['interaction_to_next_paint'] })))
    } finally { provider.mockRestore(); vi.unstubAllEnvs() }
  }), 60_000)

  it.each([false, true])('keeps foreign field metrics out of worker findings without using rolling INP as immediate repair proof (malformed unrelated audit: %s)', async malformed => {
    await resumeExternalQueues()
    const transport = fixtureTransport(), pageUrl = origin + '/performance-fixture'
    const fieldOwner = userId + '-field-scope', fieldSite = projectId + '-field-scope'
    await prisma.user.create({ data: { id: fieldOwner, email: fieldOwner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: fieldSite, userId: fieldOwner, name: 'Field scope fixture', canonicalHost: 'example.com', url: pageUrl } })
    try {
      pageSpeedMode = 'healthy'; fieldDataMode = 'failed'; malformedPageSpeedAudit = malformed
      const measured = await fetchPageSpeedData(pageUrl, undefined, { fresh: true, singleAttempt: true, strategies: ['mobile'] })
      const flags = runInpChecks(measured.mobile!).map(flag => ({ ...flag, pageUrl }))
      expect(flags.map(flag => flag.checkId)).toEqual(['inp-critical'])
      const source = await prisma.audit.create({ data: { projectId: fieldSite, userId: fieldOwner, url: pageUrl,
        status: 'COMPLETED', startedAt: new Date(), completedAt: new Date(), performanceData: { mobile: measured.mobile! } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'inp-critical': 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'inp-critical' } })
      for (const mode of ['foreign-page', 'foreign-origin', 'healthy', 'failed'] as const) {
        fieldDataMode = mode
        const fix = await recordSiteFlagFix({ siteId: fieldSite, userId: fieldOwner, flagId: flag.id,
          idempotencyKey: 'field-scope-fix:' + mode, changeSummary: 'Improve interaction responsiveness' })
        const run = await requestSiteRun({ projectId: fieldSite, userId: fieldOwner, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
          idempotencyKey: 'field-scope-verify:' + mode, verificationTarget: { kind: 'DIAGNOSTIC', pageUrl,
            checkId: 'inp-critical', parentAuditId: source.id, attemptId: fix.attemptId } })
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: run.auditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:performance' } })
        expect(receipt.detail).toMatchObject({ assertions: [expect.objectContaining({ key: 'inp',
          complete: mode === 'healthy' || mode === 'failed', passed: mode === 'healthy' })] })
        const capture = await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })
        expect(capture.performanceData).toMatchObject({ mobile: { score: 95, lcp: 1000,
          inp: mode === 'healthy' ? 100 : mode === 'failed' ? 900 : null } })
        expect(await prisma.flag.count({ where: { auditId: run.auditId!, checkId: 'inp-critical' } })).toBe(mode === 'failed' ? 1 : 0)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }))
          .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      }
      expect((await prisma.audit.findUniqueOrThrow({ where: { id: source.id } })).performanceData).toEqual({ mobile: measured.mobile })
    } finally {
      fieldDataMode = null; pageSpeedMode = null; malformedPageSpeedAudit = false; transport.mockRestore()
      await prisma.user.delete({ where: { id: fieldOwner } })
    }
  }, 90_000)

  it('withholds a linked lab request on a recorded sign-in redirect and keeps public lab and field evidence', async () => withNativeScenario(async ({ projectId, userId }) => {
    await getAuditTaskQueue('pagespeed').resume()
    pageSpeedMode = 'healthy'
    fieldDataMode = 'healthy'
    const protectedPage = origin + '/performance-member', publicPage = origin + '/performance-fixture'
    const spec = { version: 1 as const, engine: 'progressive-v1' as const, scope: 'SITE' as const,
      targetUrl: origin + '/', environment: 'production', outcomes: [], verificationTarget: null,
      checks: { 'perf-score-poor': CHECK_REGISTRY['perf-score-poor'].version,
        'mobile-perf-poor': CHECK_REGISTRY['mobile-perf-poor'].version, 'inp-poor': CHECK_REGISTRY['inp-poor'].version } }
    const requestStart = requests.length
    const audit = await prisma.audit.create({ data: { projectId, userId, url: spec.targetUrl, status: 'CHECKING', executionSpec: spec } })
    try {
      const graph = [protectedPage, publicPage].flatMap((pageUrl, index) =>
        pageTaskPlan({ pageUrl, position: index + 1, primary: false, role: 'linked' }, spec)
          .filter(task => ['http', 'pagespeed'].includes(task.kind) || task.kind === 'check' && ['performance', 'mobile'].includes(task.input.module ?? '')))
      await persistTaskPlan(audit.id, graph)
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({ where: {
        auditId: audit.id, workState: { notIn: ['COMPLETED', 'BLOCKED'] },
      } })).toBe(0), { timeout: 20_000, interval: 50 })

      const provider = requests.slice(requestStart).map(path => new URL(path, origin))
        .filter(url => url.pathname === '/pagespeed-fixture').map(url => [url.searchParams.get('url'), url.searchParams.get('strategy')])
      expect(provider).toHaveLength(3)
      expect(provider).toEqual(expect.arrayContaining([[protectedPage, 'mobile'], [publicPage, 'desktop'], [publicPage, 'mobile']]))
      const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id }, orderBy: { targetKey: 'asc' } })
      const desktop = tasks.find(task => task.targetKey === 'task:p1:pagespeed-desktop')!
      const mobile = tasks.find(task => task.targetKey === 'task:p1:pagespeed-mobile')!
      const http = tasks.find(task => task.targetKey === 'task:p1:http')!
      expect(desktop).toMatchObject({ workState: 'BLOCKED', workErrorCode: PAGESPEED_PUBLIC_SIGN_IN_REDIRECT, workAttempts: 1,
        workResult: { data: { desktop: null, mobile: null, desktopError: PUBLIC_LAB_SIGN_IN_LIMITATION } } })
      expect(mobile).toMatchObject({ workState: 'BLOCKED', workErrorCode: 'MEASUREMENT_AUTHENTICATION_REDIRECT',
        workResult: { data: { mobile: { score: null, inp: 100 } } } })
      expect(await prisma.auditPipelineEvent.count({ where: { auditId: audit.id, executionId: desktop.id, event: 'provider_attempt_observed' } })).toBe(0)
      const httpObservation = readArtifact(http.workResult, 'http').data.document as { body: string; collectedAt: string }
      expect(httpObservation.body).toContain('Member portal')
      const recorded = checkArtifactSchema.parse(readArtifact(tasks.find(task => task.targetKey === 'task:p1:performance')!.workResult, 'check').data)
      expect(recorded).toMatchObject({ flags: [], receipt: { complete: false, passed: false, limitation: PUBLIC_LAB_SIGN_IN_LIMITATION,
        execution: { source: 'http', collectedAt: httpObservation.collectedAt } } })
      const field = checkArtifactSchema.parse(readArtifact(tasks.find(task => task.targetKey === 'task:p1:inp-mobile')!.workResult, 'check').data)
      expect(field.receipt).toMatchObject({ complete: true, assertions: [{ key: 'inp', complete: true, passed: true }] })
      const publicLab = checkArtifactSchema.parse(readArtifact(tasks.find(task => task.targetKey === 'task:p2:performance')!.workResult, 'check').data)
      expect(publicLab.receipt).toMatchObject({ complete: true, passed: true, execution: { source: 'pagespeed-desktop' } })

      const metrics = { durationMs: 0, pagespeedCalls: 0, llmInputTokens: 0, llmOutputTokens: 0, llmModel: 'none' }
      await persistAuditRunCost(audit.id, metrics)
      expect(await prisma.auditRunCost.findUniqueOrThrow({ where: { auditId: audit.id } }))
        .toMatchObject({ pagespeedCalls: 3, pricingBasis: 'CONFIGURED_ESTIMATE' })
      // One additional task claim without a provider or local receipt remains unpriced.
      await prisma.auditExecutionTask.update({ where: { id: desktop.id }, data: { workAttempts: 2 } })
      await persistAuditRunCost(audit.id, metrics)
      expect(await prisma.auditRunCost.findUniqueOrThrow({ where: { auditId: audit.id } }))
        .toMatchObject({ pagespeedCalls: 3, pricingBasis: 'UNPRICED' })
    } finally { pageSpeedMode = null; fieldDataMode = null }
  }), 55_000)

  it('retains independent field evidence through lab retries, terminal refusal and genuine lab repair', async () => withNativeScenario(async ({ projectId, userId }) => {
    await resumeExternalQueues()
    const transport = fixtureTransport(), pageUrl = origin + '/performance-fixture'
    try {
      pageSpeedMode = 'failed-vitals'; fieldDataMode = 'failed'
      const measured = await fetchPageSpeedData(pageUrl, undefined, { fresh: true, singleAttempt: true })
      const flags = [...runInpChecks(measured.mobile!), ...runPerformanceChecks(measured.desktop, null, pageUrl)]
        .filter(flag => ['inp-critical', 'lcp-critical'].includes(flag.checkId)).map(flag => ({ ...flag, pageUrl }))
      expect(flags).toHaveLength(2)
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', completedAt: new Date(),
        performanceData: { desktop: measured.desktop!, mobile: measured.mobile! } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'inp-critical': 1, 'lcp-critical': 1 })
      await materializeAttentionForAudit(source.id)
      const findings = await prisma.flag.findMany({ where: { auditId: source.id } })
      const inp = findings.find(flag => flag.checkId === 'inp-critical')!, lcp = findings.find(flag => flag.checkId === 'lcp-critical')!
      for (const ending of ['retried', 'refused', 'exhausted', 'terminal'] as const) {
        pageSpeedMode = 'healthy'; fieldDataMode = 'failed'
        pageSpeedRuntime = ending === 'terminal' ? 'ERRORED_DOCUMENT_REQUEST' : 'PROTOCOL_TIMEOUT'
        const fix = await recordSiteFlagFix({ siteId: projectId, userId, flagId: inp.id,
          idempotencyKey: 'partial-field-fix:' + ending, changeSummary: 'Improve responsiveness' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
          idempotencyKey: 'partial-field-verify:' + ending, verificationTarget: { kind: 'DIAGNOSTIC', pageUrl,
            checkId: inp.checkId!, parentAuditId: source.id, attemptId: fix.attemptId } })
        if (ending !== 'terminal') {
          await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: run.auditId!, workKind: 'pagespeed' } }))
            .toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 1, workResult: { data: { mobile: { score: null, lcp: null, inp: 900 } } } }),
          { timeout: 15_000, interval: 50 })
          expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: run.auditId!, workKind: 'check' } })).toMatchObject({ workState: 'WAITING' })
          expect((await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })).performanceData)
            .toMatchObject({ mobile: { score: null, inp: 900 }, mobileError: 'PageSpeed did not complete its measurement' })
          pageSpeedRuntime = null; fieldDataMode = 'healthy'
          if (ending === 'refused' || ending === 'exhausted') pageSpeedMode = ending === 'refused' ? 'refused' : 'unavailable'
          await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!, workKind: 'pagespeed' }, data: { workRetryAt: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(run.auditId!))
          if (ending === 'exhausted') {
            await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: run.auditId!, workKind: 'pagespeed' } }))
              .toMatchObject({ workState: 'RETRY_WAIT', workAttempts: 2, workErrorCode: 'PROVIDER_UNAVAILABLE' }), { timeout: 15_000, interval: 50 })
            // Bound the controlled outage without waiting through the real recovery window.
            await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!, workKind: 'pagespeed' }, data: { workRecoveryUntil: new Date(0) } })
            await dispatchReadyTasks(await reconcileTasks(run.auditId!))
          }
        }
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: run.auditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 50 })
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: run.auditId!, workKind: 'pagespeed' } })
        expect(task).toMatchObject({ workState: ending === 'retried' ? 'COMPLETED' : ending === 'exhausted' ? 'EXHAUSTED' : 'BLOCKED',
          workAttempts: ending === 'terminal' ? 1 : 2 })
        expect(await prisma.auditRunCost.findUniqueOrThrow({ where: { auditId: run.auditId! } }))
          .toMatchObject({ pagespeedCalls: ending === 'terminal' ? 1 : 2 })
        if (ending === 'refused' || ending === 'exhausted') {
          const attempt = await prisma.auditPipelineEvent.findFirstOrThrow({ where: { auditId: run.auditId!,
            executionId: task.id, event: 'provider_attempt_observed', attempt: 2 } })
          expect(attempt.detail).toMatchObject({ device: 'mobile',
            diagnostic: { kind: 'http_response', status: ending === 'refused' ? 403 : 503 } })
          expect(JSON.stringify(attempt.detail)).not.toContain('Fixture provider unavailable')
        }
        expect(task.workResult).toMatchObject({ data: { mobile: { inp: ending === 'retried' ? 100 : 900,
          score: ending === 'retried' ? 95 : null, raw: {} } } })
        expect((await recordedPageEvidence(run.auditId!, pageUrl))[0]).toMatchObject({
          mobile: { inp: ending === 'retried' ? 100 : 900, score: ending === 'retried' ? 95 : null },
          ...(ending === 'retried' ? {} : { failedModules: expect.arrayContaining(['pagespeed']) }),
        })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:performance' } })
        expect(receipt.detail).toMatchObject({ assertions: [expect.objectContaining({ key: 'inp', complete: true,
          passed: ending === 'retried', disposition: 'observed' })] })
        expect(await prisma.flag.count({ where: { auditId: run.auditId!, checkId: 'inp-critical' } })).toBe(ending === 'retried' ? 0 : 1)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: inp.id } })).toMatchObject({ status: 'OPEN' })
      }
      for (const phase of ['unavailable', 'repaired'] as const) {
        pageSpeedMode = 'healthy'; fieldDataMode = 'healthy'
        pageSpeedRuntime = phase === 'unavailable' ? 'ERRORED_DOCUMENT_REQUEST' : null
        const fix = await recordSiteFlagFix({ siteId: projectId, userId, flagId: lcp.id,
          idempotencyKey: 'partial-lab-fix:' + phase, changeSummary: 'Restore comparable page loading' })
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
          idempotencyKey: 'partial-lab-verify:' + phase, verificationTarget: { kind: 'DIAGNOSTIC', pageUrl,
            checkId: lcp.checkId!, parentAuditId: source.id, attemptId: fix.attemptId } })
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: run.auditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 50 })
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.auditId!, targetKey: 'module:performance' } })
        expect(receipt.detail).toMatchObject({ assertions: expect.arrayContaining([expect.objectContaining({ key: 'lcp',
          complete: phase === 'repaired', passed: phase === 'repaired' })]) })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }))
          .toMatchObject({ outcome: phase === 'repaired' ? 'IMPROVED' : 'INCONCLUSIVE', comparable: phase === 'repaired' })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: lcp.id } }))
          .toMatchObject({ status: phase === 'repaired' ? 'FIXED' : 'OPEN' })
      }
      expect((await prisma.audit.findUniqueOrThrow({ where: { id: source.id } })).performanceData)
        .toEqual({ desktop: measured.desktop, mobile: measured.mobile })
    } finally { pageSpeedRuntime = null; pageSpeedMode = null; fieldDataMode = null; transport.mockRestore() }
  }), 90_000)

  it('verifies mobile tap-target repair under the original provider criteria and preserves scheduled recurrence', async () => {
    await resumeExternalQueues()
    const transport = fixtureTransport(), pageUrl = origin + '/performance-fixture'
    const tapUserId = userId + '-tap-targets', tapSiteId = projectId + '-tap-targets'
    await prisma.user.create({ data: { id: tapUserId, email: tapUserId + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: tapSiteId, userId: tapUserId, name: 'Tap-target fixture', canonicalHost: 'example.com', url: pageUrl } })
    try {
      pageSpeedMode = 'healthy'; mobileTapMode = 'failed'
      const measured = await fetchPageSpeedData(pageUrl, undefined, { fresh: true, singleAttempt: true, strategies: ['mobile'] })
      expect(measured.mobile?.tapTargetAudits).toMatchObject([{ id: 'target-size', score: 0, itemsCount: 1 }])
      const flags = runMobileChecks(measured.mobile, pageUrl).map(flag => ({ ...flag, pageUrl }))
      expect(flags.map(flag => flag.checkId)).toEqual(['tap-targets-small'])
      const source = await prisma.audit.create({ data: { projectId: tapSiteId, userId: tapUserId, url: pageUrl, status: 'COMPLETED',
        startedAt: new Date(), completedAt: new Date(), performanceData: { mobile: measured.mobile! } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'tap-targets-small': 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'tap-targets-small' } })
      let repairedAuditId: string | undefined
      for (const mode of ['missing', 'different', 'failed', 'engine', 'redirect', 'profile', 'scope-missing', 'healthy'] as const) {
        const changedCondition = mode === 'engine' || mode === 'redirect' || mode === 'profile' || mode === 'scope-missing'
        mobileTapMode = changedCondition ? 'healthy' : mode
        performanceScopeMode = changedCondition ? mode === 'scope-missing' ? 'missing' : mode : 'original'
        const fix = await recordSiteFlagFix({ siteId: tapSiteId, userId: tapUserId, flagId: flag.id,
          idempotencyKey: 'tap-target-fix:' + mode, changeSummary: 'Increase target size and spacing' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: tapSiteId, userId: tapUserId,
          flagId: flag.id, attemptId: fix.attemptId, idempotencyKey: 'tap-target-verify:' + mode })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Tap-target verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: run.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 })
        const expected = mode === 'healthy' ? 'IMPROVED' : mode === 'failed' ? 'UNCHANGED' : 'INCONCLUSIVE'
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: expected, comparable: expected !== 'INCONCLUSIVE', verificationAuditId: run.verificationAuditId })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, targetKey: { startsWith: 'task:' } },
          select: { workKind: true, workInput: true } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'pagespeed'])
        expect(tasks.find(task => task.workKind === 'pagespeed')!.workInput).toMatchObject({ device: 'mobile' })
        if (mode === 'missing') {
          const unknown = await prisma.audit.findUniqueOrThrow({ where: { id: run.verificationAuditId! } })
          const receipts = await prisma.auditVerificationReceipt.findMany({ where: { auditId: unknown.id, targetKey: { startsWith: 'module:' } },
            select: { targetKey: true, status: true, detail: true } })
          const coverage = buildCoverageFacts({ auditStatus: unknown.status, completedAt: unknown.completedAt, now: new Date(),
            evidenceCoverage: unknown.evidenceCoverage, failedModules: unknown.failedModules, flags: [], verifierExecutions: receipts })
          expect(coverage.find(fact => fact.area === 'conversion')?.incompleteReason).toBeTruthy()
          expect(coverage.find(fact => fact.area === 'performance')?.incompleteReason).toBeFalsy()
        }
        if (mode === 'healthy') repairedAuditId = run.verificationAuditId!
        else expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      }
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repairedAuditId })
      releaseResources(); await getAuditTaskQueue('browser').resume(); mobileTapMode = 'failed'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const recurring = await requestScheduledSiteRun({ projectId: tapSiteId, userId: tapUserId, interval: 'weekly', scheduledAt: tick, now: tick })
      await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: recurring.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 90_000, interval: 100 })
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId: flag.checkId } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: original.improvementId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repairedAuditId })

      mobileTapMode = 'swap'
      const swapAt = new Date(tick.getTime() + 7 * 24 * 60 * 60 * 1000)
      const swapped = await requestScheduledSiteRun({ projectId: tapSiteId, userId: tapUserId, interval: 'weekly', scheduledAt: swapAt, now: swapAt })
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: swapped.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 90_000, interval: 100 })
      const otherAudit = await prisma.flag.findFirstOrThrow({ where: { auditId: swapped.auditId!, checkId: flag.checkId } })
      expect(otherAudit).toMatchObject({ status: 'OPEN', evidenceTargets: [expect.objectContaining({ context: expect.stringMatching(/pagespeed-tap-targets:tap-targets$/) })] })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: recurrence.id } })).toMatchObject({ status: 'FIXED', resolvedInId: swapped.auditId })
      const completed = await prisma.audit.findUniqueOrThrow({ where: { id: swapped.auditId! } })
      const comparison = await getFlagDiffSummary(completed.parentId, completed.id)
      expect(comparison.fixed).toEqual(expect.arrayContaining([expect.objectContaining({ id: recurrence.id })]))
      expect(comparison.newIssues).toEqual(expect.arrayContaining([expect.objectContaining({ id: otherAudit.id })]))

      mobileTapMode = 'both'
      const returnsAt = new Date(swapAt.getTime() + 7 * 24 * 60 * 60 * 1000)
      const returns = await requestScheduledSiteRun({ projectId: tapSiteId, userId: tapUserId, interval: 'weekly', scheduledAt: returnsAt, now: returnsAt })
      await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: returns.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 90_000, interval: 100 })
      const both = await prisma.flag.findFirstOrThrow({ where: { auditId: returns.auditId!, checkId: flag.checkId } })
      expect(both).toMatchObject({ status: 'REGRESSED' })
      expect(both.evidenceTargets).toHaveLength(2)
    } finally { pageSpeedMode = null; mobileTapMode = null; performanceScopeMode = 'original'; transport.mockRestore() }
  }, 180_000)

  it('detects mobile resource failures alongside healthy desktop data and independently verifies mobile repairs through the worker', async () => {
    await resumeExternalQueues()
    const transport = fixtureTransport()
    const pageUrl = origin + '/performance-fixture'
    const mobileUserId = userId + '-mobile-resources', mobileSiteId = projectId + '-mobile-resources'
    await prisma.user.create({ data: { id: mobileUserId, email: mobileUserId + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: mobileSiteId, userId: mobileUserId, name: 'Mobile resource fixture', canonicalHost: 'example.com', url: pageUrl } })
    try {
      pageSpeedMode = 'healthy'; mobileResourceMode = 'failed'
      const measured = await fetchPageSpeedData(pageUrl, undefined, { fresh: true, singleAttempt: true })
      expect(measured.desktop).not.toBeNull(); expect(measured.mobile).not.toBeNull()
      expect(runPerformanceChecks(measured.desktop, null, pageUrl)).toEqual([])
      const flags = runMobileChecks(measured.mobile, pageUrl).map(flag => ({ ...flag, pageUrl }))
      expect(flags.map(flag => flag.checkId)).toEqual(['mobile-render-blocking', 'mobile-unused-js-large', 'mobile-unused-css-large', 'mobile-unoptimized-images'])
      const source = await prisma.audit.create({ data: { projectId: mobileSiteId, userId: mobileUserId, url: pageUrl, status: 'COMPLETED',
        startedAt: new Date(), completedAt: new Date(), performanceData: { desktop: measured.desktop!, mobile: measured.mobile! } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'mobile-render-blocking': 1, 'mobile-unused-js-large': 1, 'mobile-unused-css-large': 1, 'mobile-unoptimized-images': 1 })
      await materializeAttentionForAudit(source.id)
      const findings = await prisma.flag.findMany({ where: { auditId: source.id } })
      async function verify(flag: typeof findings[number], phase: string) {
        const fix = await recordSiteFlagFix({ siteId: mobileSiteId, userId: mobileUserId, flagId: flag.id,
          idempotencyKey: 'mobile-resource-fix:' + flag.id + ':' + phase, changeSummary: 'Improve resources in the mobile page' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: mobileSiteId, userId: mobileUserId, flagId: flag.id,
          attemptId: fix.attemptId, idempotencyKey: 'mobile-resource-verify:' + flag.id + ':' + phase })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Mobile resource verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: run.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId!, targetKey: { startsWith: 'task:' } },
          select: { workKind: true, workInput: true } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'pagespeed'])
        expect(tasks.find(task => task.workKind === 'pagespeed')!.workInput).toMatchObject({ device: 'mobile' })
        return { auditId: run.verificationAuditId!, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      const javascript = findings.find(flag => flag.checkId === 'mobile-unused-js-large')!
      mobileResourceMode = 'missing'
      const unknown = await verify(javascript, 'missing')
      expect(unknown.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: javascript.id } })).toMatchObject({ status: 'OPEN' })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: unknown.auditId, targetKey: 'check:mobile-unused-js-large' } })).toBeNull()
      mobileResourceMode = 'different'
      for (const checkId of ['mobile-render-blocking', 'mobile-unoptimized-images']) {
        const original = findings.find(flag => flag.checkId === checkId)!
        expect((await verify(original, 'changed-criteria')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'OPEN' })
      }
      mobileResourceMode = 'healthy'
      for (const flag of findings) {
        const repaired = await verify(flag, 'healthy')
        expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
        const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId, targetKey: 'check:' + flag.checkId } })
        expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ source: 'pagespeed-mobile', verdict: 'passed' })
      }
      releaseResources(); await getAuditTaskQueue('browser').resume(); mobileResourceMode = 'failed'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const recurring = await requestScheduledSiteRun({ projectId: mobileSiteId, userId: mobileUserId, interval: 'weekly', scheduledAt: tick, now: tick })
      await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: recurring.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 90_000, interval: 100 })
      const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: recurring.auditId!, checkId: javascript.checkId } })
      expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: javascript.fingerprint })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: javascript.id } })
      expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: original.improvementId })
    } finally { pageSpeedMode = null; mobileResourceMode = null; transport.mockRestore() }
  }, 120_000)

  it('preserves one measured Performance incident across score bands, recovery and Watch recurrence', async () => withNativeScenario(async ({ projectId, userId }) => {
    const pageUrl = origin + '/performance-fixture', transport = fixtureTransport()
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function run(phase: string, source: 'WEB' | 'WATCH' = 'WATCH') {
        const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [], scope: 'SITE', source,
          url: pageUrl, idempotencyKey: 'performance-bands:' + phase })
        const auditId = admitted.auditId!
        await vi.waitFor(async () => {
          await prisma.auditExecutionTask.updateMany({ where: { auditId,
            workKind: { notIn: ['http', 'check', 'finalize', 'discovery', 'pagespeed', 'bindings'] }, workState: { not: 'COMPLETED' } },
          data: { workRecoveryUntil: new Date(0) } })
          await dispatchReadyTasks(await reconcileTasks(auditId))
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 30_000, interval: 150 })
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
        return { auditId, summary: await getFlagDiffSummary(audit.parentId, auditId) }
      }
      const scoreFlag = (auditId: string) => prisma.flag.findFirstOrThrow({ where: { auditId,
        checkId: { in: ['perf-score-critical', 'perf-score-poor'] } } })

      pageSpeedMode = 'failed'
      const original = await scoreFlag((await run('critical', 'WEB')).auditId)
      expect(original).toMatchObject({ checkId: 'perf-score-critical', status: 'OPEN' })
      pageSpeedMode = 'poor-score'
      const lower = await run('poor')
      const poor = await scoreFlag(lower.auditId)
      expect(poor).toMatchObject({ checkId: 'perf-score-poor', status: 'OPEN' })
      expect(lower.summary.unchanged).toEqual(expect.arrayContaining([expect.objectContaining({ id: poor.id })]))
      expect(lower.summary.newIssues.map(flag => flag.id)).not.toContain(poor.id)
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'OPEN' })
      const site = (await loadSiteRecord(projectId))!
      expect((await loadSiteFlags(site)).filter(flag => flag.checkId?.startsWith('perf-score-')))
        .toMatchObject([{ checkId: 'perf-score-poor', sourceFlagId: poor.id }])
      expect(await loadSiteFlagDetail(site, original.id)).toMatchObject({ checkId: 'perf-score-critical', sourceFlagId: original.id })

      pageSpeedMode = 'healthy'
      const healthy = await run('healthy')
      expect(healthy.summary.fixed.filter(flag => flag.checkId?.startsWith('perf-score-'))).toHaveLength(1)
      for (const flag of [original, poor]) expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } }))
        .toMatchObject({ status: 'FIXED', resolvedInId: healthy.auditId })

      pageSpeedMode = 'failed'
      const returns = await run('recurrence')
      const repeated = await scoreFlag(returns.auditId)
      expect(repeated).toMatchObject({ status: 'REGRESSED' })
      expect(returns.summary.regressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: repeated.id })]))
      expect((await loadSiteFlags(site)).filter(flag => flag.checkId?.startsWith('perf-score-')))
        .toMatchObject([{ checkId: 'perf-score-critical', sourceFlagId: repeated.id, verificationState: 'regressed' }])
    } finally { pageSpeedMode = null; transport.mockRestore() }
  }), 90_000)

  it('verifies Performance score and resource repairs from fresh provider observations through the worker', async () => withNativeScenario(async ({ projectId, userId }) => {
    await resumeExternalQueues()
    try {
      const pageUrl = origin + '/performance-fixture'
      pageSpeedMode = 'failed'
      const measured = await fetchPageSpeedData(pageUrl, undefined, { fresh: true, singleAttempt: true, strategies: ['desktop'] })
      expect(measured.desktop).not.toBeNull()
      const flags = runPerformanceChecks(measured.desktop, null, pageUrl).map(flag => ({ ...flag, pageUrl }))
      expect(flags.map(flag => flag.checkId)).toEqual(['perf-score-critical', 'render-blocking', 'unused-js-large', 'unused-css-large', 'unoptimized-images'])
      // The historical source is created from the real collector and detector.
      // Fresh verification uses normal admission, queue and application workers.
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED',
        startedAt: new Date(), completedAt: new Date(), performanceData: { desktop: measured.desktop! } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'perf-score-critical': 1, 'render-blocking': 1, 'unused-js-large': 1, 'unused-css-large': 1, 'unoptimized-images': 1 })
      await materializeAttentionForAudit(source.id)
      const findings = await prisma.flag.findMany({ where: { auditId: source.id } })
      const attempts = new Map<string, string>()
      for (const flag of findings) attempts.set(flag.id, (await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
        idempotencyKey: 'performance-fix:' + flag.id, changeSummary: 'Remove unnecessary resources and improve loading' })).attemptId)
      const unusedJs = findings.find(flag => flag.checkId === 'unused-js-large')!
      async function verify(flag: typeof unusedJs, phase: string) {
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
          idempotencyKey: 'performance-verify:' + flag.id + ':' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!, parentAuditId: source.id, attemptId: attempts.get(flag.id)! } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, targetKey: { startsWith: 'task:' } }, select: { workKind: true } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['check', 'finalize', 'pagespeed'])
        return run
      }
      pageSpeedMode = 'missing'
      const unknown = await verify(unusedJs, 'missing')
      expect(await prisma.improvementAttempt.findUnique({ where: { id: attempts.get(unusedJs.id)! } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUnique({ where: { id: unusedJs.id } })).toMatchObject({ status: 'OPEN' })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: unknown.auditId!, targetKey: 'check:unused-js-large' } })).toBeNull()
      const unknownAudit = await prisma.audit.findUniqueOrThrow({ where: { id: unknown.auditId! } })
      const unknownReceipts = await prisma.auditVerifierExecution.findMany({ where: { auditId: unknown.auditId! },
        select: { targetKey: true, status: true, detail: true } })
      const scoreFlag = findings.find(flag => flag.checkId === 'perf-score-critical')!
      expect(hasRecordedRecoveryEvidence({ auditId: unknown.auditId!, executionSpec: unknownAudit.executionSpec,
        flag: scoreFlag, executions: unknownReceipts })).toBe(true)
      expect(hasRecordedRecoveryEvidence({ auditId: unknown.auditId!, executionSpec: unknownAudit.executionSpec,
        flag: unusedJs, executions: unknownReceipts })).toBe(false)
      pageSpeedMode = 'different-resources'
      const changedCriteria = findings.filter(flag => ['render-blocking', 'unoptimized-images'].includes(flag.checkId!))
      for (const flag of changedCriteria) {
        await verify(flag, 'changed-criteria')
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempts.get(flag.id)! } }))
          .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      }
      pageSpeedMode = 'healthy'
      for (const flag of [scoreFlag, unusedJs]) for (const mode of ['stale', 'future', 'undated', 'engine', 'redirect', 'document-redirect', 'auth-redirect', 'profile', 'missing', 'device-conflict'] as const) {
        performanceScopeMode = mode
        attempts.set(flag.id, (await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
          idempotencyKey: 'performance-condition-fix:' + flag.id + ':' + mode, changeSummary: 'Recheck the original measurement conditions' })).attemptId)
        const verification = await verify(flag, 'condition-' + mode)
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempts.get(flag.id)! } }))
          .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
        if (mode === 'device-conflict' || mode === 'auth-redirect') {
          expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: verification.auditId!, workKind: 'pagespeed' } }))
            .toMatchObject({ workState: 'BLOCKED', workAttempts: 1,
              workErrorCode: mode === 'auth-redirect' ? 'MEASUREMENT_AUTHENTICATION_REDIRECT' : 'PROVIDER_RESPONSE_INVALID' })
          expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: verification.auditId!, targetKey: 'check:' + flag.checkId } })).toBeNull()
        }
        if (['stale', 'future', 'undated'].includes(mode)) {
          const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: verification.auditId!,
            targetKey: { startsWith: 'module:performance' } } })
          expect(checkReceiptSchema.parse(receipt.detail)).toMatchObject({ passed: false, complete: false })
          expect(await prisma.audit.findUniqueOrThrow({ where: { id: verification.auditId! } }))
            .toMatchObject({ performanceData: { desktop: { score: 95 } } })
        }
      }
      performanceScopeMode = 'original'
      for (const flag of findings) {
        // A fresh verification attempt follows the inconclusive resource check.
        attempts.set(flag.id, (await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
          idempotencyKey: 'performance-fix-after-gap:' + flag.id, changeSummary: 'Confirm the newly measured resource savings' })).attemptId)
        const repaired = await verify(flag, 'healthy')
        expect(await prisma.improvementAttempt.findUnique({ where: { id: attempts.get(flag.id)! } })).toMatchObject({ outcome: 'IMPROVED', comparable: true,
          verificationAuditId: repaired.auditId })
        expect(await prisma.flag.findUnique({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
        expect(await prisma.flag.count({ where: { auditId: repaired.auditId! } })).toBe(0)
        const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId!, targetKey: 'check:' + flag.checkId } })
        expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'pagespeed-desktop' })
      }
    } finally { pageSpeedMode = null; performanceScopeMode = 'original' }
  }), 45_000)

  it.each(['desktop', 'mobile'] as const)('retains a comparable %s image failure through partial provider evidence and then verifies complete recovery', async device => {
    await resumeExternalQueues()
    const owner = userId + '-partial-images-' + device, siteId = projectId + '-partial-images-' + device
    const pageUrl = origin + '/performance-fixture'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Partial image resource fixture', canonicalHost: 'example.com', url: pageUrl } })
    try {
      pageSpeedMode = 'healthy'; resourceImageMode = 'original'
      const measured = await fetchPageSpeedData(pageUrl, undefined, { fresh: true, singleAttempt: true, strategies: [device] })
      const data = measured[device]!
      const flags = (device === 'desktop' ? runPerformanceChecks(data, null, pageUrl) : runMobileChecks(data, pageUrl))
        .filter(flag => flag.checkId.endsWith('unoptimized-images')).map(flag => ({ ...flag, pageUrl }))
      expect(flags).toHaveLength(1); expect(flags[0].evidenceTargets).toHaveLength(2)
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'COMPLETED',
        startedAt: new Date(), completedAt: new Date(), performanceData: { [device]: data } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { [device === 'desktop' ? 'unoptimized-images' : 'mobile-unoptimized-images']: 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id } })
      async function verify(phase: string) {
        const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id,
          idempotencyKey: 'partial-images-fix:' + device + ':' + phase, changeSummary: 'Recheck both original image audit conditions' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id, attemptId: fix.attemptId,
          idempotencyKey: 'partial-images-verify:' + device + ':' + phase })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Partial image verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.verificationAuditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
        return { run, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      resourceImageMode = 'partial-failed'
      const unchanged = await verify('known-failure')
      expect(unchanged.attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      expect(await getOwnedRun(owner, unchanged.run.runId!)).toMatchObject({ result: 'FLAG' })
      const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: unchanged.run.verificationAuditId!, targetKey: 'check:' + flag.checkId } })
      expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'failed', source: 'pagespeed-' + device,
        assertion: { passed: false, complete: true, observed: expect.stringContaining('1 of 2 original comparisons remain unavailable'),
          measurements: [{ passed: false, observed: expect.stringContaining('uses-optimized-images') }] } })
      for (const mode of ['partial-healthy', 'different-failure'] as const) {
        resourceImageMode = mode
        const unknown = await verify(mode)
        expect(unknown.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: unknown.run.verificationAuditId!, targetKey: 'check:' + flag.checkId } })).toBeNull()
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      }
      resourceImageMode = 'partial-failed'; performanceScopeMode = 'profile'
      expect((await verify('different-profile')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      performanceScopeMode = 'original'; resourceImageMode = 'healthy'
      const repaired = await verify('complete-repair')
      expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await getOwnedRun(owner, repaired.run.runId!)).toMatchObject({ result: 'CLEAR' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.run.verificationAuditId })
    } finally { resourceImageMode = null; pageSpeedMode = null; performanceScopeMode = 'original' }
  }, 60_000)

  it('verifies each original resource page under its own provider criteria after findings merge', async () => {
    await resumeExternalQueues()
    const resourceOwner = userId + '-resource-pages', resourceSite = projectId + '-resource-pages'
    const urls = [origin + '/resource-criteria-first', origin + '/performance-peer']
    await prisma.user.create({ data: { id: resourceOwner, email: resourceOwner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: resourceSite, userId: resourceOwner, name: 'Resource criteria pages',
      canonicalHost: 'example.com', url: urls[0], watchInterval: 'WEEKLY', watchNextRunAt: new Date(Date.now() + 86400_000) } })
    try {
      resourcePeerCriteria = true; pageSpeedMode = 'failed'
      const measured = await Promise.all(urls.map(url => fetchPageSpeedData(url, undefined, { fresh: true, singleAttempt: true, strategies: ['desktop'] })))
      const flags = measured.flatMap((data, index) => runPerformanceChecks(data.desktop, null, urls[index])
        .filter(flag => flag.checkId === 'unoptimized-images').map(flag => ({ ...flag, pageUrl: urls[index] })))
      expect(flags).toHaveLength(2)
      expect(flags[0].evidenceTargets?.[0].label).toBe('image-delivery-insight')
      expect(flags[1].evidenceTargets?.[0].label).toBe('uses-optimized-images')
      const source = await prisma.audit.create({ data: { userId: resourceOwner, projectId: resourceSite, url: urls[0],
        status: 'COMPLETED', startedAt: new Date(), completedAt: new Date(), performanceData: { desktop: measured[0].desktop! } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'unoptimized-images': 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'unoptimized-images' } })
      expect(flag.affectedPaths).toEqual(urls)
      expect(flag.evidenceTargets).toHaveLength(2)
      async function verify(phase: string) {
        const fixed = await recordSiteFlagFix({ siteId: resourceSite, userId: resourceOwner, flagId: flag.id,
          idempotencyKey: 'resource-pages-fix:' + phase, changeSummary: 'Repair the resource audit on both original pages' })
        const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: resourceSite, userId: resourceOwner, flagId: flag.id,
          attemptId: fixed.attemptId, idempotencyKey: 'resource-pages-verify:' + phase })
        if (!run.ok || !('verificationAuditId' in run)) throw new Error('Resource page verification was not admitted')
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: run.verificationAuditId } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 20_000, interval: 100 })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.verificationAuditId, workKind: 'pagespeed' } })
        expect(tasks.map(task => task.pageUrl).sort()).toEqual([...urls].sort())
        return { auditId: run.verificationAuditId, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fixed.attemptId } }) }
      }
      expect((await verify('unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      pageSpeedMode = 'healthy'
      const repaired = await verify('healthy')
      expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
      const proofs = await prisma.auditVerificationReceipt.findMany({ where: { auditId: repaired.auditId, targetKey: 'check:unoptimized-images' } })
      expect(proofs).toHaveLength(2)
      for (const proof of proofs) expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', source: 'pagespeed-desktop' })
    } finally { resourcePeerCriteria = false; pageSpeedMode = null }
  }, 60_000)

  it.each([false, true])('retains missing or contradictory desktop and mobile lab vitals as unknown before genuine repair (malformed unrelated audit: %s)', async malformed => withNativeScenario(async ({ projectId, userId }) => {
    await resumeExternalQueues()
    const transport = fixtureTransport()
    try {
      const pageUrl = origin + '/performance-fixture'
      pageSpeedMode = 'failed-vitals'; malformedPageSpeedAudit = malformed
      const measured = await fetchPageSpeedData(pageUrl, undefined, { fresh: true, singleAttempt: true })
      const flags = [...runPerformanceChecks(measured.desktop, null, pageUrl), ...runMobileChecks(measured.mobile, pageUrl)].map(flag => ({ ...flag, pageUrl }))
      expect(flags.map(flag => flag.checkId).sort()).toEqual(['cls-critical', 'lcp-critical', 'mobile-cls-critical', 'mobile-lcp-critical'])
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', completedAt: new Date(),
        performanceData: { desktop: measured.desktop!, mobile: measured.mobile! } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'lcp-critical': 1, 'cls-critical': 1, 'mobile-lcp-critical': 1, 'mobile-cls-critical': 1 })
      await materializeAttentionForAudit(source.id)
      const findings = await prisma.flag.findMany({ where: { auditId: source.id } })
      for (const phase of ['missing-vitals', 'wrong-vital-evidence', 'healthy'] as const) {
        pageSpeedMode = phase
        for (const flag of findings) {
          const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId,
            idempotencyKey: 'vitals-fix:' + flag.id + ':' + phase, changeSummary: 'Restore comparable lab loading and layout measurements' })
          const admitted = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', scope: 'DIAGNOSTIC',
            idempotencyKey: 'vitals-check:' + flag.id + ':' + phase,
            verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!, parentAuditId: source.id, attemptId: fix.attemptId } })
          await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: admitted.auditId! } }))
            .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 50 })
          const mobile = flag.checkId!.startsWith('mobile-')
          const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: admitted.auditId!, targetKey: 'module:' + (mobile ? 'mobile' : 'performance') } })
          const detail = receipt.detail as { complete: boolean; assertions: Array<{ key: string; passed: boolean; complete: boolean }> }
          for (const key of ['lcp', 'cls']) expect(detail.assertions.find(assertion => assertion.key === key))
            .toMatchObject({ complete: phase === 'healthy', passed: phase === 'healthy' })
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }))
            .toMatchObject({ outcome: phase === 'healthy' ? 'IMPROVED' : 'INCONCLUSIVE', comparable: phase === 'healthy' })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: phase === 'healthy' ? 'FIXED' : 'OPEN' })
        }
      }
    } finally { pageSpeedMode = null; malformedPageSpeedAudit = false; transport.mockRestore() }
  }), 60_000)

  it('runs automatic rendered availability on the first broad Site Run', async () => {
    const ownerId = 'first-availability-' + randomUUID()
    await prisma.user.create({ data: { id: ownerId, email: ownerId + '@example.test', emailVerified: true, auditsLimit: 100 } })
    const transport = fixtureTransport()
    try {
      const site = await prisma.project.create({ data: { userId: ownerId, name: 'First availability', url: origin + '/', canonicalHost: 'example.com' } })
      releaseResources()
      await getAuditTaskQueue('browser').resume()
      await resumeExternalQueues()
      const run = await requestSiteRun({ projectId: site.id, userId: ownerId, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'first-availability' })
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId: site.id, slug: 'page-loads' } })
      expect(run.outcomeIds).toContain(outcome.id)
      await completeDocumentScope(run.auditId!)
      expect(await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, workKind: 'bindings' }, select: { workState: true } }))
        .toEqual([{ workState: 'COMPLETED' }])
      expect(await prisma.outcomeBindingExecution.findFirstOrThrow({ where: { auditId: run.auditId!, outcomeId: outcome.id } }))
        .toMatchObject({ bindingVersion: 1, disposition: 'SUCCEEDED', detail: { url: site.url, finalUrl: site.url } })
      expect(await prisma.outcomeAssessment.findFirstOrThrow({ where: { auditId: run.auditId!, outcomeId: outcome.id } }))
        .toMatchObject({ state: 'CLEAR' })
    } finally {
      transport.mockRestore()
      await prisma.user.delete({ where: { id: ownerId } })
    }
  }, 35_000)

  it.each(['owner edit', 'retained stale setup'] as const)('moves automatic rendered availability to the configured origin after %s', async mode => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), target = 'http://example.com'
    const configured = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' }, include: { bindings: true } })
    const custom = await prisma.siteOutcome.create({ data: { projectId, slug: 'owner-page', name: 'Owner page', kind: 'AVAILABILITY',
      inferenceSource: 'user', confirmedAt: new Date(), bindings: { create: { key: 'page-availability-v1', mechanism: 'HTTP_AVAILABILITY',
        config: { startUrl: origin + '/independent-page', expectedSelector: 'body' }, required: true } } } })
    async function observe(key: string) {
      const run = await requestSiteRun({ projectId, userId, outcomeIds: [configured.id], source: 'WATCH', idempotencyKey: key })
      await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: run.auditId! } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
      return run
    }
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      availabilityStatus = 503
      const original = await observe('availability-original')
      const oldFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: original.auditId!, checkId: 'outcome-availability-failed' } })
      const siteBefore = (await loadSiteRecord(projectId))!
      expect((await listSiteOutcomes(siteBefore)).find(outcome => outcome.id === configured.id)?.state).toBe('FLAG')
      if (mode === 'owner edit') {
        const queue = getAuditTaskQueue('availability')
        await queue.pause()
        const pending = await requestSiteRun({ projectId, userId, outcomeIds: [configured.id], source: 'WATCH', idempotencyKey: 'availability-old-queued' })
        const task = await vi.waitFor(async () => {
          const row = await prisma.auditExecutionTask.findFirst({ where: { auditId: pending.auditId!, workKind: 'bindings' } })
          expect(row?.workState).toBe('READY')
          return row!
        })
        await updateOwnedSiteIdentity({ projectId, userId }, { url: target })
        expect(await prisma.auditExecutionTask.findUniqueOrThrow({ where: { id: task.id } }))
          .toMatchObject({ workState: 'BLOCKED', workErrorCode: 'BINDING_CHANGED' })
        await queue.resume()
        await dispatchReadyTasks(await reconcileTasks(pending.auditId!))
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: pending.auditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }))
        expect(await prisma.outcomeBindingExecution.count({ where: { auditId: pending.auditId!, disposition: { in: ['FAILED', 'SUCCEEDED'] } } })).toBe(0)
      } else {
        await prisma.project.update({ where: { id: projectId }, data: { url: target } })
        await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))
      }
      expect(await prisma.outcomeExecutionBinding.findUniqueOrThrow({ where: { id: configured.bindings[0].id } })).toMatchObject({
        version: 2, config: { startUrl: target, expectedSelector: 'body' },
      })
      expect(await prisma.outcomeExecutionBinding.findFirstOrThrow({ where: { outcomeId: custom.id } })).toMatchObject({
        version: 1, config: { startUrl: origin + '/independent-page' },
      })
      const site = (await loadSiteRecord(projectId))!
      expect((await listSiteOutcomes(site)).find(outcome => outcome.id === configured.id)?.state).toBe('COULD_NOT_VERIFY')
      expect((await loadSiteFlags(site)).some(flag => flag.sourceFlagId === oldFlag.id)).toBe(false)

      const newFailure = await observe('availability-new-origin-failure')
      const newFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: newFailure.auditId!, checkId: 'outcome-availability-failed' } })
      expect(newFlag).toMatchObject({ status: 'OPEN', pageUrl: target + '/' })
      expect((await loadSiteFlags(site)).find(flag => flag.checkId === newFlag.checkId)?.sourceFlagId).toBe(newFlag.id)
      availabilityStatus = 200
      const after = await observe('availability-new-origin')
      expect(await prisma.outcomeBindingExecution.findFirstOrThrow({ where: { auditId: after.auditId!, outcomeId: configured.id } })).toMatchObject({
        bindingVersion: 2, disposition: 'SUCCEEDED', detail: { url: target + '/', finalUrl: target + '/' },
      })
      expect((await listSiteOutcomes(site)).find(outcome => outcome.id === configured.id)?.state).toBe('CLEAR')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: newFlag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: after.auditId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: oldFlag.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      if (mode === 'owner edit') {
        expect(await confirmPageAvailability(site)).toMatchObject({ id: configured.id, inferenceSource: 'user', state: 'CLEAR' })
        expect((await loadSiteFlags(site)).some(flag => flag.sourceFlagId === oldFlag.id)).toBe(false)
      }
    } finally { availabilityStatus = 200; transport.mockRestore(); await getAuditTaskQueue('availability').resume() }
  }), 45_000)

  it('runs a saved recorded page through scheduled availability with independent failure and recovery', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport()
    try {
      await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))
      expect(await setProjectWatch({ projectId, userId, interval: 'weekly' })).toMatchObject({ ok: true })
      const original = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      const pageUrl = origin + '/independent-page'
      const startedAt = new Date()
      // The seed supplies retained inventory only. The worker below produces the first response evidence.
      const source = await prisma.audit.create({ data: { userId, projectId, url: origin + '/', status: 'COMPLETED', completedAt: startedAt,
        executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: origin + '/', environment: 'production',
          checks: {}, outcomes: [], verificationTarget: null },
        pages: { create: { url: pageUrl, normalizedUrl: pageUrl, role: 'linked', position: 0, status: 'COMPLETED' } },
      } })
      const site = (await loadSiteRecord(projectId))!
      const other = (await watchRecordedPage({ site, auditId: source.id, pageUrl }))!
      expect(await loadSiteOutcomeDetail(site, other.id)).toMatchObject({ availabilityPageUrl: pageUrl,
        latestRunId: null, lastVerifiedAt: null, recoveryAction: null })
      expect((await loadSiteHome(projectId, { ownerEvidence: true }))?.watch).toMatchObject({ state: 'watching',
        priorityChecks: expect.arrayContaining([expect.objectContaining({ id: other.id })]) })
      await prisma.project.update({ where: { id: projectId }, data: { watchBroadRetryAt: new Date(startedAt.getTime() + 3_600_000) } })
      const ids: string[] = []
      for (const rootFails of [true, false]) {
        availabilityStatus = rootFails ? 503 : 200
        otherAvailabilityStatus = rootFails ? 200 : 503
        const tick = new Date(), leaseUntil = new Date(tick.getTime() + 60_000)
        await prisma.project.update({ where: { id: projectId }, data: {
          watchInterval: 'WEEKLY', watchEveryMinutes: null, watchNextRunAt: tick, watchLastAttemptAt: tick, watchLeaseUntil: leaseUntil,
        } })
        const run = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt: tick, now: tick,
          claim: { attemptedAt: tick, leaseUntil } })
        expect(run.outcomeIds).toEqual(expect.arrayContaining([original.id, other.id]))
        ids.push(run.auditId!)
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        expect(await loadSiteOutcomeDetail(site, other.id)).toMatchObject({ state: rootFails ? 'CLEAR' : 'FLAG', availabilityPageUrl: pageUrl,
          bindings: [expect.objectContaining({ latestEvidence: expect.objectContaining({ auditId: run.auditId,
            disposition: rootFails ? 'SUCCEEDED' : 'FAILED' }) })] })
      }
      const first = await prisma.flag.findFirstOrThrow({ where: { auditId: ids[0], checkId: 'outcome-availability-failed' }, include: { improvementOccurrence: true } })
      const second = await prisma.flag.findFirstOrThrow({ where: { auditId: ids[1], checkId: 'outcome-availability-failed' }, include: { improvementOccurrence: true } })
      expect(first).toMatchObject({ status: 'FIXED', resolvedInId: ids[1] })
      expect(second.status).toBe('OPEN')
      expect(second.pageUrl).toBe(pageUrl)
      expect(first.fingerprint).not.toBe(second.fingerprint)
      expect(first.improvementOccurrence!.improvementId).not.toBe(second.improvementOccurrence!.improvementId)
      expect(await prisma.outcomeAssessment.findMany({ where: { auditId: ids[1] }, select: { outcomeId: true, state: true } })).toEqual(expect.arrayContaining([
        { outcomeId: original.id, state: 'CLEAR' }, { outcomeId: other.id, state: 'FLAG' },
      ]))
      await vi.waitFor(async () => expect(await loadPageWatchActivation(startedAt)).toMatchObject({
        awaitingSchedule: 0, awaitingResult: 0, settledWithoutProof: 0, firstClear: 1, firstFlag: 0, terminalExecutions: 1,
      }))
    } finally { availabilityStatus = 200; otherAvailabilityStatus = 200; transport.mockRestore() }
  }), 30_000)

  it('alerts on a newly failed binding while another binding stays open', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), root = origin + '/', peer = origin + '/independent-page'
    try {
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      await prisma.outcomeExecutionBinding.create({ data: { outcomeId: outcome.id, key: 'other-page', mechanism: 'HTTP_AVAILABILITY',
        required: true, config: { startUrl: peer, expectedSelector: 'body' } } })
      await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'FLAGS' } })
      async function observe(step: string, primary: number, sibling: number) {
        availabilityStatus = primary; otherAvailabilityStatus = sibling
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'binding-watch:' + step })
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: run.auditId! } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })
        return { audit, run, diff: await getFlagDiffSummary(audit.parentId, audit.id) }
      }
      const first = await observe('initial', 503, 200)
      expect(first.diff).toMatchObject({ newIssues: [{ pageUrl: root }], unchanged: [], regressed: [] })
      const blocked = await observe('sibling-blocked', 503, 403)
      expect(blocked.diff).toMatchObject({ newIssues: [], unchanged: [{ pageUrl: root }], regressed: [] })
      const added = await observe('new-sibling', 503, 503)
      expect(added.diff).toMatchObject({ newIssues: [{ pageUrl: peer }], unchanged: [{ pageUrl: root }], regressed: [] })
      expect(added.audit.watchRegressionCount).toBe(1)
      const repeated = await observe('both-continue', 503, 503)
      expect(repeated.diff).toMatchObject({ newIssues: [], regressed: [] })
      expect(repeated.diff.unchanged.map(flag => flag.pageUrl).sort()).toEqual([root, peer].sort())
      expect(repeated.audit.watchRegressionCount).toBe(0)
      const unknown = await observe('both-blocked', 403, 403)
      expect(await getOwnedRun(userId, unknown.run.runId)).toMatchObject({ result: 'COULD_NOT_VERIFY' })
      expect(unknown.diff.inconclusive.map(flag => flag.pageUrl).sort()).toEqual([root, peer].sort())
    } finally { availabilityStatus = 200; otherAvailabilityStatus = 200; transport.mockRestore() }
  }), 60_000)

  it.each(['together', 'separately'] as const)('distinguishes first failures and recurrences across completed Outcome incidents when bindings fail %s', async order => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), root = origin + '/', peer = origin + '/independent-page'
    try {
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      const peerBinding = await prisma.outcomeExecutionBinding.create({ data: { outcomeId: outcome.id, key: 'other-page', mechanism: 'HTTP_AVAILABILITY',
        required: true, config: { startUrl: peer, expectedSelector: 'body' } } })
      await prisma.project.update({ where: { id: projectId }, data: { notificationLevel: 'FLAGS' } })
      async function observe(step: string, primary: number, sibling: number) {
        availabilityStatus = primary; otherAvailabilityStatus = sibling
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'binding-history:' + step })
        const auditId = run.auditId!
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: auditId } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
        return { auditId, diff: await outcomeMonitoringDiff(auditId) }
      }
      const initial = await observe('primary-failure', 503, 200)
      expect(initial.diff).toMatchObject({ newIssues: [{ pageUrl: root }], regressed: [] })
      const recovered = await observe('primary-recovery', 200, 200)
      expect(recovered.diff).toMatchObject({ fixed: [{ pageUrl: root }] })
      await observe('healthy-again', 200, 200)
      const together = order === 'together'
      const firstPeer = await observe('peer-first-failure', together ? 503 : 200, 503)
      const newPeer = { pageUrl: peer, status: 'OPEN' }, returnedRoot = { pageUrl: root, status: 'REGRESSED' }
      expect(firstPeer.diff).toMatchObject({ newIssues: [newPeer], regressed: together ? [returnedRoot] : [] })
      const both = together ? firstPeer : await observe('primary-returns', 503, 503)
      expect(both.diff).toMatchObject({ newIssues: together ? [newPeer] : [], regressed: [returnedRoot], unchanged: together ? [] : [{ pageUrl: peer }] })
      expect(await prisma.audit.findUnique({ where: { id: both.auditId } })).toMatchObject({ watchRegressionCount: together ? 2 : 1 })
      expect(await prisma.flag.findFirst({ where: { auditId: both.auditId, pageUrl: root }, include: { improvementOccurrence: true } }))
        .toMatchObject({ status: 'REGRESSED', improvementOccurrence: { kind: 'REGRESSED' } })
      const repeated = await observe('both-still-failing', 503, 503)
      expect(repeated.diff).toMatchObject({ newIssues: [], regressed: [] })
      expect(repeated.diff?.unchanged.map(flag => flag.pageUrl).sort()).toEqual([root, peer].sort())
      const bothRecovered = await observe('both-recovered', 200, 200)
      expect(bothRecovered.diff?.fixed.map(flag => flag.pageUrl).sort()).toEqual([root, peer].sort())
      await prisma.outcomeExecutionBinding.update({ where: { id: peerBinding.id }, data: { version: { increment: 1 } } })
      const changed = await observe('peer-new-version', 200, 503)
      expect(changed.diff).toMatchObject({ newIssues: [{ pageUrl: peer, status: 'OPEN' }], regressed: [] })
    } finally { availabilityStatus = 200; otherAvailabilityStatus = 200; transport.mockRestore() }
  }), 60_000)

  it.each([503, 403])('verifies the repaired binding while the sibling returns HTTP %s', async siblingStatus => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), root = origin + '/', peer = origin + '/independent-page'
    try {
      const outcome = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' } })
      await prisma.outcomeExecutionBinding.create({ data: { outcomeId: outcome.id, key: 'other-page', mechanism: 'HTTP_AVAILABILITY',
        required: true, config: { startUrl: peer, expectedSelector: 'body' } } })
      availabilityStatus = 503; otherAvailabilityStatus = 503
      const before = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'paired-source' })
      async function settled(id: string) {
        await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 15_000, interval: 100 })
      }
      await settled(before.auditId!)
      const original = await prisma.flag.findFirstOrThrow({ where: { auditId: before.auditId!, pageUrl: root, checkId: 'outcome-availability-failed' } })
      const sibling = await prisma.flag.findFirstOrThrow({ where: { auditId: before.auditId!, pageUrl: peer, checkId: 'outcome-availability-failed' } })
      const attempt = await recordSiteFlagFix({ siteId: projectId, userId, flagId: original.id,
        idempotencyKey: 'paired-repair', changeSummary: 'Restore the original public page' })
      availabilityStatus = 200
      otherAvailabilityStatus = siblingStatus
      const verify = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, userId,
        flagId: original.id, attemptId: attempt.attemptId, idempotencyKey: 'paired-recheck' })
      if (!verify.ok || !('verificationAuditId' in verify)) throw new Error('Binding verification was not admitted')
      await settled(verify.verificationAuditId!)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempt.attemptId } }))
        .toMatchObject({ outcome: 'IMPROVED', comparable: true, verificationAuditId: verify.verificationAuditId })
      expect(await getOwnedRun(userId, verify.runId)).toMatchObject({ result: 'CLEAR', outcomes: [{ outcomeId: outcome.id,
        result: siblingStatus === 503 ? 'FLAG' : 'COULD_NOT_VERIFY' }] })
      expect(await outcomeMonitoringDiff(verify.verificationAuditId!)).toMatchObject({ fixed: [{ id: original.id }] })
      if (siblingStatus === 403) expect(await outcomeMonitoringDiff(verify.verificationAuditId!)).toMatchObject({
        inconclusive: [{ id: sibling.id }],
      })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'FIXED', resolvedInId: verify.verificationAuditId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: sibling.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      const site = (await loadSiteRecord(projectId))!
      expect((await loadSiteFlags(site)).map(flag => flag.pageUrl)).toEqual([peer])
      expect((await loadSiteResolvedFlags(site)).map(flag => flag.sourceFlagId)).toContain(original.id)
      async function watch(step: string, primary: number, secondary: number) {
        availabilityStatus = primary; otherAvailabilityStatus = secondary
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [outcome.id], source: 'WATCH', idempotencyKey: 'paired-' + step })
        await settled(run.auditId!)
        return run.auditId!
      }
      const blocked = await watch('blocked-after-repair', 403, 403)
      expect(await outcomeMonitoringDiff(blocked)).toMatchObject({ fixed: [], inconclusive: [{ pageUrl: peer }] })
      const recurrent = await watch('recurrence', 503, 503)
      const returned = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrent, pageUrl: root } })
      const ongoing = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrent, pageUrl: peer } })
      expect(returned).toMatchObject({ fingerprint: original.fingerprint, status: 'REGRESSED' })
      expect(ongoing).toMatchObject({ status: 'OPEN' })
      expect(await outcomeMonitoringDiff(recurrent)).toMatchObject({ regressed: [{ id: returned.id }], unchanged: [{ id: ongoing.id }] })
      const mixed = await watch('recurrence-blocked', 403, 503)
      expect(await outcomeMonitoringDiff(mixed)).toMatchObject({ inconclusive: [{ id: returned.id }], unchanged: [{ pageUrl: peer }] })
      const cleared = await watch('both-recovered', 200, 200)
      expect((await outcomeMonitoringDiff(cleared))?.fixed.map(flag => flag.pageUrl).sort()).toEqual([root, peer].sort())
      const afterRecovery = await watch('blocked-after-both-recovered', 403, 403)
      expect(await outcomeMonitoringDiff(afterRecovery)).toMatchObject({ fixed: [], inconclusive: [] })
      expect(await outcomeMonitoringDiff(mixed)).toMatchObject({ inconclusive: [{ id: returned.id }] })
    } finally { availabilityStatus = 200; otherAvailabilityStatus = 200; transport.mockRestore() }
  }), 60_000)

  it.skipIf(process.env.FIX_INTENTS_DB_REQUIRED !== 'true')('follows authenticated MCP repair handoffs through independent worker proof and consistent Flag state', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/headers'
    const owner = 'mcp-repair-owner-' + suffix, siteId = 'mcp-repair-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'MCP repair fixture', url: origin, canonicalHost: 'example.com' } })
    async function credential(accountId: string, scopes: string[]) {
      const generated = generateApiKey()
      const stored = await prisma.apiKey.create({ data: { userId: accountId, name: 'Disposable MCP proof', scopes,
        keyHash: generated.keyHash, prefix: generated.prefix, lastFour: generated.lastFour, expiresAt: new Date(Date.now() + 60_000) } })
      return { id: stored.id, raw: generated.rawKey }
    }
    const writer = await credential(owner, ['sites:read', 'flags:write', 'runs:read'])
    const reader = await credential(owner, ['sites:read', 'flags:read', 'runs:read'])
    const stranger = await credential(userId, ['flags:read'])
    let sequence = 0
    async function call(key: string, tool: string, args: Record<string, unknown>) {
      const endpoint = getAppUrl() + '/api/mcp'
      const response = await handleMcpPost(new NextRequest(endpoint, { method: 'POST', headers: {
        authorization: 'Bearer ' + key, host: new URL(endpoint).host, 'content-type': 'application/json', accept: 'application/json',
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION, 'Mcp-Method': 'tools/call', 'Mcp-Name': tool,
      }, body: JSON.stringify({ jsonrpc: '2.0', id: ++sequence, method: 'tools/call', params: { name: tool, arguments: args, _meta: {
        'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION,
        'io.modelcontextprotocol/clientInfo': { name: 'local-worker-proof', version: '1.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      } } }) }))
      const body = await response.json() as { result?: { isError?: boolean; structuredContent?: Record<string, unknown> }; error?: unknown }
      return { response, body }
    }
    async function invoke(tool: string, args: Record<string, unknown>, key = writer.raw) {
      const { response, body } = await call(key, tool, args)
      expect(response.status, JSON.stringify(body)).toBe(200)
      expect(body.result?.isError, JSON.stringify(body)).not.toBe(true)
      expect(body.result?.structuredContent).toBeDefined()
      return body.result!.structuredContent!
    }
    try {
      headerMode = 'partial'
      const document = await collectDocument(pageUrl, Date.now() + 8000)
      const finding = runSecurityHeaderChecks(pageUrl, document.headers).find(flag => flag.checkId === 'security-hsts-too-short')!
      const source = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url: pageUrl, status: 'COMPLETED',
        isPublic: false, startedAt: new Date(), completedAt: new Date(), reportCompleteness: 'PARTIAL' } })
      await persistControlledNativeSource(source.id, [{ ...finding, pageUrl }], { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'security-hsts-too-short': 1 })
      await materializeAttentionForAudit(source.id)
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: finding.checkId }, include: { improvementOccurrence: true } })
      const flagId = flag.improvementOccurrence!.improvementId
      const retrieved = await invoke(MCP_TOOLS.getFlag.name, { siteId, flagId }, reader.raw)
      expect(retrieved.flag).toMatchObject({
        sourceFlagId: flag.id, status: 'PROPOSED', verificationState: 'still_open', sourceAuditId: source.id, affectedPaths: [pageUrl],
      })
      const brief = repairBriefSchema.parse(retrieved.repairBrief)
      const change = { ...brief.verification.afterDeployment.arguments, idempotencyKey: 'mcp-repair-intent', changeSummary: 'Restore the recorded response header' }
      const denied = await call(reader.raw, MCP_TOOLS.recordFix.name, change)
      expect(denied.response.status).toBe(403)
      expect(denied.body.error).toMatchObject({ data: { code: 'INSUFFICIENT_SCOPE' } })
      expect(await prisma.improvementAttempt.count({ where: { improvementId: flagId } })).toBe(0)
      const changed = await call(writer.raw, MCP_TOOLS.recordFix.name, { ...change, expectedContextHash: '0'.repeat(64) })
      expect(changed.body.result).toMatchObject({ isError: true, structuredContent: { error: { code: 'REPAIR_CONTEXT_CHANGED', action: 'prepare_new_prompt' } } })
      expect(await prisma.improvementAttempt.count({ where: { improvementId: flagId } })).toBe(0)
      const recorded = await invoke(MCP_TOOLS.recordFix.name, change)
      const next = recorded.next as { tool: string; arguments: Record<string, unknown> }
      expect(next.arguments.idempotencyKey).toBe('flag-verify:' + recorded.attemptId)
      expect((await invoke(MCP_TOOLS.recordFix.name, change)).next).toEqual(next)
      headerMode = 'healthy'
      const accepted = await invoke(next.tool, next.arguments)
      const pending = accepted.next as { tool: string; arguments: Record<string, unknown> }
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: accepted.auditId as string } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      expect(await invoke(pending.tool, pending.arguments, reader.raw)).toMatchObject({ result: 'CLEAR', scope: 'DIAGNOSTIC', completionState: 'FULL' })
      expect((await invoke(MCP_TOOLS.getFlag.name, { siteId, flagId: flag.id }, reader.raw)).flag).toMatchObject({
        sourceFlagId: flag.id, status: 'FIXED', verificationState: 'verified', sourceAuditId: source.id,
        attempts: expect.arrayContaining([expect.objectContaining({ id: recorded.attemptId, outcome: 'IMPROVED', comparable: true })]),
      })
      expect(await invoke(MCP_TOOLS.recordFix.name, change)).toMatchObject({ attemptId: recorded.attemptId, sourceAuditId: source.id, outcome: 'IMPROVED' })
      expect(await invoke(next.tool, next.arguments)).toMatchObject({ runId: accepted.runId, auditId: accepted.auditId })
      expect(await prisma.improvementAttempt.count({ where: { improvementId: flagId } })).toBe(1)
      expect(await prisma.runRequest.count({ where: { projectId: siteId } })).toBe(1)
      const privateRead = await call(stranger.raw, MCP_TOOLS.getFlag.name, { siteId, flagId })
      expect(privateRead.body.result).toMatchObject({ isError: true, structuredContent: { status: 'ERROR', error: { code: 'NOT_FOUND' } } })
      expect(await prisma.mcpInteraction.findFirst({ where: { apiKeyId: stranger.id, tool: MCP_TOOLS.getFlag.name },
        orderBy: { createdAt: 'desc' }, select: { success: true, errorCode: true } })).toEqual({ success: false, errorCode: 'NOT_FOUND' })
      await prisma.apiKey.update({ where: { id: reader.id }, data: { revokedAt: new Date() } })
      expect((await call(reader.raw, MCP_TOOLS.getFlag.name, { siteId, flagId })).response.status).toBe(401)
    } finally {
      headerMode = 'failed'
      await prisma.apiKey.delete({ where: { id: stranger.id } })
      await prisma.user.delete({ where: { id: owner } })
      transport.mockRestore()
    }
  }, 30_000)

  it.skipIf(process.env.FIX_INTENTS_DB_REQUIRED !== 'true').each(['incident', 'capture'] as const)
    ('verifies the frozen repair scope after monitoring advances a durable issue to another page: %s', async address => {
    const transport = fixtureTransport(), originalUrl = origin + '/headers', laterUrl = origin + '/headers-other'
    const owner = 'frozen-source-owner-' + suffix, siteId = 'frozen-source-site-' + suffix
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Frozen repair scope', url: origin, canonicalHost: 'example.com' } })
    try {
      headerMode = 'partial'
      async function observe(url: string) {
        const document = await collectDocument(url, Date.now() + 8000)
        const finding = runSecurityHeaderChecks(url, document.headers).find(flag => flag.checkId === 'security-hsts-too-short')!
        const audit = await prisma.audit.create({ data: { projectId: siteId, userId: owner, url, status: 'COMPLETED',
          isPublic: false, startedAt: new Date(), completedAt: new Date(), reportCompleteness: 'PARTIAL' } })
        await persistControlledNativeSource(audit.id, [{ ...finding, pageUrl: url }], { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'security-hsts-too-short': 1 })
        await materializeAttentionForAudit(audit.id)
        return prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, checkId: finding.checkId }, include: { improvementOccurrence: true } })
      }
      const original = await observe(originalUrl), incidentId = original.improvementOccurrence!.improvementId
      const before = address === 'incident' ? await recordSiteFlagFix({ siteId, userId: owner, flagId: incidentId,
        idempotencyKey: 'frozen-source-fix', changeSummary: 'Repair the recorded original response' }) : null
      const later = await observe(laterUrl)
      const fix = before ?? await recordSiteFlagFix({ siteId, userId: owner, flagId: original.id,
        idempotencyKey: 'frozen-source-fix', changeSummary: 'Repair the displayed original response' })
      expect(later.improvementOccurrence!.improvementId).toBe(incidentId)
      expect(await loadSiteFlagDetail((await loadSiteRecord(siteId))!, incidentId)).toMatchObject({ sourceAuditId: later.auditId, pageUrl: laterUrl })
      await expect(executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: later.id, attemptId: fix.attemptId,
        source: 'MCP', idempotencyKey: 'wrong-raw-source' })).rejects.toMatchObject({ status: 409 })
      headerMode = 'healthy'
      if (address === 'capture') await getAuditTaskQueue('http').pause()
      const run = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: address === 'capture' ? original.id : incidentId,
        attemptId: fix.attemptId, source: address === 'capture' ? 'WEB' : 'MCP' })
      if (!run.ok || !('verificationAuditId' in run)) throw new Error('Frozen source verification was not admitted')
      expect(run.parentAuditId).toBe(original.auditId)
      expect(run.flagId).toBe(address === 'capture' ? original.id : incidentId)
      if (address === 'capture') {
        const observations = mergeSupportingObservations([
          readSupportingObservations(original.supportingObservations)!, readSupportingObservations(later.supportingObservations)!,
        ])
        await prisma.flag.update({ where: { id: original.id }, data: { affectedPaths: [originalUrl, laterUrl],
          evidenceTargets: observations.items.flatMap(item => item.evidenceTargets), supportingObservations: observations } })
        await getAuditTaskQueue('http').resume()
      }
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: run.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      expect(readExecutionSpec((await prisma.audit.findUniqueOrThrow({ where: { id: run.verificationAuditId! } })).executionSpec))
        .toMatchObject({ scope: 'DIAGNOSTIC', targetUrl: originalUrl, verificationTarget: { parentAuditId: original.auditId, attemptId: fix.attemptId } })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
        sourceAuditId: original.auditId, outcome: 'IMPROVED', comparable: true, verificationAuditId: run.verificationAuditId,
      })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject(address === 'capture'
        ? { status: 'OPEN', resolvedInId: null }
        : { status: 'FIXED', resolvedInId: run.verificationAuditId })
      const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: run.verificationAuditId!,
        targetKey: 'check:security-hsts-too-short' } })
      expect(checkVerifierSchema.parse(receipt.detail)).toMatchObject({ verdict: 'passed', pageUrl: originalUrl })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: later.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      const currentSite = (await loadSiteRecord(siteId))!
      expect(await loadSiteFlagDetail(currentSite, incidentId)).toMatchObject({ sourceAuditId: later.auditId,
        status: 'PROPOSED', verificationState: 'still_open' })
      expect(await loadSiteFlags(currentSite)).toEqual(expect.arrayContaining([expect.objectContaining({
        id: incidentId, sourceFlagId: later.id, status: 'PROPOSED',
      })]))
      expect(await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: address === 'capture' ? original.id : incidentId,
        attemptId: fix.attemptId, source: address === 'capture' ? 'WEB' : 'MCP' }))
        .toMatchObject({ runId: run.runId, verificationAuditId: run.verificationAuditId, attemptId: fix.attemptId,
          flagId: address === 'capture' ? original.id : incidentId })
      await expect(executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: later.id, attemptId: fix.attemptId,
        source: 'MCP' })).rejects.toMatchObject({ status: 409 })
      expect(await prisma.runRequest.count({ where: { projectId: siteId } })).toBe(1)
      expect(await getOwnedRun(owner, run.runId)).toMatchObject({ result: 'CLEAR', completionState: 'FULL' })
      expect(await getOwnedRun('other-owner', run.runId)).toBeNull()
    } finally {
      headerMode = 'failed'
      await getAuditTaskQueue('http').resume()
      await prisma.user.delete({ where: { id: owner } })
      transport.mockRestore()
    }
  }, 30_000)

  it.skipIf(process.env.FIX_INTENTS_DB_REQUIRED !== 'true')('preserves immutable fix intents under concurrent retries, later repairs and exact worker reconciliation', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/headers'
    try {
      headerMode = 'partial'
      const document = await collectDocument(pageUrl, Date.now() + 8000)
      const finding = runSecurityHeaderChecks(pageUrl, document.headers).find(flag => flag.checkId === 'security-hsts-too-short')!
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED',
        startedAt: new Date(), completedAt: new Date(), reportCompleteness: 'PARTIAL' } })
      await persistControlledNativeSource(source.id, [{ ...finding, pageUrl }], { MESSAGE: null, EXPERIENCE: null, REACH: null }, { 'security-hsts-too-short': 1 })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: finding.checkId } })
      const input = { siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'immutable-fix:first',
        changeSummary: 'Restore the original HSTS responsibility', commitReference: 'fixture-commit-one', deploymentReference: 'fixture-deploy-one', client: 'mcp' }
      const results = await Promise.all(Array.from({ length: 8 }, () => recordSiteFlagFix(input)))
      expect(new Set(results.map(result => result.attemptId)).size).toBe(1)
      const firstId = results[0].attemptId
      const initial = await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: firstId } })
      expect(initial).toMatchObject({ idempotencyKey: input.idempotencyKey, commitReference: input.commitReference,
        changeSummary: input.changeSummary, deploymentReference: input.deploymentReference, outcome: null, verificationAuditId: null, frozen: true })
      await expect(prisma.improvementAttempt.update({ where: { id: firstId }, data: { changeSummary: 'A forbidden metadata overwrite' } }))
        .rejects.toThrow('Recorded improvement attempt intent is immutable')
      expect(await prisma.improvementAttempt.update({ where: { id: firstId }, data: { frozen: false } })).toMatchObject({ frozen: true })
      expect(await prisma.improvementAttempt.count({ where: { improvementId: initial.improvementId } })).toBe(1)
      expect(await prisma.improvementCycleEvent.count({ where: { attemptId: firstId, type: 'ATTEMPTED' } })).toBe(1)
      expect(await loadSiteFlagDetail((await loadSiteRecord(projectId))!, flag.id)).toMatchObject({ verifying: false, verificationState: 'unverified' })
      expect((await loadSiteFlagDetail((await loadSiteRecord(projectId))!, flag.id))?.attempts[0]).toMatchObject({
        commitReference: input.commitReference, deploymentReference: input.deploymentReference, sourceAuditId: source.id,
      })
      expect(await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId })).toMatchObject({
        attemptId: firstId, changeSummary: input.changeSummary, commitReference: input.commitReference,
      })
      await getAuditTaskQueue('http').pause()
      const firstRun = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        attemptId: firstId, source: 'MCP', idempotencyKey: 'immutable-verify:first' })
      if (!firstRun.ok || !('verificationAuditId' in firstRun)) throw new Error('Verification was not admitted')
      expect(await loadSiteFlagDetail((await loadSiteRecord(projectId))!, flag.id)).toMatchObject({ verifying: true })
      const second = await recordSiteFlagFix({ ...input, idempotencyKey: 'immutable-fix:second',
        changeSummary: 'A later declared repair', commitReference: 'fixture-commit-two', deploymentReference: 'fixture-deploy-two' })
      expect(second.attemptId).not.toBe(firstId)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: firstId } })).toMatchObject({
        changeSummary: input.changeSummary, commitReference: input.commitReference, verificationAuditId: firstRun.verificationAuditId,
      })
      headerMode = 'healthy'; await getAuditTaskQueue('http').resume()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: firstRun.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: firstId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: second.attemptId } })).toMatchObject({ outcome: null, verificationAuditId: null })
      expect(await prisma.improvement.findUniqueOrThrow({ where: { id: initial.improvementId } })).toMatchObject({ status: 'READY_TO_VERIFY' })
      expect(await recordSiteFlagFix(input)).toMatchObject({ attemptId: firstId, outcome: 'IMPROVED', verificationAuditId: firstRun.verificationAuditId })
      await expect(recordSiteFlagFix({ ...input, commitReference: 'different-commit' })).rejects.toMatchObject({ code: 'FIX_INTENT_MISMATCH', status: 409 })
      expect(await prisma.improvementAttempt.count({ where: { improvementId: initial.improvementId } })).toBe(2)
      const replay = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        attemptId: firstId, source: 'MCP', idempotencyKey: 'immutable-verify:first' })
      expect(replay).toMatchObject({ runId: firstRun.runId, verificationAuditId: firstRun.verificationAuditId, attemptId: firstId })
      const secondRun = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        attemptId: second.attemptId, source: 'MCP', idempotencyKey: 'immutable-verify:second' })
      if (!secondRun.ok || !('verificationAuditId' in secondRun)) throw new Error('Later verification was not admitted')
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: secondRun.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: second.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.improvement.findUniqueOrThrow({ where: { id: initial.improvementId } })).toMatchObject({ status: 'VERIFIED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: firstRun.verificationAuditId })
      expect(await prisma.improvementCycleEvent.count({ where: { attemptId: firstId, type: 'ATTEMPTED' } })).toBe(1)
      expect(await prisma.improvementCycleEvent.count({ where: { attemptId: second.attemptId, type: 'ATTEMPTED' } })).toBe(1)
      expect(await loadSiteFlagDetail((await loadSiteRecord(projectId))!, flag.id)).toMatchObject({ verifying: false })
      // Web verification records an implicit fix. Replay validates that same
      // declaration after completion, without creating another attempt or run.
      const web = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        source: 'WEB', idempotencyKey: 'immutable-verify:web', changeSummary: 'An independent web readiness request' })
      if (!web.ok || !('verificationAuditId' in web)) throw new Error('Web verification was not admitted')
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: web.verificationAuditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      expect(await executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        source: 'WEB', idempotencyKey: 'immutable-verify:web', changeSummary: 'An independent web readiness request' }))
        .toMatchObject({ runId: web.runId, attemptId: web.attemptId })
      await expect(executeSiteCommand({ type: 'VERIFY_FLAG', siteId: projectId, flagId: flag.id, userId,
        source: 'WEB', idempotencyKey: 'immutable-verify:web', changeSummary: 'A changed declaration under the old key' })).rejects.toMatchObject({ status: 409 })
      expect(await prisma.improvementAttempt.count({ where: { improvementId: initial.improvementId } })).toBe(3)
      await expect(recordSiteFlagFix({ ...input, userId: 'other-owner' })).rejects.toThrow('Site not found')
    } finally { headerMode = 'failed'; await getAuditTaskQueue('http').resume(); transport.mockRestore() }
  }, 60_000)

  it('executes registered structure and control identifier responsibilities through native collection, repair and recurrence', async () => {
    releaseResources()
    const transport = fixtureTransport(), owner = userId + '-structure', site = projectId + '-structure'
    const pageUrl = origin + '/structure', missingUrl = origin + '/structure-missing'
    const expected = ['axe-duplicate-id-active', 'heading-order-skipped', 'axe-landmark-banner', 'axe-landmark-contentinfo', 'axe-landmark-main',
      'axe-landmark-duplicate', 'axe-landmark-one-main', 'axe-missing-h1']
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: site, userId: owner, name: 'Page structure checking', url: pageUrl, canonicalHost: 'example.com' } })
    // This seed supplies discovered URLs only, without a passing observation.
    await prisma.audit.create({ data: { projectId: site, userId: owner, url: pageUrl, status: 'COMPLETED', completedAt: new Date(), reportCompleteness: 'PARTIAL',
      executionSpec: { version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl: pageUrl, environment: 'production', checks: {}, outcomes: [], verificationTarget: null },
      pages: { create: [pageUrl, missingUrl].map((url, position) => ({ url, normalizedUrl: url, role: position ? 'linked' : 'primary', position, status: 'COMPLETED' })) } } })
    try {
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      async function complete(auditId: string) {
        await vi.waitFor(async () => expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } }))
          .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 40_000, interval: 200 })
      }
      async function category(phase: string) {
        const run = await requestSiteRun({ projectId: site, userId: owner, scope: 'CATEGORY', categoryArea: 'accessibility', source: 'WEB', outcomeIds: [], idempotencyKey: 'structure:' + phase })
        await complete(run.auditId!)
        expect(await prisma.auditExecutionTask.count({ where: { auditId: run.auditId!, workKind: 'http' } })).toBe(0)
        return run.auditId!
      }
      // An unrelated raw-HTTP queue outage cannot block native Accessibility.
      await getAuditTaskQueue('http').pause()
      const source = await category('source')
      const flags = await prisma.flag.findMany({ where: { auditId: source, checkId: { in: expected } } })
      expect(flags.map(flag => flag.checkId).sort()).toEqual([...expected].sort())
      for (const flag of flags) expect(flag).toMatchObject({ verificationRule: expect.stringContaining('Accessibility observation'),
        evidenceTargets: expect.arrayContaining([expect.objectContaining({ context: expect.stringContaining('accessibility:axe:desktop:') })]) })
      async function verify(flag: typeof flags[number], phase: string) {
        const fix = await recordSiteFlagFix({ siteId: site, flagId: flag.id, userId: owner, idempotencyKey: 'structure-fix:' + phase + ':' + flag.checkId,
          changeSummary: 'Restore the recorded landmark or heading responsibility' })
        const run = await requestSiteRun({ projectId: site, userId: owner, outcomeIds: [], source: 'WEB', idempotencyKey: 'structure-verify:' + phase + ':' + flag.checkId,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId: flag.checkId!, parentAuditId: source, attemptId: fix.attemptId } })
        await complete(run.auditId!)
        return { auditId: run.auditId!, attempt: await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } }) }
      }
      const main = flags.find(flag => flag.checkId === 'axe-landmark-one-main')!
      expect((await verify(main, 'unchanged')).attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      structureUnavailable = true
      expect((await verify(main, 'unavailable')).attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: main.id } })).toMatchObject({ status: 'OPEN', resolvedInId: null })
      structureUnavailable = false; structureHealthy = true
      for (const flag of flags) {
        const repaired = await verify(flag, 'repaired')
        expect(repaired.attempt, flag.checkId!).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
      }
      structureHealthy = false
      const repeated = await category('recurrence')
      for (const flag of flags) {
        const recurrence = await prisma.flag.findFirstOrThrow({ where: { auditId: repeated, checkId: flag.checkId } })
        const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
        expect(recurrence).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
        expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurrence.id } })).toMatchObject({ improvementId: original.improvementId })
      }
    } finally { structureHealthy = false; structureUnavailable = false; await getAuditTaskQueue('http').resume(); await prisma.user.delete({ where: { id: owner } }); transport.mockRestore() }
  }, 240_000)

  it.skipIf(process.env.ACCESSIBILITY_DB_REQUIRED !== 'true')('proves independent Accessibility rule repair, unresolved contrast, affected pages and recurrence through Chromium and workers', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/accessibility', other = origin + '/accessibility-linked'
    try {
      await getAuditTaskQueue('browser').resume()
      const captures = await Promise.all([pageUrl, other].map(url => captureScreenshots(url, 'accessibility-source', undefined,
        { runFlow: false, captureMedia: false, deadline: Date.now() + 12_000 })))
      const flags = []
      for (const [index, snapshot] of captures.entries()) {
        expect(snapshot.accessibilityEvidence?.rules.find(rule => rule.id === 'button-name')).toMatchObject({ state: 'failed' })
        const url = [pageUrl, other][index]
        const metadata = parseMetadataFromHtml(snapshot.desktopHtml!, snapshot.desktopFinalUrl!)
        const checked = await runAllChecks(url, metadata, null, null, snapshot.consoleErrors, undefined, snapshot.captureMetrics,
          snapshot.responseHeaders, snapshot.axeViolations, true, ['accessibility'], { accessibilityEvidence: snapshot.accessibilityEvidence, renderedScope: snapshot.renderedScope })
        flags.push(...checked.flags.map(flag => ({ ...flag, pageUrl: url })))
      }
      expect(flags.map(flag => flag.checkId)).toEqual(expect.arrayContaining(['buttons-no-text', 'form-inputs-no-label', 'iframe-no-title', 'color-contrast-poor', 'axe-aria-hidden-focus']))
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', reviewDepth: 2,
        startedAt: new Date(), completedAt: new Date(), reportCompleteness: 'PARTIAL', executionSpec: { version: 1, engine: 'progressive-v1',
          targetUrl: pageUrl, environment: 'production', scope: 'SITE', checks: Object.fromEntries(flags.map(flag => [flag.checkId, 1])), outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null })
      const findings = await prisma.flag.findMany({ where: { auditId: source.id } })
      const buttons = findings.find(flag => flag.checkId === 'buttons-no-text')!, contrast = findings.find(flag => flag.checkId === 'color-contrast-poor')!
      const aria = findings.find(flag => flag.checkId === 'axe-aria-hidden-focus')!
      const fields = findings.filter(flag => flag.checkId === 'form-inputs-no-label')
      expect(fields).toHaveLength(1)
      const [field] = fields
      expect(field.evidence).toContain('Rule: label')
      expect(field.evidence).toContain('Rule: select-name')
      expect(field.evidence).toContain('#email')
      expect(field.evidence).toContain('#plan')
      expect(field.fix).toContain('Example: #email')
      expect(field.fix).toContain('Example: #plan')
      expect(field.fix).toContain('Example: #linked-plan')
      expect(field.affectedPaths).toEqual([pageUrl, other])
      const handoff = await loadSiteFlagCopyTask((await loadSiteRecord(projectId))!, field.id)
      expect(handoff.prompt).toContain('For ' + pageUrl)
      expect(handoff.prompt).toContain('For ' + other)
      expect(handoff.prompt).toContain('Example: #plan')
      expect(handoff.prompt).toContain('Example: #linked-plan')
      const embeddedLink = findings.find(flag => flag.checkId === 'links-no-text')!
      expect(embeddedLink.evidenceTargets).toEqual(expect.arrayContaining([expect.objectContaining({
        selector: expect.stringContaining('#embed ::frame '), context: expect.stringMatching(/:embedded-v1:[a-f0-9]{64}$/),
      })]))
      expect(buttons.affectedPaths).toEqual([pageUrl, other]); expect(buttons.evidenceTargets).toHaveLength(2)
      let attemptId = ''
      async function verify(flag: typeof buttons, phase: string) {
        attemptId = (await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'accessibility-fix:' + phase,
          changeSummary: 'Repair the recorded accessible controls and rule conditions' })).attemptId
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'accessibility-verify:' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl: flag.pageUrl!, checkId: flag.checkId!, parentAuditId: source.id, attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 20_000, interval: 100 }).catch(async error => {
          const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, targetKey: { startsWith: 'task:' } },
            select: { targetKey: true, workState: true, workErrorCode: true } })
          throw new Error('Accessibility verification unfinished (' + phase + '): ' + JSON.stringify(tasks), { cause: error })
        })
        return run
      }
      await verify(buttons, 'unrepaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      accessibilityNames = true
      await verify(buttons, 'partial')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      accessibilityOtherUnavailable = true
      const unavailable = await verify(buttons, 'unavailable')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: unavailable.auditId!, targetKey: 'check:buttons-no-text' } })).toBeNull()
      accessibilityOtherUnavailable = false; accessibilityOtherNames = true
      accessibilityOtherPartial = true
      const partialResponse = await verify(buttons, 'partial-response')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } }))
        .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: buttons.id } })).toMatchObject({ status: 'OPEN' })
      const partialCapture = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: partialResponse.auditId!, pageUrl: other,
        workKind: 'browser' }, orderBy: { targetKey: 'asc' } })
      expect(partialCapture).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
      const partialSnapshot = readArtifact(partialCapture.workResult, 'browser').data.snapshot
      expect(partialSnapshot).toMatchObject({ captureFailures: expect.arrayContaining([
        expect.objectContaining({ httpStatus: 206, code: 'HTTP_PARTIAL_RESPONSE' }),
      ]) })
      expect(partialSnapshot).not.toHaveProperty('accessibilityEvidence')
      accessibilityOtherPartial = false
      const repaired = await verify(buttons, 'names-repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: buttons.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
      const repairedEvidence = await prisma.audit.findUniqueOrThrow({ where: { id: repaired.auditId! }, include: { verifierExecutions: true } })
      expect(hasRecordedRecoveryEvidence({ auditId: repaired.auditId!, executionSpec: repairedEvidence.executionSpec,
        flag: findings.find(flag => flag.checkId === 'iframe-no-title')!, executions: repairedEvidence.verifierExecutions })).toBe(true)
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: contrast.id } })).toMatchObject({ status: 'OPEN' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: aria.id } })).toMatchObject({ status: 'OPEN' })
      await verify(field, 'text-input-repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } }))
        .toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: field.id } })).toMatchObject({ status: 'OPEN' })
      accessibilitySelectName = true
      await verify(field, 'primary-select-repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } }))
        .toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: field.id } })).toMatchObject({ status: 'OPEN' })
      accessibilityOtherSelectName = true
      const fieldsRepaired = await verify(field, 'select-repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } }))
        .toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: field.id } })).toMatchObject({ status: 'FIXED', resolvedInId: fieldsRepaired.auditId })
      accessibilityContrast = true; accessibilityUncertain = true
      const unresolved = await verify(contrast, 'contrast-unresolved')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: unresolved.auditId!, targetKey: 'task:p0:browser' } })
      expect(readArtifact(browser.workResult, 'browser').data.snapshot).toMatchObject({ accessibilityEvidence: {
        rules: expect.arrayContaining([{ id: 'color-contrast', state: 'incomplete', nodes: expect.any(Number) }]),
      } })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: contrast.id } })).toMatchObject({ status: 'OPEN' })
      accessibilityUncertain = false
      const contrastRepair = await verify(contrast, 'contrast-repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: contrast.id } })).toMatchObject({ status: 'FIXED', resolvedInId: contrastRepair.auditId })
      accessibilityAria = true
      const ariaRepair = await verify(aria, 'aria-repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: aria.id } })).toMatchObject({ status: 'FIXED', resolvedInId: ariaRepair.auditId })
      accessibilityEmbeddedLink = 'missing'
      const linkUnmeasured = await verify(embeddedLink, 'embedded-link-unmeasured')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } }))
        .toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      const outerPass = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: linkUnmeasured.auditId!, targetKey: 'module:accessibility' } })
      expect(outerPass.detail).toMatchObject({ assertions: expect.arrayContaining([
        expect.objectContaining({ key: 'axe:links-no-text', passed: true, complete: true }),
      ]) })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: linkUnmeasured.auditId!, targetKey: 'check:links-no-text' } })).toBeNull()
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: embeddedLink.id } })).toMatchObject({ status: 'OPEN' })
      accessibilityEmbeddedLink = 'passed'
      const linkRepaired = await verify(embeddedLink, 'embedded-link-repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } }))
        .toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: embeddedLink.id } })).toMatchObject({ status: 'FIXED', resolvedInId: linkRepaired.auditId })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: buttons.id } })
      const originalEmbedded = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: embeddedLink.id } })
      const originalFields = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: field.id } })
      accessibilityNames = false; accessibilityOtherNames = false
      accessibilitySelectName = false; accessibilityOtherSelectName = false
      accessibilityEmbeddedLink = 'failed'
      await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId, userId, outcomeIds: [], scope: 'SITE', source: 'WATCH', url: pageUrl, idempotencyKey: 'accessibility-recurrence' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, workKind: 'discovery' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 15_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['pagespeed', 'google'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, workKind: 'finalize' } }))
          .toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 30_000, interval: 100 })
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'buttons-no-text' }, include: { improvementOccurrence: true } })
      expect(repeated.status).toBe('REGRESSED')
      expect(repeated.improvementOccurrence).toMatchObject({ improvementId: original.improvementId, kind: 'REGRESSED' })
      const repeatedEmbedded = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'links-no-text' }, include: { improvementOccurrence: true } })
      expect(repeatedEmbedded).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: originalEmbedded.improvementId, kind: 'REGRESSED' } })
      const repeatedFields = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'form-inputs-no-label' }, include: { improvementOccurrence: true } })
      expect(repeatedFields).toMatchObject({ status: 'REGRESSED', improvementOccurrence: { improvementId: originalFields.improvementId, kind: 'REGRESSED' } })
      expect(repeatedFields.fix).toContain('Example: #plan')
      expect(repeatedFields.fix).toContain('Example: #linked-plan')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: buttons.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
    } finally {
      accessibilityNames = false; accessibilityOtherNames = false; accessibilityContrast = false; accessibilityAria = false
      accessibilitySelectName = false; accessibilityOtherSelectName = false
      accessibilityUncertain = false; accessibilityOtherUnavailable = false; accessibilityOtherPartial = false
      accessibilityEmbeddedLink = 'failed'
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues(); transport.mockRestore()
    }
  }), 100_000)

  it.skipIf(process.env.CONSOLE_DB_REQUIRED !== 'true')('proves scoped console failure, partial repair, unavailable captures, independent viewport failure and recurrence through Chromium and workers', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/console', other = origin + '/console-linked'
    try {
      await getAuditTaskQueue('browser').resume()
      const sourceCaptures = await Promise.all([pageUrl, other].map(url => captureScreenshots(url, 'console-source', undefined,
        { runFlow: false, captureMedia: false, consoleObservationMs: 5000, deadline: Date.now() + 24_000 })))
      const flags = sourceCaptures.flatMap((snapshot, index) => {
        expect(snapshot.consoleErrors.map(error => error.text).sort()).toEqual(['Console failure 0', 'Console failure 1', 'Unhandled page failure'])
        expect(snapshot.consoleCoverage).toMatchObject({ phase: 'page_load', desktop: { complete: true, errors: 3 }, mobile: { complete: true, errors: 3 } })
        return runConsoleChecks(snapshot.consoleErrors, snapshot.consoleCoverage).map(flag => ({ ...flag, pageUrl: [pageUrl, other][index] }))
      })
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', reviewDepth: 2,
        startedAt: new Date(), completedAt: new Date(), reportCompleteness: 'PARTIAL', executionSpec: { version: 1, engine: 'progressive-v1',
          targetUrl: pageUrl, environment: 'production', scope: 'SITE', checks: { 'console-errors-critical': 1, 'console-errors-some': 1 }, outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'console-errors-critical' } })
      expect(flag.affectedPaths).toEqual([pageUrl, other])
      expect(flag.evidenceTargets).toHaveLength(4)
      let attemptId = ''
      async function fix(phase: string) {
        attemptId = (await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'console-fix:' + phase,
          changeSummary: 'Resolve the observed browser errors on every affected page' })).attemptId
      }
      async function verify(phase: string) {
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'console-verify:' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: 'console-errors-critical', parentAuditId: source.id, attemptId } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 60_000, interval: 100 }).catch(async cause => {
          const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, targetKey: { startsWith: 'task:' } },
            select: { targetKey: true, workState: true, workErrorCode: true } })
          throw new Error('Console verification remained unfinished: ' + JSON.stringify(tasks), { cause })
        })
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })
        expect(readExecutionSpec(audit.executionSpec)?.consoleObservationMs).toBeGreaterThanOrEqual(4400)
        expect((await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, targetKey: { startsWith: 'task:' } } })).map(task => task.workKind).sort())
          .toEqual(['browser', 'browser', 'browser', 'browser', 'check', 'check', 'finalize'])
        return run
      }
      await fix('unrepaired')
      const remaining = await verify('unrepaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: remaining.auditId!, targetKey: 'check:console-errors-critical' } })).detail))
        .toMatchObject({ verdict: 'failed', source: 'browser-console' })
      consoleRootErrors = 0; consoleLinkedErrors = 1; consoleDelayMs = 0
      await fix('partial'); await verify('partial')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'OPEN' })
      consoleRootErrors = 3; consoleLinkedErrors = 0; consoleDesktopUnavailable = true
      await fix('desktop-unavailable'); const independent = await verify('desktop-unavailable')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      const browser = readBrowserEvidence(await prisma.auditExecutionTask.findMany({ where: { auditId: independent.auditId!, pageUrl, workKind: 'browser' } }))!
      expect(browser.data).toMatchObject({ metadata: null,
        snapshot: { consoleCoverage: { desktop: { complete: false }, mobile: { complete: true, errors: 3 } } } })
      expect(await prisma.flag.findFirst({ where: { auditId: independent.auditId!, checkId: 'console-errors-critical' } })).not.toBeNull()
      consoleRootErrors = 0; consoleDesktopUnavailable = false; consoleMobileUnavailable = true
      await fix('mobile-unavailable'); const unavailable = await verify('mobile-unavailable')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: unavailable.auditId!, targetKey: 'check:console-errors-critical' } })).toBeNull()
      consoleMobileUnavailable = false; consoleRedirected = true
      await fix('redirect'); const redirected = await verify('redirect')
      const redirectedBrowser = readBrowserEvidence(await prisma.auditExecutionTask.findMany({ where: { auditId: redirected.auditId!, pageUrl, workKind: 'browser' } }))!
      expect(redirectedBrowser.data.snapshot).toMatchObject({ consoleCoverage: {
        desktop: { complete: true, finalUrl: origin + '/console-redirect', errors: 0 },
        mobile: { complete: true, finalUrl: origin + '/console-redirect', errors: 0 },
      } })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      consoleRedirected = false
      await fix('repaired'); const repaired = await verify('repaired')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
      consoleRootErrors = 3; consoleLinkedErrors = 3; consoleDelayMs = 3500
      await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId, userId, outcomeIds: [], scope: 'SITE', source: 'WATCH', url: pageUrl, idempotencyKey: 'console-recurrence' })
      // Discovery follows completed observations of both viewports. It cannot
      // be required before their observation horizons have elapsed.
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: recurrence.auditId!, workKind: 'discovery' } })).toMatchObject({ workState: 'COMPLETED' })
      }, { timeout: 30_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['pagespeed', 'google'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 60_000, interval: 100 }).catch(async error => {
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: recurrence.auditId!, targetKey: { startsWith: 'task:' }, workState: { not: 'COMPLETED' } },
          select: { targetKey: true, workState: true, workErrorCode: true } })
        throw new Error('Console recurrence remained unfinished: ' + JSON.stringify(tasks), { cause: error })
      })
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'console-errors-critical' }, include: { improvementOccurrence: true } })
      expect(repeated.status).toBe('REGRESSED')
      expect(repeated.improvementOccurrence).toMatchObject({ improvementId: original.improvementId, kind: 'REGRESSED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
    } finally {
      consoleRootErrors = 3; consoleLinkedErrors = 3; consoleDelayMs = 3500
      consoleDesktopUnavailable = false; consoleMobileUnavailable = false; consoleRedirected = false; consoleFlood = false
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues(); transport.mockRestore()
    }
  }), 600_000)

  it.skipIf(process.env.CONSOLE_DB_REQUIRED !== 'true')('bounds real browser console floods without certifying a truncated observation', async () => {
    const transport = fixtureTransport()
    consoleFlood = true
    try {
      const captured = await captureScreenshots(origin + '/console', 'console-flood', undefined, { runFlow: false, captureMedia: false, deadline: Date.now() + 10_000 })
      expect(captured.consoleErrors).toHaveLength(500)
      expect(captured.consoleCoverage).toMatchObject({ messagesTruncated: true, desktop: { complete: false }, mobile: { complete: false } })
      expect(runConsoleChecks(captured.consoleErrors, captured.consoleCoverage)[0].problem).toBe('At least 500 JavaScript console errors detected')
    } finally { consoleFlood = false; transport.mockRestore() }
  }, 15_000)

  it('keeps a committed delayed console failure in care while its original analysis remains unfinished', async () => withNativeScenario(async ({ projectId, userId }) => {
    const transport = fixtureTransport(), pageUrl = origin + '/console'
    consoleRootErrors = 3; consoleDelayMs = 3500
    await getAuditTaskQueue('browser').resume()
    try {
      const checks = Object.fromEntries(['console-errors-critical', 'console-errors-some'].map(id => [id, CHECK_REGISTRY[id].version]))
      async function observe(spec: import('@/lib/sites/domain/execution-spec').ExecutionSpec) {
        const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', executionSpec: spec } })
        // Exercise the installed native collectors and console evaluator only.
        // No finalizer is admitted, so unrelated source work stays unfinished.
        await persistTaskPlan(audit.id, pageTaskPlan({ pageUrl, position: 0, primary: true, role: 'primary' }, spec)
          .filter(task => ['browser', 'check'].includes(task.kind)))
        await dispatchReadyTasks(await reconcileTasks(audit.id))
        await vi.waitFor(async () => {
          expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workState: { not: 'COMPLETED' } } })).toBe(0)
          expect(await prisma.flag.findFirst({ where: { auditId: audit.id, checkId: 'console-errors-critical' } })).not.toBeNull()
        }, { timeout: 25_000, interval: 100 })
        expect(await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).toMatchObject({ status: 'CHECKING', completedAt: null })
        return audit.id
      }
      const original = await observe({ version: 1, engine: 'progressive-v1', browserCollection: 'per-profile-v1', scope: 'SITE',
        targetUrl: pageUrl, environment: 'production', checks, outcomes: [], verificationTarget: null, consoleObservationMs: 5000 })
      const finding = await prisma.flag.findFirstOrThrow({ where: { auditId: original, checkId: 'console-errors-critical' } })
      const minimumMs = consoleObservationMinimum(finding.evidenceTargets)
      expect(minimumMs).toBeGreaterThanOrEqual(4400)
      const care = await buildExecutionSpec({ projectId, targetUrl: pageUrl, environment: 'production', scope: 'SITE', outcomes: [] })
      // Care retains both the admitted five-second window and any later
      // recorded failure horizon, rather than shortening either obligation.
      expect(care.consoleObservationScopes?.find(scope => scope.pageUrl === pageUrl)?.minimumMs).toBe(Math.max(5000, minimumMs))
      const repeated = await observe({ ...care, checks })
      expect(repeated).not.toBe(original)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: original } })).toMatchObject({ status: 'CHECKING', completedAt: null })
      const receipt = checkReceiptSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: {
        auditId: repeated, targetKey: 'module:console',
      } })).detail)
      expect(receipt.assertions.some(assertion => assertion.passed === false && assertion.complete !== false)).toBe(true)
    } finally { consoleRootErrors = 3; consoleDelayMs = 3500; transport.mockRestore() }
  }), 60_000)

  it.skipIf(process.env.CONSOLE_DB_REQUIRED !== 'true')('observes the complete console horizon after a delayed client navigation', async () => {
    const transport = fixtureTransport()
    consoleRedirected = true; consoleRedirectDelayMs = 2500; consoleRootErrors = 0
    try {
      const captured = await captureScreenshots(origin + '/console', 'console-delayed-navigation', undefined,
        { runFlow: false, captureMedia: false, consoleObservationMs: 5000, deadline: Date.now() + 24_000 })
      expect(captured.consoleCoverage).toMatchObject({ desktop: { complete: true, finalUrl: origin + '/console-redirect', errors: 0 },
        mobile: { complete: true, finalUrl: origin + '/console-redirect', errors: 0 } })
      expect(captured.consoleCoverage!.desktop.observedMs).toBeGreaterThanOrEqual(5000)
      expect(captured.consoleCoverage!.mobile.observedMs).toBeGreaterThanOrEqual(5000)
    } finally { consoleRedirected = false; consoleRedirectDelayMs = 0; consoleRootErrors = 3; transport.mockRestore() }
  }, 30_000)

  it('publishes preview findings and settles desktop capture while mobile collection waits, then joins console evidence without duplicates', async () => withNativeScenario(async ({ projectId, userId }) => {
    await getAuditTaskQueue('browser').resume()
    const transport = fixtureTransport(), pageUrl = origin + '/profile-independent'
    let release!: () => void
    mobileProfileWaiting = false
    mobileProfileGate = new Promise<void>(resolve => { release = resolve })
    let auditId: string | undefined
    try {
      const spec = { version: 1 as const, engine: 'progressive-v1' as const, browserCollection: 'per-profile-v1' as const,
        scope: 'SITE' as const, targetUrl: pageUrl, environment: 'production', outcomes: [], verificationTarget: null,
        checks: Object.fromEntries(['og-title-missing', 'mobile-input-zoom', 'console-errors-some'].map(id => [id, CHECK_REGISTRY[id].version])) }
      const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', executionSpec: spec } })
      auditId = audit.id
      const graph = pageTaskPlan({ pageUrl, position: 0, primary: true, role: 'primary' }, spec)
        .filter(task => ['http', 'browser', 'check'].includes(task.kind))
      expect(graph).toHaveLength(6)
      await persistTaskPlan(audit.id, graph)
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => {
        expect(mobileProfileWaiting).toBe(true)
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: audit.id, targetKey: 'task:p0:http' } })).toMatchObject({ workState: 'COMPLETED' })
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: audit.id, targetKey: 'task:p0:browser' } })).toMatchObject({ workState: 'COMPLETED' })
        expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: audit.id, targetKey: 'task:p0:browser-mobile' } })).toMatchObject({ workState: 'RUNNING' })
        expect(await prisma.flag.findFirst({ where: { auditId: audit.id, checkId: 'og-title-missing' } })).toMatchObject({ severity: 'POLISH' })
      }, { timeout: 25_000, interval: 50 })
      expect(await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, targetKey: 'task:p0:console' } })).toMatchObject({ workState: 'WAITING' })
      const profiles = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id, workKind: 'browser' }, select: { workInput: true } })
      const keys = profiles.map(task => taskInputSchema.parse(task.workInput).consoleIdentityKey)
      expect(keys[0]).toMatch(/^[a-f0-9-]{36}$/)
      expect(new Set(keys).size).toBe(1)
      await persistTaskPlan(audit.id, graph)
      expect((await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id, workKind: 'browser' }, select: { workInput: true } }))
        .map(task => taskInputSchema.parse(task.workInput).consoleIdentityKey)).toEqual(keys)
      release(); mobileProfileGate = null
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({ where: { auditId: audit.id, workState: { not: 'COMPLETED' } } })).toBe(0),
        { timeout: 25_000, interval: 50 })
      expect(await prisma.flag.findFirst({ where: { auditId: audit.id, checkId: 'mobile-input-zoom' } })).toBeTruthy()
      const consoleResult = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, targetKey: 'task:p0:console' } })
      const consoleFlags = readArtifact(consoleResult.workResult, 'check').data.flags as Array<{ checkId: string; evidence: string }>
      expect(consoleFlags.map(flag => flag.checkId)).toEqual(['console-errors-some'])
      expect(consoleFlags[0].evidence).toContain('Controlled repeated profile error')
      const auditErrors = (await prisma.audit.findUniqueOrThrow({ where: { id: audit.id } })).consoleErrors
      expect(auditErrors).toHaveLength(2)
      expect(auditErrors).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'Controlled mobile profile error' })]))
      expect((await prisma.auditPage.findFirstOrThrow({ where: { auditId: audit.id } })).consoleErrors).toEqual(auditErrors)
      const snapshots = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id, workKind: 'browser' }, select: { workResult: true } })
      expect(snapshots.map(task => readArtifact(task.workResult, 'browser').data.snapshot)).toEqual(expect.arrayContaining([
        expect.objectContaining({ desktopHtml: expect.any(String), captureMetrics: null }),
        expect.objectContaining({ desktopHtml: null, captureMetrics: expect.any(Object) }),
      ]))
      expect(transport.mock.calls.filter(([, url]) => url === pageUrl)).toHaveLength(2)
    } finally {
      release(); mobileProfileGate = null
      if (auditId) await vi.waitFor(async () => expect(await prisma.auditExecutionTask.count({ where: { auditId, workState: 'RUNNING' } })).toBe(0), { timeout: 15_000, interval: 50 })
      transport.mockRestore()
    }
  }), 75_000)

  it('settles a mobile-only native accessibility check without requiring an unadmitted desktop document', async () => withNativeScenario(async ({ projectId, userId }) => {
    await getAuditTaskQueue('browser').resume()
    const transport = fixtureTransport(), pageUrl = origin + '/profile-independent'
    try {
      const parent = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', completedAt: new Date() } })
      const spec = { version: 1 as const, engine: 'progressive-v1' as const, browserCollection: 'per-profile-v1' as const,
        scope: 'DIAGNOSTIC' as const, targetUrl: pageUrl, environment: 'production', checks: { 'axe-target-size': CHECK_REGISTRY['axe-target-size'].version },
        outcomes: [], verificationTarget: { kind: 'DIAGNOSTIC' as const, pageUrl, checkId: 'axe-target-size', parentAuditId: parent.id, attemptId: 'collection-fixture' } }
      const audit = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'CHECKING', parentId: parent.id, executionSpec: spec } })
      const graph = initialTaskPlan(spec)
      expect(graph.map(task => task.key).sort()).toEqual(['finalize', 'p0:accessibility', 'p0:browser-mobile'])
      await persistTaskPlan(audit.id, graph)
      await dispatchReadyTasks(await reconcileTasks(audit.id))
      await vi.waitFor(async () => expect(await prisma.auditExecutionTask.findFirst({ where: { auditId: audit.id, workKind: 'finalize' } }))
        .toMatchObject({ workState: 'COMPLETED' }), { timeout: 30_000, interval: 50 })
      const collected = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: audit.id, workKind: 'browser' } })
      expect(readArtifact(collected.workResult, 'browser').data).toMatchObject({ metadata: null,
        snapshot: { desktopHtml: null, mobileAccessibility: { evidence: { rules: expect.arrayContaining([
          expect.objectContaining({ id: 'target-size', state: 'failed' }),
        ]) } } } })
      const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: audit.id, targetKey: 'module:accessibility' } })
      expect(checkReceiptSchema.parse(receipt.detail)).toMatchObject({ applicable: true,
        assertions: expect.arrayContaining([expect.objectContaining({ key: 'axe:axe-target-size', complete: true, passed: false })]) })
      expect(await prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, checkId: 'axe-target-size' } }))
        .toMatchObject({ verificationRule: ACCESSIBILITY_VERIFICATION_RULE })
      const page = await prisma.auditPage.findFirstOrThrow({ where: { auditId: audit.id } })
      expect(page).toMatchObject({ status: 'COMPLETED', failureCode: null })
      expect((await recordedPageEvidence(audit.id, pageUrl))[0]).toMatchObject({ pageId: page.id, metadata: null })
      expect(transport.mock.calls.filter(([, url]) => url === pageUrl)).toHaveLength(1)
    } finally { transport.mockRestore() }
  }), 45_000)

  it('retains real HTTP and native Accessibility evidence through stalled and crashed metadata parsing', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/parser-isolation'
    const owner = userId + '-parser', siteId = projectId + '-parser'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Parser isolation fixture', canonicalHost: 'example.com', url: pageUrl } })
    const nativePost = ParserWorker.prototype.postMessage
    let crash = true, crashes = 0, stalled = true, stalledPosts = 0
    const parserFault = vi.spyOn(ParserWorker.prototype, 'postMessage').mockImplementation(function(this: ParserWorker, ...args: Parameters<ParserWorker['postMessage']>) {
      const input = args[0]
      if (stalled && input?.operation === 'metadata' && input.url === pageUrl && input.mode !== 'rendered') { stalledPosts++; return }
      if (crash && input?.operation === 'metadata' && input.url === pageUrl) { crashes++; void this.terminate(); return }
      nativePost.apply(this, args)
    })
    const complete = (auditId: string, bounded = false) => vi.waitFor(async () => {
      if (bounded) {
        await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' },
          workKind: { in: ['captures', 'pagespeed', 'google', 'keyboard', 'flow', 'slow-replay', 'journeys', 'motion', 'overlays'] } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(auditId))
      }
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 45_000, interval: 100 })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      const source = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'parser-source' })
      await complete(source.auditId!, true)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: source.auditId! } })).toMatchObject({ status: 'COMPLETED', reportCompleteness: 'PARTIAL', failedModules: expect.arrayContaining(['metadata']) })
      expect(crashes).toBe(2)
      expect(stalledPosts).toBe(1)
      for (const kind of ['http', 'browser'] as const) {
        const task = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, workKind: kind,
          ...(kind === 'browser' ? { targetKey: 'task:p0:browser' } : {}) } })
        expect(task).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
        expect(readArtifact(task.workResult, kind).data).toMatchObject({ metadata: null,
          metadataFailure: kind === 'http' ? { attempts: 1, code: 'PARSER_DEADLINE' }
            : { attempts: 2, code: expect.stringMatching(/^PARSER_(CRASH|NO_RESULT)$/) } })
      }
      const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'task:p0:browser' } })
      expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ snapshot: { consoleErrors: expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('independent fixture script failure') })]),
        accessibilityEvidence: { rules: expect.arrayContaining([expect.objectContaining({ id: 'button-name', state: 'failed' })]) } } })
      expect(await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'module:page-response' } }))
        .toMatchObject({ detail: { complete: true, passed: true } })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'buttons-no-text' } })
      const headerFlag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.auditId!, checkId: 'security-headers-missing' } })
      expect(await prisma.flag.count({ where: { auditId: source.auditId!, checkId: 'title-missing' } })).toBe(0)
      // Full-document parser failure remains a report limitation. Independently
      // recorded native head observations can still settle their own checks.
      const nativeHead = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'module:metadata' } })
      expect(nativeHead).toMatchObject({ status: 'COMPLETED' })
      expect(checkReceiptSchema.parse(nativeHead.detail)).toMatchObject({ assertions: expect.arrayContaining([
        expect.objectContaining({ key: 'title-presence', passed: true, complete: true }),
        expect.objectContaining({ key: 'description-presence', passed: false, complete: true }),
      ]) })
      const presentation = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: source.auditId!, targetKey: 'task:p0:search-presentation' } })
      expect(searchArtifactSchema.parse(readArtifact(presentation.workResult, 'search').data).receipt.observations)
        .toEqual(expect.arrayContaining([expect.objectContaining({ checkId: 'title-missing', disposition: 'passed' })]))
      parserFixtureHeaders = true; stalled = true
      let parserFinished = false
      const heldParser = cpu.parseMetadataIsolated('<h1>Pending independent parser work</h1>', pageUrl, Date.now() + 5_000)
        .catch(error => error).finally(() => { parserFinished = true })
      await vi.waitFor(() => expect(stalledPosts).toBe(2), { timeout: 2_000, interval: 20 })
      const headerFix = await recordSiteFlagFix({ siteId, userId: owner, flagId: headerFlag.id, idempotencyKey: 'parser-header-fix', changeSummary: 'Restore the original response header configuration' })
      const headerCheck = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: headerFlag.id, attemptId: headerFix.attemptId, idempotencyKey: 'parser-header-verify' })
      if (!headerCheck.ok || !('verificationAuditId' in headerCheck)) throw new Error('Parser-independent header verification was not admitted')
      await complete(headerCheck.verificationAuditId!)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: headerFix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      const headerResponse = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: headerCheck.verificationAuditId!, workKind: 'http' } })
      expect(headerResponse).toMatchObject({ workState: 'COMPLETED', workAttempts: 1 })
      expect(readArtifact(headerResponse.workResult, 'http').data).toMatchObject({ metadata: null,
        document: { status: 200 } })
      expect(readArtifact(headerResponse.workResult, 'http').data.metadataFailure).toBeUndefined()
      expect(parserFinished).toBe(false)
      expect(stalledPosts).toBe(2)
      expect(crashes).toBe(2)
      await expect(heldParser).resolves.toMatchObject({ code: 'PARSER_DEADLINE' })
      stalled = false; crash = false; parserFixtureRepaired = true
      const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id, idempotencyKey: 'parser-accessibility-fix', changeSummary: 'Name the original button' })
      const admitted = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id, attemptId: fix.attemptId, idempotencyKey: 'parser-accessibility-verify' })
      if (!admitted.ok || !('verificationAuditId' in admitted)) throw new Error('Parser-independent Accessibility verification was not admitted')
      await complete(admitted.verificationAuditId!)
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: admitted.verificationAuditId })
      expect(crashes).toBe(2)
    } finally { parserFault.mockRestore(); parserFixtureRepaired = false; parserFixtureHeaders = false; transport.mockRestore() }
  }, 100_000)

  it('verifies metadata presence repairs through fresh worker evidence and retains scheduled recurrence', async () => {
    const transport = fixtureTransport(), pageUrl = origin + '/metadata-presence'
    const owner = userId + '-metadata', siteId = projectId + '-metadata'
    await prisma.user.create({ data: { id: owner, email: owner + '@example.test', auditsLimit: 100 } })
    await prisma.project.create({ data: { id: siteId, userId: owner, name: 'Metadata fixture', canonicalHost: 'example.com', url: pageUrl } })
    const ids = ['favicon-missing', 'og-image-missing', 'og-title-missing', 'og-description-missing', 'lang-missing', 'viewport-missing']
    const complete = (auditId: string, bounded = false) => vi.waitFor(async () => {
      if (bounded) {
        // Only the real metadata collection and evaluation supply repair evidence.
        // Unrelated provider, image and interaction work remains unavailable.
        await prisma.auditExecutionTask.updateMany({ where: { auditId, workState: { not: 'COMPLETED' },
          workKind: { in: ['captures', 'pagespeed', 'google', 'keyboard', 'flow', 'slow-replay', 'journeys', 'motion', 'overlays'] } },
          data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(auditId))
      }
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
    }, { timeout: 45_000, interval: 100 })
    try {
      releaseResources(); await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
      metadataPresenceMode = 'missing'
      const source = await requestSiteRun({ projectId: siteId, userId: owner, outcomeIds: [], source: 'WEB', scope: 'SITE', idempotencyKey: 'metadata-source' })
      await complete(source.auditId!, true)
      const flags = await prisma.flag.findMany({ where: { auditId: source.auditId!, checkId: { in: ids } } })
      expect(flags.map(flag => flag.checkId).sort()).toEqual([...ids].sort())
      const favicon = flags.find(flag => flag.checkId === 'favicon-missing')!
      const verify = async (flag: typeof favicon, phase: string) => {
        const fix = await recordSiteFlagFix({ siteId, userId: owner, flagId: flag.id, idempotencyKey: 'metadata-fix:' + phase,
          changeSummary: 'Restore the missing declaration on the original page' })
        const admitted = await executeSiteCommand({ type: 'VERIFY_FLAG', siteId, userId: owner, flagId: flag.id,
          attemptId: fix.attemptId, idempotencyKey: 'metadata-verify:' + phase })
        if (!admitted.ok || !('verificationAuditId' in admitted)) throw new Error('Metadata verification was not admitted')
        await complete(admitted.verificationAuditId!)
        const attempt = await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: admitted.verificationAuditId!, targetKey: { startsWith: 'task:' } } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(flag.checkId?.startsWith('og-')
          ? ['check', 'finalize', 'http'] : ['browser', 'check', 'finalize'])
        return { auditId: admitted.verificationAuditId!, attempt }
      }
      const unchanged = await verify(favicon, 'unchanged')
      expect(unchanged.attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      metadataPresenceMode = 'incomplete'
      const largeFailure = await verify(favicon, 'large-failure')
      expect(largeFailure.attempt).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      expect((await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: largeFailure.auditId, workKind: 'browser' } })).workResult)
        .toMatchObject({ data: { metadata: null, snapshot: {
          runtimeHeadMetadata: { hasFavicon: false, faviconHrefVersion: FAVICON_HREF_VERSION }, desktopHtmlTruncated: true,
        } } })
      metadataPresenceMode = 'unavailable'
      const incomplete = await verify(favicon, 'unavailable')
      expect(incomplete.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: favicon.id } })).toMatchObject({ status: 'OPEN' })
      metadataPresenceMode = 'oversized'
      const oversized = await verify(flags.find(flag => flag.checkId === 'og-title-missing')!, 'oversized-title')
      expect(oversized.attempt).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      const boundedHead = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: oversized.auditId, workKind: 'http' } })
      const publicPreview = readArtifact(boundedHead.workResult, 'http').data.publicPreview
      expect(publicPreview).not.toHaveProperty('ogTitle')
      expect(publicPreview).toMatchObject({ ogDescription: 'Prepare useful project reports' })
      metadataPresenceMode = 'healthy-large'
      for (const flag of flags) {
        const repaired = await verify(flag, flag.checkId!)
        expect(repaired.attempt).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        const preview = flag.checkId?.startsWith('og-')
        const collected = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: repaired.auditId, workKind: preview ? 'http' : 'browser' } })
        expect(collected.workResult).toMatchObject(preview
          ? { data: { document: { complete: false }, publicPreview: { ogTitle: 'Useful reports' } } }
          : { data: { metadata: null, snapshot: {
            runtimeHeadMetadata: { hasFavicon: true, faviconHrefVersion: FAVICON_HREF_VERSION }, desktopHtmlTruncated: true,
          } } })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
        const proof = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId, targetKey: 'check:' + flag.checkId } })
        expect(checkVerifierSchema.parse(proof.detail)).toMatchObject({ verdict: 'passed', comparable: true,
          source: preview ? 'http' : 'rendered-dom', assertion: { complete: true, passed: true } })
      }
      metadataPresenceMode = 'incomplete'
      const tick = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      const watch = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: tick, now: tick })
      await complete(watch.auditId!, true)
      const recurringIds: string[] = []
      for (const flag of flags) {
        const recurring = await prisma.flag.findFirstOrThrow({ where: { auditId: watch.auditId!, checkId: flag.checkId } })
        recurringIds.push(recurring.id)
        expect(recurring).toMatchObject({ status: 'REGRESSED', fingerprint: flag.fingerprint })
        const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: flag.id } })
        expect(await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: recurring.id } })).toMatchObject({ improvementId: original.improvementId })
      }
      metadataPresenceMode = 'healthy-large'
      const later = new Date(tick.getTime() + 8 * 24 * 60 * 60 * 1000)
      const recovery = await requestScheduledSiteRun({ projectId: siteId, userId: owner, interval: 'weekly', scheduledAt: later, now: later })
      await complete(recovery.auditId!, true)
      expect((await getFlagDiffSummary(watch.auditId!, recovery.auditId!)).fixed.map(flag => flag.checkId)).toEqual(expect.arrayContaining(ids))
      for (const id of recurringIds) expect(await prisma.flag.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FIXED', resolvedInId: recovery.auditId })
    } finally { metadataPresenceMode = 'missing'; transport.mockRestore() }
  }, 180_000)

  it('retains trust checks through inert hydration data and oversized native DOM evidence', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
    const transport = fixtureTransport(), pageUrl = origin + '/trust'
    trustHydration = 'data'; trustPrivacy = true; trustContact = true; trustConsent = false; trustAnalytics = true
    async function complete(auditId: string) {
      await vi.waitFor(async () => expect(await prisma.audit.findUnique({ where: { id: auditId } }))
        .toMatchObject({ improvementProjectedAt: expect.any(Date) }), { timeout: 30_000, interval: 100 }).catch(async error => {
        const pending = await prisma.auditExecutionTask.findMany({ where: { auditId, workKind: { not: null }, workState: { not: 'COMPLETED' } },
          select: { targetKey: true, workState: true, workErrorCode: true, workAttempts: true } })
        console.error('Hydration fixture pending task evidence:', pending)
        throw error
      })
    }
    try {
      const captured = await captureScreenshots(pageUrl, 'hydration-source', undefined,
        { runFlow: false, captureMedia: false, deadline: Date.now() + 20_000 })
      expect(captured).toMatchObject({ desktopHtmlCompacted: true, desktopHtmlTruncated: false })
      const metadata = parseMetadataFromHtml(captured.desktopHtml!, pageUrl)
      expect(metadata).toMatchObject({
        lang: 'en', hasAnalytics: true, hasCookieBasedAnalytics: true, hasCookieConsent: false, hasPrivacyPolicy: true, hasContactInfo: true })
      const flags = (await runAllChecks(pageUrl, metadata, null, null, [], undefined, undefined, undefined, undefined, true,
        ['trust'], { renderedScope: captured.renderedScope })).flags.map(flag => ({ ...flag, pageUrl }))
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date(),
        reportCompleteness: 'PARTIAL', htmlMetadata: metadata as never, executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl,
          environment: 'production', scope: 'SITE', checks: { 'cookie-consent-absent': CHECK_REGISTRY['cookie-consent-absent'].version }, outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null })
      const flag = await prisma.flag.findFirstOrThrow({ where: { auditId: source.id, checkId: 'cookie-consent-absent' } })
      trustConsent = true
      for (const phase of ['dom', 'data'] as const) {
        trustHydration = phase
        const fix = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'hydration-fix-' + phase,
          changeSummary: 'Restore cookie settings on this page' })
        const repaired = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'hydration-verify-' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId: flag.checkId!, parentAuditId: source.id, attemptId: fix.attemptId } })
        await complete(repaired.auditId!)
        const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: repaired.auditId!, targetKey: 'task:p0:browser' } })
        expect(readArtifact(browser.workResult, 'browser').data.snapshot).toMatchObject({
          desktopHtmlCompacted: phase === 'data', desktopHtmlTruncated: phase === 'dom' })
        if (phase === 'dom') expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: {
          publicTrustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, hasCookieBasedAnalytics: true, scope: expect.any(Object) },
        } })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: fix.attemptId } })).toMatchObject({
          outcome: 'IMPROVED', comparable: true })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'FIXED' })
      }
    } finally {
      trustHydration = 'none'; trustPrivacy = false; trustContact = false; trustConsent = false; trustAnalytics = true
      transport.mockRestore()
    }
  }), 90_000)

  it.skipIf(process.env.PUBLIC_TRUST_DB_REQUIRED !== 'true')('proves public trust failures, independent fixes, unavailable evidence and recommendation recurrence through Chromium and the worker', async () => withNativeScenario(async ({ projectId, userId }) => {
    releaseResources()
    const transport = fixtureTransport(), pageUrl = origin + '/trust'
    const repairedRuns: string[] = []
    try {
      await getAuditTaskQueue('browser').resume()
      const session = await pageSessions.createAuditPage(await getAuditBrowser(), pageUrl, { profile: DESKTOP_CAPTURE_PROFILE, deadline: Date.now() + 8000 })
      let metadata, flags
      try {
        metadata = parseMetadataFromHtml(await session.page.content(), pageUrl)
        flags = (await runAllChecks(pageUrl, metadata, null, null, [], undefined, undefined, undefined, undefined, true,
          ['trust'], { renderedScope: auditPageObservation(session.page)?.scope })).flags.map(flag => ({ ...flag, pageUrl }))
      }
      finally { session.disposeNetwork(); await session.page.context().close() }
      expect(flags.map(flag => flag.checkId)).toEqual(['no-privacy-policy', 'no-contact-info', 'cookie-consent-absent'])
      // Source observations come from Chromium and the real parser
      // and detector. Every subsequent fix uses application admission and workers.
      const source = await prisma.audit.create({ data: { projectId, userId, url: pageUrl, status: 'COMPLETED', startedAt: new Date(), completedAt: new Date(),
        reportCompleteness: 'PARTIAL', htmlMetadata: metadata as never, executionSpec: { version: 1, engine: 'progressive-v1', targetUrl: pageUrl,
          environment: 'production', scope: 'SITE', checks: { 'no-privacy-policy': 1, 'no-contact-info': 1, 'cookie-consent-absent': CHECK_REGISTRY['cookie-consent-absent'].version }, outcomes: [], verificationTarget: null } } })
      await persistControlledNativeSource(source.id, flags, { MESSAGE: null, EXPERIENCE: null, REACH: null })
      const findings = await prisma.flag.findMany({ where: { auditId: source.id } })
      trustHydration = 'dom'
      const attempts = new Map<string, string>()
      async function fix(checkId: string, phase: string) {
        const flag = findings.find(flag => flag.checkId === checkId)!
        const result = await recordSiteFlagFix({ siteId: projectId, flagId: flag.id, userId, idempotencyKey: 'trust-fix:' + phase,
          changeSummary: 'Restore the public trust signals on this page' })
        attempts.set(checkId, result.attemptId)
        return result.attemptId
      }
      for (const flag of findings) await fix(flag.checkId!, 'initial:' + flag.checkId)
      async function verify(checkId: string, phase: string) {
        const run = await requestSiteRun({ projectId, userId, outcomeIds: [], source: 'WEB', idempotencyKey: 'trust-verify:' + phase,
          verificationTarget: { kind: 'DIAGNOSTIC', pageUrl, checkId, parentAuditId: source.id, attemptId: attempts.get(checkId)! } })
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 15_000, interval: 100 })
        const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, targetKey: { startsWith: 'task:' } }, select: { workKind: true } })
        expect(tasks.map(task => task.workKind).sort()).toEqual(['browser', 'check', 'finalize'])
        return run
      }
      const privacy = findings.find(flag => flag.checkId === 'no-privacy-policy')!, contact = findings.find(flag => flag.checkId === 'no-contact-info')!
      const consent = findings.find(flag => flag.checkId === 'cookie-consent-absent')!
      const stillMissing = await verify('no-privacy-policy', 'unrepaired')
      expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: stillMissing.auditId!, targetKey: 'check:no-privacy-policy' } })).detail)).toMatchObject({ verdict: 'failed' })
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempts.get('no-privacy-policy')! } })).toMatchObject({ outcome: 'UNCHANGED', comparable: true })
      await persistProjectScanAccess(projectId, userId, { headers: { 'X-Preview': 'DIFFERENT_LOCAL_ACCESS' } })
      trustPrivacy = true
      await fix('no-privacy-policy', 'different-access')
      const differentAccess = await verify('no-privacy-policy', 'different-access')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempts.get('no-privacy-policy')! } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: privacy.id } })).toMatchObject({ status: 'OPEN' })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: differentAccess.auditId!, targetKey: 'check:no-privacy-policy' } })).toBeNull()
      await persistProjectScanAccess(projectId, userId, null)
      trustPrivacy = false
      await fix('no-privacy-policy', 'restore-public-comparison')
      trustUnavailable = true
      const unavailable = await verify('cookie-consent-absent', 'unavailable')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempts.get('cookie-consent-absent')! } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: consent.id } })).toMatchObject({ status: 'OPEN' })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: unavailable.auditId!, targetKey: 'check:cookie-consent-absent' } })).toBeNull()
      trustUnavailable = false; trustAnalytics = false
      await fix('cookie-consent-absent', 'analytics-unobserved')
      await fix('cookie-consent-absent', 'analytics-unobserved')
      const unobservedAnalytics = await verify('cookie-consent-absent', 'analytics-unobserved')
      expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempts.get('cookie-consent-absent')! } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: consent.id } })).toMatchObject({ status: 'OPEN' })
      expect(await prisma.auditVerificationReceipt.findFirst({ where: { auditId: unobservedAnalytics.auditId!, targetKey: 'check:cookie-consent-absent' } })).toBeNull()
      trustAnalytics = true; trustContact = true
      const contactRun = await verify('no-contact-info', 'contact-only')
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({ status: 'FIXED', resolvedInId: contactRun.auditId })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: privacy.id } })).toMatchObject({ status: 'OPEN' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: consent.id } })).toMatchObject({ status: 'OPEN' })
      trustPrivacy = true; trustConsent = true; trustConsoleErrors = true
      for (const checkId of ['no-privacy-policy', 'cookie-consent-absent']) {
        await fix(checkId, 'repaired:' + checkId)
        const repaired = await verify(checkId, 'repaired:' + checkId)
        repairedRuns.push(repaired.auditId!)
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId!, targetKey: 'module:trust' } })
        expect(receipt.detail).toMatchObject({ passed: true, assertions: expect.arrayContaining([expect.objectContaining({ passed: true })]) })
        const browser = await prisma.auditExecutionTask.findFirstOrThrow({ where: { auditId: repaired.auditId!, targetKey: 'task:p0:browser' } })
        expect(readArtifact(browser.workResult, 'browser').data).toMatchObject({ metadata: null, snapshot: {
          desktopHtmlTruncated: true, publicTrustSignals: { hasPrivacyPolicy: true, hasContactInfo: true, hasCookieBasedAnalytics: true },
          consoleErrors: expect.arrayContaining([expect.objectContaining({ text: 'Unrelated first error' })]),
        } })
        expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: attempts.get(checkId)! } })).toMatchObject({ outcome: 'IMPROVED', comparable: true, verificationAuditId: repaired.auditId })
        expect(await prisma.flag.findUniqueOrThrow({ where: { id: findings.find(flag => flag.checkId === checkId)!.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repaired.auditId })
        expect(checkVerifierSchema.parse((await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: repaired.auditId!, targetKey: 'check:' + checkId } })).detail)).toMatchObject({ verdict: 'passed', source: 'rendered-dom' })
      }
      const original = await prisma.improvementOccurrence.findUniqueOrThrow({ where: { flagId: privacy.id } })
      trustPrivacy = false; trustConsoleErrors = false
      await pauseExternalQueues()
      const recurrence = await requestSiteRun({ projectId, userId, outcomeIds: [], scope: 'SITE', source: 'WATCH', url: pageUrl, idempotencyKey: 'trust-recurrence' })
      await vi.waitFor(async () => {
        expect(await prisma.auditExecutionTask.count({ where: { auditId: recurrence.auditId!, workKind: 'search' } })).toBeGreaterThan(0)
      }, { timeout: 10_000, interval: 100 })
      await prisma.auditExecutionTask.updateMany({ where: { auditId: recurrence.auditId!, workKind: { in: ['pagespeed', 'google'] } }, data: { workRecoveryUntil: new Date(0) } })
      await dispatchReadyTasks(await reconcileTasks(recurrence.auditId!)); await resumeExternalQueues()
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: recurrence.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 30_000, interval: 100 })
      const repeated = await prisma.flag.findFirstOrThrow({ where: { auditId: recurrence.auditId!, checkId: 'no-privacy-policy' }, include: { improvementOccurrence: true } })
      expect(repeated.status).toBe('REGRESSED')
      expect(repeated.improvementOccurrence).toMatchObject({ improvementId: original.improvementId, kind: 'REGRESSED' })
      expect(await prisma.flag.findUniqueOrThrow({ where: { id: privacy.id } })).toMatchObject({ status: 'FIXED', resolvedInId: repairedRuns[0] })
      const site = await loadSiteRecord(projectId)
      expect((await loadSiteFlags(site!)).some(flag => flag.checkId === 'no-privacy-policy')).toBe(false)
      expect(await loadSiteRecommendations(site!)).toEqual(expect.arrayContaining([expect.objectContaining({
        improvementId: original.improvementId, sourceFlagId: repeated.id, checkId: 'no-privacy-policy',
      })]))
    } finally {
      trustHydration = 'none'; trustPrivacy = false; trustContact = false; trustConsent = false; trustUnavailable = false; trustConsoleErrors = false; trustAnalytics = true
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues(); transport.mockRestore()
    }
  }), 75_000)

  it.skipIf(process.env.SCHEDULED_SITE_CARE_REQUIRED !== 'true')('refreshes broad Site evidence and bound incidents through scheduled care, then reuses fresh evidence for uptime', async () => {
    releaseResources()
    const transport = fixtureTransport()
    // This scenario begins with a fresh incident. Earlier scenarios deliberately
    // retain failures on other pages, which cannot be cleared by this scope.
    const userId = 'scheduled-care-user-' + suffix
    const projectId = 'scheduled-care-project-' + suffix
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test', emailVerified: true, auditsLimit: 100 } })
    await prisma.project.create({ data: { id: projectId, userId, name: 'Scheduled care fixture', url: origin + '/', canonicalHost: 'example.com' } })
    const pageUrl = origin + '/monitored', tick = new Date()
    const audits: string[] = []
    const comparisons: FlagDiffSummary[] = []
    let titleFlagId = '', titleImprovementId = '', titleAttemptId = '', availabilityFlagId = ''
    let titleFailureState: { status: string; resolvedInId: string | null } | undefined
    try {
      await prisma.project.update({ where: { id: projectId }, data: { url: pageUrl } })
      await productTransaction(tx => ensureDefaultMonitoring(tx, projectId, userId))
      // A configured root dependency keeps availability and page diagnostics
      // independent. The explicit text makes it distinct from a generated binding.
      const availability = await prisma.siteOutcome.findFirstOrThrow({ where: { projectId, slug: 'page-loads' }, include: { bindings: true } })
      await prisma.outcomeExecutionBinding.update({ where: { id: availability.bindings[0].id },
        data: { config: { startUrl: origin + '/', expectedSelector: 'body', expectedText: 'Execution fixture' } } })
      for (const [index, state] of [503, 'challenge', 200, 503].entries()) {
        monitoredTitleMissing = index === 0 || index === 3
        monitoredUnavailable = index === 1
        availabilityStatus = typeof state === 'number' ? state : 200
        availabilityChallenged = state === 'challenge'
        const scheduledAt = new Date(tick.getTime() + index * 7 * 24 * 60 * 60 * 1000)
        await pauseExternalQueues()
        const run = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt, now: scheduledAt })
        audits.push(run.auditId!)
        await vi.waitFor(async () => {
          expect(await prisma.auditExecutionTask.count({ where: { auditId: run.auditId!, workKind: 'search' } })).toBeGreaterThan(0)
        }, { timeout: 10_000, interval: 100 })
        await prisma.auditExecutionTask.updateMany({ where: { auditId: run.auditId!, workKind: { in: ['pagespeed', 'google'] } }, data: { workRecoveryUntil: new Date(0) } })
        await dispatchReadyTasks(await reconcileTasks(run.auditId!))
        await getAuditTaskQueue('browser').resume(); await resumeExternalQueues()
        await vi.waitFor(async () => {
          expect(await prisma.audit.findUnique({ where: { id: run.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
        }, { timeout: 30_000, interval: 100 }).catch(async error => {
          const pending = await prisma.auditExecutionTask.findMany({ where: { auditId: run.auditId!, workState: { not: 'COMPLETED' }, workKind: { not: null } },
            select: { targetKey: true, workKind: true, workState: true, workErrorCode: true, workAttempts: true, workRetryAt: true } })
          console.error('Scheduled care did not finalize; remaining task states:', pending)
          throw error
        })
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: run.auditId! } })
        expect(readExecutionSpec(audit.executionSpec)).toMatchObject({ scope: 'SITE', outcomes: expect.arrayContaining([expect.objectContaining({ id: availability.id })]) })
        expect(audit.reportCompleteness).toBe('PARTIAL')
        const receipt = await prisma.auditVerificationReceipt.findFirstOrThrow({ where: { auditId: audit.id, targetKey: 'module:search-presentation' } })
        expect(searchArtifactSchema.shape.receipt.parse(receipt.detail).observations).toEqual(expect.arrayContaining([
          expect.objectContaining({ checkId: 'title-missing', disposition: monitoredUnavailable ? 'unknown' : monitoredTitleMissing ? 'failed' : 'passed' }),
        ]))
        const assessment = await prisma.outcomeAssessment.findUniqueOrThrow({ where: { runRequestId_outcomeId: { runRequestId: run.runId, outcomeId: availability.id } } })
        expect(assessment.state).toBe(state === 503 ? 'FLAG' : state === 'challenge' ? 'COULD_NOT_VERIFY' : 'CLEAR')
        const summary = await getFlagDiffSummary(audit.parentId, audit.id)
        comparisons.push(summary)
        if (index === 0) {
          const title = await prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, checkId: 'title-missing' }, include: { improvementOccurrence: true } })
          titleFlagId = title.id; titleImprovementId = title.improvementOccurrence!.improvementId
          expect(title.status).toBe('OPEN')
          expect(title.resolvedInId).toBeNull()
          titleFailureState = { status: title.status, resolvedInId: title.resolvedInId }
          availabilityFlagId = (await prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, fingerprint: { startsWith: 'outcome:v1:' + availability.id + ':' } } })).id
          titleAttemptId = (await recordSiteFlagFix({ siteId: projectId, flagId: title.id, userId,
            idempotencyKey: 'scheduled-title-fix', changeSummary: 'Restore the title on this page' })).attemptId
        }
        if (index === 1) {
          const unavailable = await prisma.auditExecutionTask.findMany({ where: { auditId: audit.id, workErrorCode: 'PAGE_HTTP_ERROR' } })
          expect(unavailable.length).toBeGreaterThan(0)
          expect(unavailable.every(task => task.workState === 'BLOCKED' && task.status === 'FAILED' && task.workAttempts === 1)).toBe(true)
          expect(await prisma.auditPipelineEvent.findMany({ where: { auditId: audit.id, event: 'page_response_unavailable' }, select: { detail: true } })).toEqual(
            expect.arrayContaining([expect.objectContaining({ detail: expect.objectContaining({ httpStatus: 503, code: 'HTTP_ERROR', finalUrl: pageUrl }) })]))
          expect(summary.inconclusive.map(flag => flag.id)).toContain(titleFlagId)
          expect(summary.inconclusive.map(flag => flag.id)).toContain(availabilityFlagId)
          // Earlier observations may already establish recurrence. Missing
          // evidence preserves the exact active state instead of rewriting it.
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: titleFlagId } })).toMatchObject(titleFailureState!)
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: availabilityFlagId } })).toMatchObject({ status: expect.not.stringMatching('FIXED') })
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: titleAttemptId } })).toMatchObject({ outcome: 'INCONCLUSIVE', comparable: false })
        }
        if (index === 2) {
          expect(summary.fixed.map(flag => flag.id)).toContain(titleFlagId)
          expect(summary.fixed.map(flag => flag.id)).toContain(availabilityFlagId)
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: titleFlagId } })).toMatchObject({ status: 'FIXED', resolvedInId: audit.id })
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: availabilityFlagId } })).toMatchObject({ status: 'FIXED', resolvedInId: audit.id })
          expect(await prisma.improvementAttempt.findUniqueOrThrow({ where: { id: titleAttemptId } })).toMatchObject({ outcome: 'IMPROVED', comparable: true })
        }
        if (index === 3) {
          expect(summary.regressed.some(flag => flag.checkId === 'outcome-availability-failed')).toBe(true)
          expect(summary.regressed.some(flag => flag.checkId === 'title-missing')).toBe(true)
          const title = await prisma.flag.findFirstOrThrow({ where: { auditId: audit.id, checkId: 'title-missing' }, include: { improvementOccurrence: true } })
          expect(title.improvementOccurrence!.improvementId).toBe(titleImprovementId)
          expect(title).toMatchObject({ status: 'REGRESSED' })
          expect(title.improvementOccurrence!.kind).toBe('REGRESSED')
          expect(await prisma.flag.findUniqueOrThrow({ where: { id: titleFlagId } })).toMatchObject({ status: 'FIXED', resolvedInId: audits[2] })
          const replay = await requestScheduledSiteRun({ projectId, userId, interval: 'weekly', scheduledAt, now: new Date() })
          expect(replay).toMatchObject({ auditId: audit.id, reused: true })
        }
      }
      // Retained unreadable rows can precede the valid response from the actual
      // worker. They must not turn a fresh broad source into another full Run.
      const retainedAuditId = audits.at(-1)!
      const responses = await prisma.auditVerificationReceipt.findMany({ where: { auditId: retainedAuditId,
        targetKey: 'module:page-response', status: 'COMPLETED' }, orderBy: { id: 'asc' } })
      expect(responses.some(receipt => receipt.pageUrl === pageUrl)).toBe(true)
      await prisma.auditVerificationReceipt.createMany({ data: Array.from({ length: 25 }, (_, index) => ({
        id: `00-retained-response-${retainedAuditId}-${index}`, auditId: retainedAuditId, pageUrl,
        targetKey: 'module:page-response', scopeKey: 'retained-watch-fixture:' + index,
        source: 'DETERMINISTIC', status: 'COMPLETED', detail: {},
      })) })
      const frequent = await requestScheduledSiteRun({ projectId, userId, interval: 'hourly', scheduledAt: new Date(tick.getTime() + 60 * 60 * 1000), now: new Date() })
      await vi.waitFor(async () => {
        expect(await prisma.audit.findUnique({ where: { id: frequent.auditId! } })).toMatchObject({ improvementProjectedAt: expect.any(Date) })
      }, { timeout: 15_000, interval: 100 })
      const tasks = await prisma.auditExecutionTask.findMany({ where: { auditId: frequent.auditId!, workKind: { not: null } } })
      expect(tasks.every(task => task.workKind === 'bindings' || task.workKind === 'finalize')).toBe(true)
      expect(readExecutionSpec((await prisma.audit.findUniqueOrThrow({ where: { id: frequent.auditId! } })).executionSpec)?.scope).toBe('OUTCOMES')
      expect(await prisma.auditVerificationReceipt.findMany({ where: { id: { in: responses.map(receipt => receipt.id) } }, orderBy: { id: 'asc' } })).toEqual(responses)
      for (const [index, auditId] of audits.entries()) {
        const audit = await prisma.audit.findUniqueOrThrow({ where: { id: auditId } })
        expect(await getFlagDiffSummary(audit.parentId, auditId)).toEqual(comparisons[index])
        expect(await prisma.auditVerifierExecution.count({ where: { auditId, targetKey: FLAG_COMPARISON_TARGET, scopeKey: 'product' } })).toBe(1)
      }
      expect(comparisons[0].newIssues).toEqual(expect.arrayContaining([expect.objectContaining({ id: titleFlagId, status: 'OPEN' })]))
      expect(comparisons[1].inconclusive.map(flag => flag.id)).toContain(titleFlagId)
      const first = await prisma.audit.findUniqueOrThrow({ where: { id: audits[0] } })
      // This isolated process has no email provider. Reclassification after the
      // later recovery must still retain the original alert facts and retry state.
      await notifyWatchRegression(first.id)
      expect(await prisma.audit.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({
        watchRegressionCount: first.watchRegressionCount, watchRecoveryCount: first.watchRecoveryCount,
        watchNotificationStatus: 'FAILED',
      })
    } finally {
      await prisma.user.delete({ where: { id: userId } })
      availabilityStatus = 200; availabilityChallenged = false; monitoredTitleMissing = true; monitoredUnavailable = false
      await getAuditTaskQueue('browser').resume(); await resumeExternalQueues(); transport.mockRestore()
    }
  }, 90_000)

})
