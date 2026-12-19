import { describe, expect, it } from 'vitest'
import { historyExecutionFilter, historyExecutionScope, projectHistory } from '../monitoring-history'
import { categoryCoverageExecutionSelect, siteCoverageExecutionSelect } from '../site-execution'
import { initialTaskPlan } from '@/lib/audit/progressive/graph'
import { executionSpecSchema } from '../../domain/execution-spec'
import { serializeArtifact } from '@/lib/audit/progressive/contracts'
import { siteViewFixture } from '../../__tests__/site-view-fixture'
import { readSiteHomeView } from '../../site-view-contract'
import { projectSiteBoard } from '../../board-view'
import { runPresentation } from '../../presentation'
import { BOARD_PREVIEW_COPY } from '@/lib/marketing/copy/board-preview'

const coverage = { environment: 'production', requiredBindings: ['http'], observedBindings: ['http'],
  bindings: [{ key: 'http', version: 1, mechanism: 'HTTP_AVAILABILITY', config: { startUrl: 'https://example.com/' } }] }
function row(assessment: object | null) {
  return { id: 'audit', projectId: 'site', status: 'COMPLETED', failureCode: null, failedModules: [], pages: [], flags: [],
    completedAt: new Date('2026-10-11T12:00:00Z'), updatedAt: new Date(), executionSpec: { scope: 'OUTCOMES' }, recheckTrigger: 'WATCH',
    verificationAttempts: [], runRequests: [{ projectId: 'site', source: 'WATCH', verificationTarget: null,
      selections: [{ outcomeId: 'availability', outcome: { projectId: 'site', name: 'The page loads' } }],
      assessments: assessment ? [{ auditId: 'audit', outcomeId: 'availability', ...assessment }] : [] }] }
}
describe('history execution loading', () => {
  const shared = [
    { workKind: 'automatic-accounts', workState: 'COMPLETED' },
    { workKind: 'browser' },
  ]
  it('keeps each recorded scope on its own execution filter', () => {
    expect(historyExecutionScope({ scope: 'SITE', version: 'old' })).toBe('SITE')
    expect(historyExecutionScope({ scope: 'CATEGORY' })).toBe('CATEGORY')
    expect(historyExecutionScope({ scope: 'ACCOUNT_CHECKS' })).toBe('OTHER')
    expect(historyExecutionScope(null)).toBe('OTHER')
    expect(historyExecutionFilter('SITE')).toEqual([...shared, ...siteCoverageExecutionSelect.where.OR])
    expect(historyExecutionFilter('CATEGORY')).toEqual([...shared, ...categoryCoverageExecutionSelect.where.OR])
    expect(historyExecutionFilter('OTHER')).toEqual(shared)
  })
})

