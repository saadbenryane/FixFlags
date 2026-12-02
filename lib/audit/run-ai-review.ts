import { beginPrescriptionUsage } from './prescription-usage'
import { assertPrescriptionScope, prescriptionCommitSchema, prescriptionHash, type PrescriptionScope } from './prescription-scope'
import { TaskFailure } from './progressive/contracts'
import { executionWrite } from '@/lib/audit/execution-ownership'
import { currentExecutionOwnership } from './execution-ownership'
import { prisma } from '@/lib/db'
import { mergePrescriptionResults, flagKeyForRow } from './persist'
import { JudgeContractError } from './validate-judge-output'
import { loadAuditScreenshotBase64 } from './load-screenshot-base64'
import type { PageMetadata } from './metadata'
import { logPipelineEvent } from './pipeline-log'
import { remainingAiReportCredits } from './ai-report-entitlement'
import { hasUnlimitedScans } from '@/lib/auth/permissions'
import { PartialPrescriptionError, runPrescriptionWithRetry } from './judge-prescription'
import { loadTechnologyProfile, technologyNamesForPrompt } from './technology-profile'
import { renderedContentMetadata } from './browser/rendered-copy'
import { publicSupportingObservations } from './flag-observations'
import { isCustomerFlag } from './attention'
import { prescriptionContextPage } from './prescription-policy'
import { nativePrescriptionDefinitions } from './prescription-plan'
import { prepareProviderScreenshot } from './provider-screenshot'
import { navigationDestinationKey } from './url-identity'

export type PrescriptionRunUsage = {
  inputTokens: number
  outputTokens: number
  model: string
  cacheReadTokens: number
  cacheWriteTokens: number
}

const NO_PRESCRIPTION_USAGE: PrescriptionRunUsage = {
  inputTokens: 0, outputTokens: 0, model: '', cacheReadTokens: 0, cacheWriteTokens: 0,
}

function prescriptionUsage(usage: { inputTokens: number; outputTokens: number; model: string; cacheReadTokens?: number; cacheWriteTokens?: number }): PrescriptionRunUsage {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    model: usage.model,
    cacheReadTokens: usage.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.cacheWriteTokens ?? 0,
  }
}

