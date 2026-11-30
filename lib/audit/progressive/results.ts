import { z } from 'zod'
import { readExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { Prisma } from '@prisma/client'
import { checkReceiptSchema, scopeCheckEvidence, summarizeCheckAssertions } from '../checks/receipt'
import { CHECK_MODULES } from '@/lib/audit/checks/definitions'
import { recordAssertionVerifiers } from '../checks/verification'
import { searchAttentionSchema } from '../search/contracts'
import { persistDeterministicFlags } from '../persist'
import type { TaskContext } from './registry'
import { TaskFailure, type TaskArtifact } from './contracts'
import { observationsForFlag, supportingObservationsSchema } from '../flag-observations'
import { nativeHttpEvidenceSchema } from '../native-http-evidence'
import { recordedFindingArtifactsSql } from './recorded-findings'
import { relatedProjectionChecks } from '../suppression'
import { matchesRecordedVerifierPage, matchesRecordedVerifierTask } from '@/lib/improvements/verifier-scope'
import { isPublicPreviewTask, readPublicPreviewObservations } from '../checks/public-site-preview'
import { recordPublicPreviewAvailable } from '@/lib/analytics/public-preview-event'

export const flagSchema = z.object({
  checkId: z.string().min(1), rubric: z.enum(['MESSAGE', 'EXPERIENCE', 'REACH']),
  severity: z.enum(['CRITICAL', 'IMPORTANT', 'POLISH']), problem: z.string().min(1),
  evidence: z.string(), fix: z.string(), confidence: z.number().min(0).max(1),
  source: z.literal('DETERMINISTIC'), pageUrl: z.string().url().optional(),
  impactTag: z.string().nullable().optional(), affectedPaths: z.array(z.string()).optional(),
  evidenceTargets: z.array(z.object({
    kind: z.enum(['element', 'page']), source: z.literal('measured'), device: z.enum(['desktop', 'mobile']),
    rect: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite(), height: z.number().finite() }).strict().optional(),
    selector: z.string().optional(), text: z.string().optional(), label: z.string(),
    context: z.string().min(1).max(4200).optional(),
  }).strict()).optional(), verificationRule: z.string().optional(),
  attentionPolicy: searchAttentionSchema.optional(),
  supportingObservations: supportingObservationsSchema.optional(),
}).strict()
export const checkArtifactSchema = z.object({
  flags: z.array(flagSchema).max(500), receipt: checkReceiptSchema, httpEvidence: nativeHttpEvidenceSchema.optional(),
  pageResponseInterrupted: z.literal(true).optional(),
}).strict().refine(result => !result.pageResponseInterrupted || result.receipt.module === 'page-response' &&
  result.receipt.complete === false && result.receipt.execution?.source === 'http', 'Page response interruption requires an incomplete HTTP observation')

export async function recordTaskPreview(context: TaskContext, tx: Prisma.TransactionClient) {
  const { audit, task, input } = context
  if (audit.userId || audit.projectId || audit.parentId || audit.isPublic || audit.scanAccessEncrypted ||
      !input.primary || input.pageUrl !== audit.url || !isPublicPreviewTask(input.module, task.targetKey)) return
  const observations = await readPublicPreviewObservations(tx, { auditId: audit.id, pageUrl: input.pageUrl, taskId: task.id })
  if (!observations.length) return
  const site = await tx.provisionalSite.findFirst({ where: { primaryAuditId: audit.id, claimedProjectId: null }, select: { id: true } })
  if (site) await recordPublicPreviewAvailable(tx, audit.id)
}

/** A shared collector may inspect more than a category admits. Only admitted
 * findings can be committed or later reconstructed from its task artifact. */
export function scopeTaskArtifact(artifact: TaskArtifact, executionSpec: unknown): TaskArtifact {
  const spec = readExecutionSpec(executionSpec)
  if (!spec || !spec.category && spec.scope !== 'DIAGNOSTIC' || !Array.isArray(artifact.data.flags)) return artifact
  return { ...artifact, data: { ...artifact.data, flags: z.array(flagSchema).parse(artifact.data.flags)
    .filter(flag => Object.hasOwn(spec.checks, flag.checkId.split('::page:')[0])) } }
}

/** Projection and task completion share the task owner's transaction. No result can be
 * visible without its originating committed artifact, or lost after a worker exits. */
export async function commitFindings(context: TaskContext, artifact: TaskArtifact, tx: Prisma.TransactionClient) {
  const incoming = z.array(flagSchema).max(500).parse(artifact.data.flags ?? [])
  // Receipts and comparable repair proofs commit independently. An empty
  // finding result cannot change the report's accumulated actionable union.
  if (!incoming.length) return
  const receipt = artifact.data.receipt as { execution?: { collectedAt?: string } } | undefined
  const spec = readExecutionSpec(context.audit.executionSpec)
  const observed = incoming.map(flag => ({ ...flag, supportingObservations: observationsForFlag(flag,
    context.task?.id ? { auditId: context.audit.id, taskId: context.task.id,
      checkVersion: spec?.checks[flag.checkId.split('::page:')[0]] ?? null, collectedAt: receipt?.execution?.collectedAt ?? artifact.collectedAt } : undefined) }))
  const related = relatedProjectionChecks(incoming.map(flag => flag.checkId))
  const flags = [...observed, ...await recordedTaskFindings(context.audit.id, tx, context.audit.executionSpec, related)]
  // Existing overlap policy remains unchanged. Each source receipt retains its findings.
  await persistDeterministicFlags(context.audit.id, flags as import('../flag-types').DeterministicFlag[],
    { MESSAGE: null, EXPERIENCE: null, REACH: null }, tx, { authoritativeProjection: true, preservePositions: true })
}

