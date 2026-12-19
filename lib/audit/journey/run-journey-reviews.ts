import { beginProviderUsage, type ProviderUsageAdmission, type ProviderUsagePhase } from '../provider-usage'
import { executionWrite } from '@/lib/audit/execution-ownership'
import { prisma } from '@/lib/db'
import { getAuditBrowser } from '@/lib/audit/screenshot'
import { logger } from '@/lib/logger'
import { PIPELINE_PROGRESS_SUBSTEP } from '@/lib/audit/progress'
import { logPipelineEvent } from '@/lib/audit/pipeline-log'
import { parseProductContract } from '@/lib/audit/product-contract'
import type { PageMetadata } from '@/lib/audit/metadata'
import { detectPagePurpose } from '@/lib/audit/page-purpose'
import { planJourney, isPlannerProviderConfigured } from './planner'
import { evaluateJourney } from './evaluator'
import { assessJourneyEvaluation, type JourneyAssessment } from './evaluation-grounding'
import { createJourneyAIGuard } from './ai-guard'
import { runJourneyTemplate } from './run-template'
import type { JourneyFindingDraft } from './types'
import type { OverlayObservation, OverlayTarget } from '../checks/overlay-evidence'
import { projectedJourneyFinding, readJourneyContext, type JourneyObservation } from '../checks/journey-evidence'
import { selectJourneyRuns, type JourneyRun } from './review-scope'
import { convertEvaluationToFindings, prepareJourneyFindings, type JourneyReviewDraft } from './review-findings'
import { recordJourneyResult } from './review-persistence'
import { observeJourneyPlan } from './plan-observation'
import { PageCaptureError, PUBLIC_SIGN_IN_REDIRECT } from '../browser/page-capture'
import { AuditDeadlineError } from '../pipeline-errors'

// Keep existing callers on their established API while each responsibility has one owner.
export { orderJourneysFromContract } from './review-scope'
export { shouldKeepBrokenPromise, convertEvaluationToFindings, omitRepeatedCustomerFindings } from './review-findings'

const JOURNEY_BUDGET_MS = 55_000
const JOURNEY_START_WINDOW_MS = 8_000

export async function persistJourneyResult(auditId: string, result: JourneyReviewDraft,
  boundOutcome?: { outcomeId: string; bindingKey: string }, allowedCheckIds?: readonly string[], deferProjectedFlags = false) {
  return recordJourneyResult(auditId, result, prepareJourneyFindings(result, allowedCheckIds), boundOutcome, deferProjectedFlags)
}