describe('scope completion in monitoring history', () => {
  it('identifies a retained summary without presenting missing evidence as a pass', () => {
    const history = projectHistory({ ...row(null), executionSpec: null, runRequests: [], verifierExecutions: [],
      executionHistoryPrunedAt: new Date(), reportCompleteness: 'PARTIAL', failedModules: ['flow'] } as never, ['audit'])
    const view = siteViewFixture()
    view.monitoringHistory = [history]
    view.monitoringTrend = [history]
    const parsed = readSiteHomeView(JSON.parse(JSON.stringify(view)), view.site.siteId)
    const board = projectSiteBoard(parsed, view.site.siteId, true, false, null)
    expect(board.timelineEvents[0]).toMatchObject({ title: BOARD_PREVIEW_COPY.history.summary,
      coverageNote: BOARD_PREVIEW_COPY.history.detailsPruned, state: 'unknown' })
    expect(board.monitoringPoints[0].flagCount).toBeNull()
  })

  it('keeps finished collection distinct from partial coverage through the wire and Timeline', () => {
    const audit = { ...row(null), executionSpec: null, runRequests: [], reportCompleteness: 'PARTIAL',
      evidenceCoverage: { metadata: true, desktopScreenshot: true }, failedModules: ['flow'], verifierExecutions: [] }
    const history = projectHistory(audit as never, ['audit'])
    const view = siteViewFixture()
    view.monitoringHistory = [history]
    view.monitoringTrend = [history]
    const parsed = readSiteHomeView(JSON.parse(JSON.stringify(view)), view.site.siteId)
    const board = projectSiteBoard(parsed, view.site.siteId, true, false, null)
    expect(runPresentation({ ...audit, auditId: audit.id, auditStatus: audit.status, startedAt: audit.completedAt }).state).toBe('idle')
    expect(history).toMatchObject({ executionState: 'COMPLETED', completionState: 'PARTIAL', result: null })
    expect(board.timelineEvents[0]).toMatchObject({ title: BOARD_PREVIEW_COPY.incomplete, state: 'unknown', coverageNote: '' })
    expect(board.monitoringPoints[0].flagCount).toBeNull()
  })

  it.each([
    { failureCode: 'AI_CONTRACT_INVALID', failedModules: [], evidenceCoverage: {} },
    { failureCode: 'AUDIT_TIMEOUT', failureStage: 'capturing', failedModules: [], evidenceCoverage: { metadata: true } },
    { failureCode: null, failedModules: ['browser'], evidenceCoverage: { metadata: true } },
    { failureCode: null, failedModules: ['flow'], evidenceCoverage: {} },
  ])('retains incomplete execution when collection did not finish: %j', facts => {
    const audit = { ...row(null), ...facts, executionSpec: null, runRequests: [], reportCompleteness: 'PARTIAL', verifierExecutions: [] }
    const history = projectHistory(audit as never, ['audit'])
    const view = siteViewFixture(); view.monitoringHistory = [history]
    expect(history).toMatchObject({ executionState: 'PARTIAL', completionState: 'PARTIAL' })
    expect(projectSiteBoard(view, view.site.siteId, true, false, null).timelineEvents[0])
      .toMatchObject({ title: BOARD_PREVIEW_COPY.incomplete, state: 'unknown' })
  })

  it('counts completed core observations in the trend when only enrichment was unavailable', () => {
    const audit = { ...row(null), executionSpec: null, runRequests: [], reportCompleteness: 'PARTIAL',
      failureCode: 'AUDIT_PIPELINE_FAILED', failureStage: 'judging', evidenceCoverage: { metadata: true },
      failedModules: ['judge'], pages: [{ status: 'COMPLETED' }], verifierExecutions: [] }
    expect(projectHistory(audit as never, ['audit'])).toMatchObject({ executionState: 'COMPLETED', completionState: 'COMPLETED' })
  })

  it('never uses completed collection to certify missing targeted verification', () => {
    const audit = { ...row({ state: 'COULD_NOT_VERIFY', coverage, evidence: { reason: 'bot_wall' } }), verifierExecutions: [] }
    expect(projectHistory(audit as never, [])).toMatchObject({ executionState: 'COMPLETED', completionState: 'PARTIAL', result: 'COULD_NOT_VERIFY' })
  })

  it('keeps an uncollected broad page in the historical completion denominator', () => {
    const targetUrl = 'https://example.com/', peer = targetUrl + 'pricing'
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'SITE', targetUrl,
      environment: 'production', checks: { 'no-https': 1 }, outcomes: [], verificationTarget: null, monitoringPages: [targetUrl, peer] })
    const audit = { ...row(null), parentId: null, executionSpec: spec, runRequests: [], pages: [{ url: targetUrl, status: 'COMPLETED' }], verifierExecutions: [
      { targetKey: 'projection:flag-comparison', status: 'COMPLETED', detail: { kind: 'flag-comparison', version: 1, auditId: 'audit', parentAuditId: null,
        summary: { newIssues: [], unchanged: [], regressed: [], fixed: [], inconclusive: [] } } },
      { targetKey: 'module:security', status: 'COMPLETED', detail: { kind: 'site-module-check', version: 1, module: 'security', applicable: true, passed: true,
        pageUrl: targetUrl, assertions: ['https', 'image-transport'].map(key => ({ key, name: key, expected: 'Safe', observed: 'Observed', passed: true, complete: true })),
        execution: { auditId: 'audit', taskId: 'security', checkVersion: 1, source: 'http', collectedAt: '2026-10-11T12:00:00.000Z' } } },
    ] }
    expect(projectHistory(audit as never, [])).toMatchObject({ scope: 'SITE', completionState: 'PARTIAL' })
    const collected = { ...audit, pages: [...audit.pages, { url: peer, status: 'COMPLETED' }] }
    expect(projectHistory(collected as never, [])).toMatchObject({ completionState: 'PARTIAL' })
    const primary = audit.verifierExecutions[1]
    collected.verifierExecutions = [...audit.verifierExecutions, { ...primary, detail: { ...primary.detail, pageUrl: peer,
      execution: { ...primary.detail.execution, taskId: 'linked-security' } } }]
    expect(projectHistory(collected as never, [])).toMatchObject({ completionState: 'COMPLETED' })
  })
  it('does not let unavailable account behavior become a complete account history entry', () => {
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'ACCOUNT_CHECKS', targetUrl: 'https://example.com/',
      environment: 'production', checks: {}, outcomes: [], verificationTarget: null, accountChecks: { revision: 2, mode: 'routine' } })
    const audit = { ...row(null), executionSpec: spec, runRequests: [] }
    const observation = { kind: 'signed_in', state: 'verified', detail: 'Signed-in navigation was observed.', pageUrl: spec.targetUrl, evidence: {} }
    expect(projectHistory(audit as never, [], [], serializeArtifact('automatic-accounts', { observations: [observation] })))
      .toMatchObject({ result: 'CLEAR', completionState: 'COMPLETED' })
    expect(projectHistory(audit as never, [], [], serializeArtifact('automatic-accounts', { observations: [
      observation, { ...observation, kind: 'deletion', state: 'unavailable' },
    ] }))).toMatchObject({ result: 'COULD_NOT_VERIFY', completionState: 'PARTIAL' })
  })
  it('agrees with run reads on the exact immutable diagnostic attempt', () => {
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'DIAGNOSTIC', targetUrl: 'https://example.com/',
      environment: 'production', checks: { 'no-https': 1 }, outcomes: [], verificationTarget: {
        kind: 'DIAGNOSTIC', checkId: 'no-https', pageUrl: 'https://example.com/', parentAuditId: 'before', attemptId: 'attempt',
      } })
    const audit = { ...row(null), parentId: 'before', executionSpec: spec, runRequests: [], verificationAttempts: [{
      id: 'attempt', sourceAuditId: 'before', verificationAuditId: 'audit', comparable: true, outcome: 'IMPROVED',
      evidenceReference: { beforeAuditId: 'before', afterAuditId: 'audit' },
    }] }
    expect(projectHistory(audit as never, [])).toMatchObject({ result: 'CLEAR', completionState: 'COMPLETED' })
    audit.verificationAttempts[0].outcome = 'UNCHANGED'
    expect(projectHistory(audit as never, [])).toMatchObject({ result: 'FLAG', completionState: 'COMPLETED' })
    audit.verificationAttempts[0].id = 'unrelated'
    expect(projectHistory(audit as never, [])).toMatchObject({ result: 'COULD_NOT_VERIFY', completionState: 'PARTIAL' })
  })
  it('uses the recorded category scope, required tasks and immutable assessment in history', () => {
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'CATEGORY', targetUrl: 'https://example.com/', environment: 'production',
      category: { area: 'security', sourceAuditId: 'full', pages: ['https://example.com/'] }, checks: { 'no-https': 1 }, outcomes: [], verificationTarget: null })
    const receipt = { targetKey: 'module:security', status: 'COMPLETED', detail: { kind: 'site-module-check', version: 1, module: 'security',
      pageUrl: spec.targetUrl, passed: true, applicable: true, complete: true,
      assertions: ['https', 'image-transport'].map(key => ({ key, name: key, expected: 'Safe', observed: 'Observed', passed: true, complete: true })),
      execution: { auditId: 'audit', taskId: 'security', checkVersion: 1, source: 'http', collectedAt: '2026-10-11T12:00:00.000Z' } } }
    const comparison = { targetKey: 'projection:flag-comparison', status: 'COMPLETED', detail: { kind: 'flag-comparison', version: 1, auditId: 'audit', parentAuditId: 'full',
      summary: { fixed: [], inconclusive: [], unchanged: [], regressed: [], newIssues: [] } } }
    const audit = { ...row(null), parentId: 'full', evidenceCoverage: {}, executionSpec: spec,
      runRequests: [], pages: [{ url: spec.targetUrl, status: 'COMPLETED' }],
      verifierExecutions: [receipt, comparison, ...initialTaskPlan(spec).map(task => ({ targetKey: 'task:' + task.key, status: 'COMPLETED',
        workKind: task.kind, workState: 'COMPLETED', workDependencies: task.dependencies }))] }
    expect(projectHistory(audit as never, [])).toMatchObject({ scope: 'CATEGORY', targetLabel: 'Security', result: 'CLEAR', completionState: 'COMPLETED' })
    audit.verifierExecutions = [receipt, comparison]
    expect(projectHistory(audit as never, [])).toMatchObject({ result: 'COULD_NOT_VERIFY', completionState: 'PARTIAL' })
  })
  it('shows complete proved uptime despite the absence of broad report pages', () => {
    expect(projectHistory(row({ state: 'CLEAR', coverage, evidence: { reason: 'available' } }) as never, [])).toMatchObject({ completionState: 'COMPLETED', result: 'CLEAR', scope: 'OUTCOMES' })
  })
  it.each(['missing-binding', 'missing-evidence'] as const)('does not publish a Clear declaration with %s in the selected scope', missing => {
    const audit = row({ state: 'CLEAR', coverage: missing === 'missing-binding' ? { ...coverage, observedBindings: [] } : coverage,
      evidence: missing === 'missing-evidence' ? {} : { reason: 'available' } })
    const history = projectHistory(audit as never, [])
    expect(history).toMatchObject({ executionState: 'COMPLETED', completionState: 'PARTIAL', result: 'COULD_NOT_VERIFY' })
    const view = siteViewFixture(); view.monitoringHistory = [history]
    const parsed = readSiteHomeView(JSON.parse(JSON.stringify(view)), view.site.siteId)
    expect(projectSiteBoard(parsed, view.site.siteId, true, false, null).timelineEvents[0])
      .toMatchObject({ title: BOARD_PREVIEW_COPY.incomplete, state: 'unknown', resultLabel: BOARD_PREVIEW_COPY.history.uncertain })
  })

  it('preserves a confirmed Flag when other selected evidence remains incomplete', () => {
    const audit = row({ state: 'FLAG', coverage: { ...coverage, observedBindings: [] }, evidence: { reason: 'unavailable' } })
    expect(projectHistory(audit as never, [])).toMatchObject({ completionState: 'PARTIAL', result: 'FLAG' })
  })

  it('does not publish Clear from a failed account check with a retained positive artifact', () => {
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'ACCOUNT_CHECKS', targetUrl: 'https://example.com/',
      environment: 'production', checks: {}, outcomes: [], verificationTarget: null, accountChecks: { revision: 2, mode: 'routine' } })
    const audit = { ...row(null), status: 'FAILED', executionSpec: spec, runRequests: [] }
    const artifact = serializeArtifact('automatic-accounts', { observations: [
      { kind: 'signed_in', state: 'verified', detail: 'Signed-in navigation was observed.', pageUrl: spec.targetUrl, evidence: {} },
    ] })
    expect(projectHistory(audit as never, [], [], artifact)).toMatchObject({ result: 'COULD_NOT_VERIFY', completionState: 'FAILED' })
  })
  it('keeps the original repair link when a new finding has the same title', () => {
    const source = { id: 'original', problem: 'Billing page is unavailable', auditId: 'before' }
    const finding = { id: 'current', problem: source.problem, severity: 'HIGH', confidence: 1, checkId: 'page-http-error' }
    const attempt = { id: 'attempt', comparable: true, outcome: 'UNCHANGED', handoffReference: 'flag:original', sourceAuditId: 'before',
      verificationAuditId: 'audit', evidenceReference: { beforeAuditId: 'before', afterAuditId: 'audit' } }
    const spec = executionSpecSchema.parse({ version: 1, engine: 'progressive-v1', scope: 'DIAGNOSTIC', targetUrl: 'https://example.com/billing',
      environment: 'production', checks: { 'page-http-error': 1 }, outcomes: [], verificationTarget: {
        kind: 'DIAGNOSTIC', checkId: 'page-http-error', pageUrl: 'https://example.com/billing', parentAuditId: 'before', attemptId: 'attempt',
      } })
    const audit = { ...row(null), parentId: 'before', executionSpec: spec, runRequests: [], flags: [finding], verificationAttempts: [attempt] }
    const pricing = { ...source, problem: 'Pricing nav link does not reach a pricing section or page', checkId: 'flow-pricing-nav-broken' }
    expect(projectHistory(audit as never, [], [pricing]).flags).toEqual([{ id: 'original', title: 'The pricing link doesn’t reach pricing' }])
    const history = projectHistory(audit as never, [], [source])
    expect(history).toMatchObject({ result: 'FLAG', flags: [{ id: 'original', title: source.problem }] })
    const view = siteViewFixture(); view.monitoringHistory = [history]
    expect(projectSiteBoard(view, view.site.siteId, true, false, null).timelineEvents[0]).toMatchObject({
      flags: [{ id: 'original', href: `/sites/${view.site.siteId}/flags/original` }],
    })
    expect(projectHistory(audit as never, [], [{ ...source, auditId: 'other' }]).flags).toEqual([{ id: 'current', title: source.problem }])
    expect(projectHistory({ ...audit, parentId: 'other' } as never, [], [source]).flags).toEqual([{ id: 'current', title: source.problem }])
    expect(projectHistory({ ...audit, verificationAttempts: [{ ...attempt, verificationAuditId: 'other' }] } as never, [], [source]).flags)
      .toEqual([{ id: 'current', title: source.problem }])
  })
  it('keeps missing and blocked evidence partial rather than deriving completeness from run completion', () => {
    for (const assessment of [{ state: 'COULD_NOT_VERIFY', coverage, evidence: { reason: 'bot_wall' } },
      { state: 'CLEAR', coverage: { ...coverage, observedBindings: [] }, evidence: { reason: 'available' } }])
      expect(projectHistory(row(assessment) as never, []).completionState).toBe('PARTIAL')
  })
})