/** Deterministic findings survive independently of rendered page compilation.
 * Read only the committed observation projection, never collected HTML or traces.
 * Incremental publication selects a whole overlap family; finalization reads all. */
export async function recordedTaskFindings(auditId: string, db: Pick<Prisma.TransactionClient, '$queryRaw'>, executionSpec?: unknown, checkIds?: readonly string[]) {
  const spec = readExecutionSpec(executionSpec)
  const selection = checkIds ? Prisma.sql`JOIN LATERAL (
    SELECT jsonb_agg(member.value ORDER BY member.position) AS findings FROM jsonb_array_elements(observed.findings)
      WITH ORDINALITY AS member(value, position)
    WHERE CASE
      WHEN split_part(member.value->>'checkId', '::page:', 1) ~ '^journey-.+-hidden-cta$' THEN 'journey-hidden-cta'
      WHEN split_part(member.value->>'checkId', '::page:', 1) ~ '^journey-.+-dead-end$' THEN 'journey-dead-end'
      ELSE split_part(member.value->>'checkId', '::page:', 1) END = ANY(${[...checkIds]}::text[])
  ) selected ON selected.findings IS NOT NULL` : Prisma.empty
  const rows = await db.$queryRaw<Array<{ findings: unknown; taskId?: string; collectedAt?: string }>>(Prisma.sql`
    SELECT ${checkIds ? Prisma.sql`selected.findings` : Prisma.sql`observed.findings`} AS findings, observed."taskId", observed."collectedAt"
    FROM (${recordedFindingArtifactsSql(auditId)}) observed ${selection} ORDER BY observed."createdAt", observed."id"`)
  return rows.flatMap(row => row.findings == null ? [] : z.array(flagSchema).max(500).parse(row.findings).map(flag => ({
    ...flag, supportingObservations: observationsForFlag(flag, row.taskId ? { auditId, taskId: row.taskId,
      checkVersion: spec?.checks[flag.checkId.split('::page:')[0]] ?? null, collectedAt: row.collectedAt } : undefined),
  })))
}

/** Module observations and repair proofs share their originating task's commit. */
export async function commitCheckReceipt(context: TaskContext, receipt: z.infer<typeof checkReceiptSchema>, tx: Prisma.TransactionClient, scopeSuffix = '') {
  if (receipt.execution && (receipt.execution.auditId !== context.audit.id || receipt.execution.taskId !== context.task.id))
    throw new TaskFailure('CHECK_RECEIPT_PROVENANCE_MISMATCH', false)
  const spec = readExecutionSpec(context.audit.executionSpec)
  const allowedCheckIds = spec?.category ? Object.keys(spec.checks) : undefined
  if (spec?.category) receipt = { ...receipt, assertions: scopeCheckEvidence({ module: receipt.module,
    flags: [], assertions: receipt.assertions, scope: { area: spec.category.area, allowedCheckIds } }).assertions }
  if (allowedCheckIds && !receipt.assertions.length && CHECK_MODULES[receipt.module]?.area !== spec!.category!.area) return
  receipt = { ...receipt, ...summarizeCheckAssertions(receipt) }
  const scopeKey = 'page:' + receipt.pageUrl + scopeSuffix + (context.input.verificationContext ? ':control:' + context.input.verificationContext : '')
  const stored = await tx.auditVerificationReceipt.upsert({
    where: { auditId_targetKey_scopeKey: { auditId: context.audit.id, targetKey: 'module:' + receipt.module, scopeKey } },
    create: { taskId: context.task.id, auditId: context.audit.id, targetKey: 'module:' + receipt.module, scopeKey,
      source: 'DETERMINISTIC', pageUrl: receipt.pageUrl, status: 'COMPLETED', checkVersion: receipt.execution?.checkVersion ?? 1,
      detail: receipt as Prisma.InputJsonValue, evidenceReference: { auditId: context.audit.id, taskId: context.task.id, module: receipt.module, pageUrl: receipt.pageUrl } }, update: {},
    select: { status: true, pageUrl: true, taskId: true, detail: true },
  })
  if (!context.audit.parentId || context.audit.executionSpec != null && !spec) return
  // A replay can retain an earlier module receipt. Only its durable evidence can supply a verdict.
  const recorded = checkReceiptSchema.safeParse(stored.detail)
  if (stored.status !== 'COMPLETED' || !recorded.success || recorded.data.module !== receipt.module ||
    !recorded.data.execution || !matchesRecordedVerifierTask(stored.taskId, recorded.data.execution.taskId) ||
    !matchesRecordedVerifierPage(stored.pageUrl, recorded.data.pageUrl) || !matchesRecordedVerifierPage(receipt.pageUrl, recorded.data.pageUrl)) return
  await recordAssertionVerifiers({ auditId: context.audit.id, parentId: context.audit.parentId, primary: context.input.primary,
    sourceFlagIds: spec?.verificationSourceFlagIds, projectId: context.audit.projectId, spec, receipt: recorded.data, allowedCheckIds }, tx)
}
