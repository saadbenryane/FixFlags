import { createHash } from 'node:crypto'
import type { OutcomeAssessmentState, Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { FLAG_COMPARISON_TARGET, flagComparisonAuditScopeSelect, readFlagComparisonFacts, comparisonEvidenceComplete, type FlagComparisonAuditScope, type FlagDiffSummary } from '@/lib/audit/flag-comparison'
import type { CustomerFlagInput } from '@/lib/audit/attention'
import { isCustomerFlag, hasUnavailableFlagEvidence } from '@/lib/audit/attention'
import { recordedSiteAssessmentSchema, type SiteAssessment } from '../assessment-contract'
import { projectSiteAssessment, recordedRunFlags } from '../assessment'
import { canonicalIntent, readExecutionSpec } from '../domain/execution-spec'
import { buildCoverageFacts, coverageObservationTimes, type CoverageExecution } from '../coverage'
import { SITE_COVERAGE_MAX_AGE_MS } from '../evidence-freshness'
import { executionPageCoverage, recordedPageEvidenceScope } from '../page-coverage'
import { categoryCoverageFact, type CategoryEvidenceAudit } from './category-evidence'
import { categoryCoverageExecutionSelect } from './site-execution'
import type { RecordedCompletionTask } from '@/lib/audit/progressive/recorded-completeness'

type AssessmentObservation = { outcomeId: string; state: OutcomeAssessmentState; validUntil: Date }
type RecordedAudit = FlagComparisonAuditScope & Pick<CategoryEvidenceAudit, 'id' | 'status' | 'completedAt' | 'executionSpec' |
  'evidenceCoverage' | 'failedModules' | 'failureCode' | 'pages'> & {
  verifierExecutions: Array<CoverageExecution & RecordedCompletionTask>;
  flags: CustomerFlagInput[];
}
function specHash(spec: unknown) { return createHash('sha256').update(canonicalIntent(spec)).digest('hex') }
const findingGroups = ['newIssues', 'unchanged', 'regressed', 'inconclusive'] as const
function customerReferences(summary: FlagDiffSummary) {
  return findingGroups.flatMap(group => summary[group].flatMap((flag, index) =>
    isCustomerFlag(group === 'inconclusive' ? flag : { ...flag, status: undefined }) ? [{ group, index }] : []))
}
type RecordedSiteResult = { assessment: SiteAssessment; findings: FlagDiffSummary['newIssues'] | null }

export function validateRecordedConclusion(facts: ReturnType<typeof readFlagComparisonFacts>,
  executionSpec: Prisma.JsonValue, completedAt: Date | null) {
  const spec = readExecutionSpec(executionSpec)
  const saved = recordedSiteAssessmentSchema.parse(facts.siteAssessment)
  if (!spec || !['SITE', 'CATEGORY'].includes(spec.scope) || saved.specHash !== specHash(executionSpec) ||
    saved.assessment.checkedAt !== completedAt?.toISOString()) throw new Error('Recorded assessment scope changed')
  const summary = facts.summary
  const savedFindings = saved.customerFlags.map(item => summary[item.group][item.index])
  if (savedFindings.some(item => !item || hasUnavailableFlagEvidence(item)) ||
    saved.assessment.completeness === 'FULL' && !comparisonEvidenceComplete(summary)) throw new Error('Recorded finding evidence changed')
  return { saved, savedFindings }
}

/** Read the published conclusion without applying today's detector definitions.
 * Legacy receipts retain the existing evidence-based interpretation. */
export function projectRecordedSiteResult(input: {
  audit: RecordedAudit; executionSpec?: Prisma.JsonValue; status?: string; assessments: AssessmentObservation[]; now: Date;
}): RecordedSiteResult {
  const { audit, now } = input, executionSpec = input.executionSpec ?? audit.executionSpec
  const spec = readExecutionSpec(executionSpec), status = input.status ?? audit.status
  const pageScope = recordedPageEvidenceScope({ ...audit, executionSpec })
  const publication = audit.verifierExecutions.find(row => row.targetKey === FLAG_COMPARISON_TARGET && row.status === 'COMPLETED')
  let invalidSnapshot = false
  let findings: RecordedSiteResult['findings'] = null
  let facts: ReturnType<typeof readFlagComparisonFacts> | undefined
  if (publication) {
    try {
      facts = readFlagComparisonFacts(publication.detail, audit)
      if (facts.siteAssessment !== undefined) {
        const { saved, savedFindings } = validateRecordedConclusion(facts, executionSpec, audit.completedAt)
        findings = savedFindings
        if (status === 'COMPLETED' && audit.status === 'COMPLETED') {
          const observationTimes = coverageObservationTimes(audit.verifierExecutions, pageScope)
          const observedAreas = saved.assessment.requiredAreas.flatMap(area => {
            const observedAt = observationTimes.get(area)
            return observedAt ? [{ area, deadline: Date.parse(observedAt) + SITE_COVERAGE_MAX_AGE_MS }] : []
          })
          const publishedDeadline = saved.assessment.validUntil ? Date.parse(saved.assessment.validUntil) : Infinity
          const deadline = Math.min(publishedDeadline, ...observedAreas.map(item => item.deadline))
          // Expiry qualifies current assurance without rewriting the stored
          // publication or applying a different finding/attention policy.
          const assessment: SiteAssessment = deadline < publishedDeadline
            ? { ...saved.assessment, validUntil: new Date(deadline).toISOString() } : saved.assessment
          if (assessment.validUntil && Date.parse(assessment.validUntil) <= now.getTime()) {
            const gaps = [...assessment.gaps]
            for (const item of observedAreas.filter(item => item.deadline <= now.getTime()))
              if (!gaps.some(gap => gap.area === item.area && gap.reason === 'stale')) gaps.push({ area: item.area, reason: 'stale' })
            if (!gaps.some(gap => gap.reason === 'stale')) gaps.push({ area: null, reason: 'stale' })
            return { assessment: { ...assessment, result: assessment.result === 'CLEAR' ? 'STALE' : assessment.result, gaps }, findings }
          }
          return { assessment, findings }
        }
      }
    } catch { invalidSnapshot = true }
  }
  if (facts && findings === null) {
    const summary = facts.summary
    findings = customerReferences(summary).map(item => summary[item.group][item.index])
  }
  const coverage = spec?.category ? [categoryCoverageFact({ ...audit, executionSpec }, now)!] : buildCoverageFacts({
    auditStatus: audit.status, completedAt: audit.completedAt, now, evidenceCoverage: audit.evidenceCoverage,
    failedModules: audit.failedModules, verifierExecutions: audit.verifierExecutions,
    pageScope, flags: [],
  })
  const recorded = recordedRunFlags({ executionSpec, audit })
  const assessment = projectSiteAssessment({ status, executionSpec, coverage, now, checkedAt: audit.completedAt,
    pagesComplete: executionPageCoverage({ auditId: audit.id, executionSpec, pages: audit.pages,
      executions: audit.verifierExecutions, failedModules: audit.failedModules }).complete,
    flags: recorded.flags.filter(flag => isCustomerFlag({ ...flag, status: undefined })),
    assessmentComplete: recorded.complete && !invalidSnapshot,
    outcomes: spec?.outcomes.map(outcome => {
      const assessment = input.assessments.find(item => item.outcomeId === outcome.id)
      return { id: outcome.id, state: assessment?.state ?? 'COULD_NOT_VERIFY', validUntil: assessment?.validUntil }
    }),
  })
  return { assessment, findings }
}

/** Prepare a conclusion for the comparison being committed. Read-only callers
 * never backfill old publications or replace their original conclusions. */
export async function preparePublishedSiteAssessment(auditId: string, comparison: unknown) {
  const audit = await prisma.audit.findUniqueOrThrow({ where: { id: auditId }, select: {
    id: true, ...flagComparisonAuditScopeSelect, status: true, completedAt: true, executionSpec: true,
    evidenceCoverage: true, failedModules: true, failureCode: true,
    pages: { select: { url: true, status: true } }, verifierExecutions: categoryCoverageExecutionSelect,
    outcomeAssessments: { select: { outcomeId: true, state: true, validUntil: true } },
  } })
  if (audit.status !== 'COMPLETED' || !audit.completedAt) throw new Error('A Site conclusion requires its completed observation')
  const facts = readFlagComparisonFacts(comparison, audit)
  const { assessment } = projectRecordedSiteResult({
    audit: { ...audit, flags: [], verifierExecutions: [...audit.verifierExecutions.filter(row => row.targetKey !== FLAG_COMPARISON_TARGET),
      { targetKey: FLAG_COMPARISON_TARGET, status: 'COMPLETED', detail: comparison }] },
    assessments: audit.outcomeAssessments, now: audit.completedAt,
  })
  return recordedSiteAssessmentSchema.parse({ version: 1, specHash: specHash(audit.executionSpec),
    customerFlags: customerReferences(facts.summary), assessment })
}