/** Run phase-2 prescription on a triage-completed audit and unlock fix prompts. */
export async function runAiReview(auditId: string, deadline?: number, flagKeys?: readonly string[], scope?: PrescriptionScope): Promise<PrescriptionRunUsage> {
  const owner = currentExecutionOwnership()
  if (!owner?.taskId || owner.auditId !== auditId) throw new Error('Prescription requires its execution task')
  if (!scope) throw new TaskFailure('PRESCRIPTION_SCOPE_MISSING', false)
  const audit = await prisma.audit.findUnique({
    where: { id: auditId },
    include: {
      flags: { orderBy: { position: 'asc' } },
      rubrics: true,
    },
  })

  if (!audit) throw new Error(`Audit ${auditId} not found`)
  if (audit.aiReviewAt) return NO_PRESCRIPTION_USAGE
  if (!audit.triageAt) {
    throw new Error(`Audit ${auditId} has not completed triage`)
  }
  if (audit.status !== 'COMPLETED' && audit.status !== 'JUDGING') {
    throw new Error(`Audit ${auditId} is not ready for prescription`)
  }
  if (!audit.userId) {
    throw new Error(`Audit ${auditId} must be claimed before prescription`)
  }

  // A retry can acknowledge committed guidance without authorizing new work.
  const receipt = await prisma.auditPipelineEvent.findFirst({ where: { auditId, executionId: owner.taskId,
    event: 'prescription_guidance_committed' }, orderBy: { sequence: 'desc' }, select: { detail: true } })
  const parsed = prescriptionCommitSchema.safeParse(receipt?.detail)
  if (parsed.success && parsed.data.scopeHash === prescriptionHash(scope)) {
    assertPrescriptionScope(scope, audit.flags, new Map(parsed.data.guidance.map(item => [item.id, item.hash])))
    return NO_PRESCRIPTION_USAGE
  }
  assertPrescriptionScope(scope, audit.flags)

  const user = await prisma.user.findUnique({
    where: { id: audit.userId },
    select: { id: true, role: true, plan: true, auditsUsed: true, auditsLimit: true },
  })
  if (!user) throw new Error('Audit owner not found')
  if (!hasUnlimitedScans(user) && (await remainingAiReportCredits(user)) <= 0) {
    throw new TaskFailure('PRESCRIPTION_CREDIT_LIMIT', false)
  }

  const requested = flagKeys ? [...new Set(flagKeys)] : null
  if (requested?.some(key => !audit.flags.some(flag => flagKeyForRow(flag) === key))) {
    throw new TaskFailure('PRESCRIPTION_FLAGS_MISSING', false)
  }
  const selectedRows = requested ? audit.flags.filter(flag => requested.includes(flagKeyForRow(flag))) : audit.flags
  assertPrescriptionScope(scope, selectedRows)
  if (!selectedRows.length) return NO_PRESCRIPTION_USAGE
  if (nativePrescriptionDefinitions(selectedRows.map(flag => ({ ...flag, flagKey: flagKeyForRow(flag) })))) {
    if (!await mergePrescriptionResults(auditId, 'native-recipe', { scope })) throw new TaskFailure('PRESCRIPTION_NATIVE_DEFINITION_CHANGED', false)
    return NO_PRESCRIPTION_USAGE
  }
  const contextPage = prescriptionContextPage(selectedRows)
  const linked = contextPage !== null && contextPage !== navigationDestinationKey(audit.url)
  const linkedPage = linked ? await prisma.auditPage.findUnique({
    where: { auditId_normalizedUrl: { auditId, normalizedUrl: contextPage }, url: contextPage },
    select: { id: true, url: true, position: true, htmlMetadata: true },
  }) : null
  const recordedMetadata = (linked ? linkedPage?.htmlMetadata : contextPage ? audit.htmlMetadata : null) as PageMetadata | null
  if (contextPage && !recordedMetadata) throw new TaskFailure(linked ? 'PRESCRIPTION_PAGE_METADATA_MISSING' : 'PRESCRIPTION_PRIMARY_METADATA_MISSING', false)
  const copyIncomplete = recordedMetadata?.renderedCopy !== undefined && !recordedMetadata.renderedCopy?.complete
  const observedUrl = recordedMetadata?.renderedCopy?.pageUrl
  if (copyIncomplete || (observedUrl && navigationDestinationKey(observedUrl) !== contextPage) || (linked && !observedUrl))
    throw new TaskFailure(linked ? 'PRESCRIPTION_PAGE_COPY_INCOMPLETE' : 'PRESCRIPTION_PRIMARY_COPY_INCOMPLETE', false)
  // Mixed-page work retains each finding's own observations and receives no shared capture.
  const metadata = recordedMetadata ? renderedContentMetadata(recordedMetadata) : null
  const { desktopBase64, mobileBase64 } = contextPage
    ? await loadAuditScreenshotBase64(auditId, linkedPage ?? undefined) : { desktopBase64: null, mobileBase64: null }
  if (contextPage && !desktopBase64) throw new TaskFailure(linked ? 'PRESCRIPTION_PAGE_CAPTURE_MISSING' : 'PRESCRIPTION_PRIMARY_CAPTURE_MISSING', true)
  const [desktopScreenshot, mobileScreenshot] = await Promise.all([
    prepareProviderScreenshot(desktopBase64), prepareProviderScreenshot(mobileBase64),
  ])
  const techStack = technologyNamesForPrompt(await loadTechnologyProfile(auditId))
  const existingFlags = selectedRows.map((flag) => {
    const supportingObservations = publicSupportingObservations(flag.supportingObservations).map(item => ({
      source: item.source, checkId: item.checkId, checkVersion: item.checkVersion, pageUrl: item.pageUrl,
      evidence: item.evidence, recordedAt: item.recordedAt, references: item.references,
    }))
    if (flag.supportingObservations != null && !supportingObservations.length)
      throw new JudgeContractError('Recorded supporting observations could not be read for prescription')
    return {
      flagKey: flagKeyForRow(flag),
      source: flag.source,
      rubric: flag.rubric,
      severity: flag.severity,
      problem: flag.problem,
      checkId: flag.checkId,
      evidence: flag.evidence,
      whyItMatters: flag.whyItMatters,
      verificationRule: flag.verificationRule,
      pageUrl: flag.pageUrl,
      fix: flag.fix,
      attention: isCustomerFlag(flag) ? 'flag' as const : 'recommendation' as const,
      causeCertainty: flag.causeCertainty,
      fixConfidence: flag.fixConfidence,
      supportingObservations,
    }
  })

  await executionWrite(tx => tx.audit.update({
    where: { id: auditId },
    // Prescription enriches an already completed report. Its lease and events
    // track execution without reopening the analysis or its monitoring run.
    data: { includeAi: true },
  }))
  await logPipelineEvent(auditId, { stage: 'judging', event: 'prescription_started', detail: 'guidance_contract=2' })

  let prescription
  try {
    prescription = await runPrescriptionWithRetry(
      {
        url: contextPage ?? audit.url,
        metadata,
        techStack,
        existingFlags,
        onAttempt: (model, bound) => beginPrescriptionUsage(auditId, model, bound),
        rubrics: audit.rubrics.map((r) => ({
          name: r.name,
          grade: r.grade,
          score: r.score,
          summary: r.summary ?? '',
        })),
      },
      desktopScreenshot,
      mobileScreenshot,
      deadline === undefined ? undefined : Math.max(1, deadline - Date.now() - 5000)
    )
  } catch (error) {
    const cause = error instanceof PartialPrescriptionError ? error.cause : error
    const errorMsg = cause instanceof Error ? cause.message : 'Prescription failed'

    await logPipelineEvent(auditId, {
      stage: 'judging',
      event: 'prescription_failed',
      error: errorMsg,
    })
    if (error instanceof PartialPrescriptionError) {
      await mergePrescriptionResults(auditId, error.partial.output, { scope })
    }

    // The durable task owner decides recovery or terminal failure. A failed
    // provider attempt cannot publish a terminal customer state while retrying.
    throw cause
  }

  await logPipelineEvent(auditId, { stage: 'finalizing', event: 'prescription_persist' })
  await mergePrescriptionResults(auditId, prescription.output, { scope })

  // The execution engine publishes aiReviewAt and cost only after every
  // admitted guidance task has committed its result.
  return prescriptionUsage(prescription.usage)
}