export async function runJourneyReviewsForAudit(
  auditId: string,
  startUrl: string,
  options: { included: boolean; allowModel?: boolean; deadline: number; metadata: PageMetadata | null; scanAccess?: import('@/lib/audit/scan-access').ScanAccessConfig | null;
    overlayExpectedTargets?: OverlayTarget[]; overlayPhases?: string[]; allowedCheckIds?: readonly string[];
    expectedJourneyConditions?: Array<NonNullable<ReturnType<typeof readJourneyContext>>>;
    recordedJourneyConditions?: Array<NonNullable<ReturnType<typeof readJourneyContext>>>;
    journeyRuns?: JourneyRun[]; journeyPageOnly?: boolean; completeReview?: boolean;
    onAssessment?: (assessment: JourneyAssessment) => void;
    onPageObservations?: (observations: JourneyObservation[]) => void;
    onJourneyFindings?: (findings: JourneyFindingDraft[]) => void;
    onOverlayObservations?: (observations: OverlayObservation[]) => void }
): Promise<number> {
  if (!options.included) return 0

  await executionWrite(tx => tx.audit.update({
    where: { id: auditId },
    data: { progress: PIPELINE_PROGRESS_SUBSTEP.JOURNEY_START },
  }))
  await logPipelineEvent(auditId, {
    stage: 'JOURNEY_REVIEW',
    event: 'started',
  })

  const auditRow = options.journeyRuns ? null : await prisma.audit.findUnique({
    where: { id: auditId },
    select: { productContract: true, journeyPriority: true },
  })
  const contract = parseProductContract(auditRow?.productContract)
  const purpose = options.metadata ? detectPagePurpose(options.metadata, startUrl).purpose : null
  const journeyRuns = options.journeyRuns ?? selectJourneyRuns(contract, purpose,
    { ...options, journeyPriority: auditRow?.journeyPriority })

  const browser = await getAuditBrowser()
  let findingCount = 0
  const phaseDeadline = (reserveMs = 0) => Math.min(options.deadline - reserveMs, Date.now() + JOURNEY_BUDGET_MS)
  const aiGuard = createJourneyAIGuard()
  let usageUnknown = false
  const admitUsage = (phase: ProviderUsagePhase): ProviderUsageAdmission => async (model, bound) => {
    const permission = aiGuard.canCall(4_000)
    if (usageUnknown || !permission.allowed) throw new Error(`Journey provider admission refused: ${usageUnknown ? 'usage unknown' : permission.reason}`)
    const record = await beginProviderUsage(auditId, phase, model, bound)
    return async result => {
      await record(result)
      const { usage } = result
      if (usage) aiGuard.tokenBudget.record(usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0), usage.outputTokens)
      else usageUnknown = true
    }
  }

  for (const journeyRun of journeyRuns) {
    const journeyType = journeyRun.journeyType
    if (Date.now() >= options.deadline - JOURNEY_START_WINDOW_MS) {
      options.onAssessment?.({ version: 1, journeyType, state: 'INCOMPLETE', reason: 'budget_unavailable', rejections: [] })
      break
    }
    try {
      let plan = null as Awaited<ReturnType<typeof planJourney>>['plan'] | null
      let plannerUsage = null as Awaited<ReturnType<typeof planJourney>>['usage'] | null
      let planningIncomplete: 'provider_failed' | 'budget_unavailable' | null = null
      if (options.allowModel && journeyType === 'multi-step-funnel' && isPlannerProviderConfigured()) {
        const planGuard = aiGuard.canCall(4_000)
        const plannerDeadline = phaseDeadline(JOURNEY_START_WINDOW_MS)
        if (!planGuard.allowed) {
          planningIncomplete = 'budget_unavailable'
          logger.info('Skipping journey planner', { reason: planGuard.reason, journeyType })
        } else {
        try {
          const planResult = await observeJourneyPlan(startUrl, contract, options.scanAccess,
            plannerDeadline, admitUsage('journey_planner'))
          plan = planResult.plan
          plannerUsage = planResult.usage
          logger.info('Journey planner succeeded', { journeyType, goal: plan.goal,
            steps: plan.steps.length, confidence: plan.confidence })
        } catch (err) {
          if (err instanceof PageCaptureError && err.code === PUBLIC_SIGN_IN_REDIRECT) throw err
          planningIncomplete = err instanceof AuditDeadlineError || Date.now() >= plannerDeadline ? 'budget_unavailable' : 'provider_failed'
          logger.warn('Journey plan unavailable; collecting native observations separately', {
            journeyType,
            err: String(err),
          })
          aiGuard.recordOutcome(0, 0, err)
        }
        if (plan) aiGuard.recordOutcome(0, 0, plannerUsage ? undefined : new Error('Provider usage unavailable'))
        }
      }

      const result = await runJourneyTemplate(browser, {
        auditId,
        startUrl,
        journeyType,
        deadlineMs: phaseDeadline(),
        scanAccess: options.scanAccess,
        plan,
        plannerUsage: plannerUsage ?? undefined,
        overlayExpectedTargets: options.overlayExpectedTargets?.filter(target => target.context.split(':')[3].startsWith('journey_' + journeyType.replaceAll('-', '_') + '_')),
        expectedJourneyRoute: journeyRun.route,
        journeyPageOnly: options.journeyPageOnly ?? Boolean(options.expectedJourneyConditions),
      })
      if (plan) {
        result.planJson = JSON.stringify(plan)
      }
      options.onOverlayObservations?.(result.overlayObservations ?? [])
      options.onPageObservations?.(result.pageObservations ?? [])
      options.onJourneyFindings?.(result.findings.filter(projectedJourneyFinding).map(finding => ({ ...finding, affectedPaths: finding.affectedPaths ?? [result.startUrl] })))
      const { findings } = await persistJourneyResult(auditId, result, undefined, options.allowedCheckIds, Boolean(options.onOverlayObservations || options.onPageObservations))
      findingCount += findings.length

      if (planningIncomplete || result.blockedReason || result.status !== 'COMPLETED' || (journeyType === 'multi-step-funnel' && result.steps.length < 3)) {
        options.onAssessment?.({ version: 1, journeyType, state: 'INCOMPLETE', reason: planningIncomplete ?? 'walk_incomplete', rejections: [] })
        await logPipelineEvent(auditId, { stage: 'JOURNEY_REVIEW', event: 'assessment_partial', status: 'partial',
          detail: `${journeyType}: ${planningIncomplete ?? result.blockedReason ?? result.status}; recorded observations retained` })
      }

      if (options.allowModel && journeyType === 'multi-step-funnel' && !planningIncomplete && result.status === 'COMPLETED' && result.steps.length >= 3 && !result.blockedReason) {
        const evalGuard = aiGuard.canCall(4_000)
        const evaluatorDeadline = phaseDeadline()
        const evaluatorTimeAvailable = Date.now() < evaluatorDeadline
        if (!evalGuard.allowed || !evaluatorTimeAvailable) {
          options.onAssessment?.({ version: 1, journeyType, state: 'INCOMPLETE', reason: 'budget_unavailable', rejections: [] })
          await logPipelineEvent(auditId, { stage: 'JOURNEY_REVIEW', event: 'assessment_partial', status: 'partial', detail: `${journeyType}: evaluator budget unavailable` })
          logger.info('Skipping journey evaluator', { reason: evaluatorTimeAvailable ? evalGuard.reason : 'deadline', journeyType })
        } else {
        try {
          const evalResult = await evaluateJourney(
            {
              url: startUrl,
              journeyType,
              goalAchieved: result.goalAchieved,
              steps: result.steps,
              summary: result.abandonedReason ?? `Completed ${result.steps.length} steps`,
              purpose,
            },
            evaluatorDeadline,
            admitUsage('journey_evaluator')
          )
          const assessed = assessJourneyEvaluation(evalResult.evaluation, result.steps, journeyType)
          options.onAssessment?.(assessed.assessment)
          if (assessed.assessment.state === 'INCOMPLETE') await logPipelineEvent(auditId, {
            stage: 'JOURNEY_REVIEW', event: 'assessment_partial', status: 'partial',
            detail: `${journeyType}: ${assessed.assessment.rejections.length} unsupported candidates; ${assessed.assessment.rejections.map(item => item.reason).join(', ')}`,
          })
          const evalFindings = convertEvaluationToFindings(
            assessed.evaluation,
            result.steps,
            startUrl,
            purpose
          )
          if (evalFindings.length > 0) {
            const persisted = await persistJourneyResult(auditId, {
              ...result,
              findings: evalFindings,
              journeyType,
            }, undefined, options.allowedCheckIds)
            findingCount += persisted.findings.length
          }
          const evaluatorUsage = evalResult.usage
          if (evaluatorUsage) await executionWrite(tx => tx.journeyReview.updateMany({
            where: { auditId, journeyType, startUrl },
            data: {
              evaluatorInputTokens: evaluatorUsage.inputTokens,
              evaluatorOutputTokens: evaluatorUsage.outputTokens,
              evaluatorModel: evaluatorUsage.model,
            },
          }))
          aiGuard.recordOutcome(0, 0, evalResult.usage ? undefined : new Error('Provider usage unavailable'))
        } catch (err) {
          const reason = err instanceof AuditDeadlineError || Date.now() >= evaluatorDeadline ? 'budget_unavailable' : 'provider_failed'
          options.onAssessment?.({ version: 1, journeyType, state: 'INCOMPLETE', reason, rejections: [] })
          await logPipelineEvent(auditId, { stage: 'JOURNEY_REVIEW', event: 'assessment_partial', status: 'partial', detail: `${journeyType}: evaluator ${reason}; native observations retained` })
          logger.warn('Journey evaluator failed', { journeyType, err: String(err) })
          aiGuard.recordOutcome(0, 0, err)
        }
        }
      }
    } catch (err) {
      const diverted = err instanceof PageCaptureError && err.code === PUBLIC_SIGN_IN_REDIRECT
      options.onAssessment?.({ version: 1, journeyType, state: 'INCOMPLETE', reason: diverted ? PUBLIC_SIGN_IN_REDIRECT : 'walk_incomplete', rejections: [] })
      if (diverted) {
        await logPipelineEvent(auditId, { stage: 'JOURNEY_REVIEW', event: 'assessment_partial', status: 'partial',
          detail: journeyType + ': requested entry redirected to sign-in' })
      } else logger.error('Journey review failed', { journeyType, err })
    }
  }

  await executionWrite(tx => tx.audit.update({
    where: { id: auditId },
    data: { ...(options.completeReview === false ? {} : { journeyReviewAt: new Date() }), progress: PIPELINE_PROGRESS_SUBSTEP.JOURNEY_DONE },
  }))
  await logPipelineEvent(auditId, {
    stage: 'JOURNEY_REVIEW',
    event: options.completeReview === false ? 'observation_completed' : 'completed',
    detail: `${findingCount} findings`,
  })

  return findingCount
}
