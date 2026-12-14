import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { attemptHasActiveVerification } from '@/lib/improvements/attempt-state'
import { flagVerificationFeedback, type FlagVerificationFeedback } from '../flag-resolution'
import type { SiteRecord } from '../types'
import { readSiteEvidence } from './site-evidence-read'

type Target = { id: string; auditId: string; improvementId?: string | null; createdAt?: Date }
type CurrentVerification = { auditId: string; verifying: boolean; feedback: FlagVerificationFeedback | null }
type Row = { flagId: string; repeated: boolean; outcome: string | null; comparable: boolean | null; verificationReason: string | null;
  sourceAuditId: string; sourceFlagIds: string[]; handoffReference: string | null; verificationAuditId: string;
  projectId: string; parentId: string; status: string; createdAt: Date; completedAt: Date | null; finalizeState: string | null }

/** Current check state belongs to actual admission, independently of how many
 * repair drafts precede it in the bounded display history. Reads remain scalar
 * and select at most one matching check per original Flag. */
export async function loadCurrentFlagVerifications(projectId: string, targets: readonly Target[],
  db: Pick<Prisma.TransactionClient, '$queryRaw'> = prisma, verificationAuditId: string | null = null) {
  const selected = targets.filter((target): target is Target & { improvementId: string } => Boolean(target.improvementId))
  const states = new Map<string, CurrentVerification>()
  for (let offset = 0; offset < selected.length; offset += 200) {
    const batch = selected.slice(offset, offset + 200)
    const rows = await db.$queryRaw<Row[]>`
      SELECT requested."flagId", current.* FROM unnest(${batch.map(item => item.id)}::text[],
        ${batch.map(item => item.auditId)}::text[], ${batch.map(item => item.improvementId)}::text[])
        requested("flagId", "sourceAuditId", "improvementId")
      JOIN flags captured ON captured.id = requested."flagId" AND captured."auditId" = requested."sourceAuditId"
      JOIN audits original ON original.id = captured."auditId" AND original."projectId" = ${projectId}
      JOIN LATERAL (
        SELECT proof.id = requested."sourceAuditId" AS repeated, attempt.outcome, attempt.comparable, attempt."verificationReason", attempt."sourceAuditId",
          CASE WHEN cardinality(attempt."sourceFlagIds") > 0 THEN ARRAY[requested."flagId"] ELSE '{}'::text[] END AS "sourceFlagIds",
          attempt."handoffReference", proof.id AS "verificationAuditId",
          proof."projectId", proof."parentId", proof.status, proof."createdAt", proof."completedAt",
          finalizer."workState" AS "finalizeState"
        FROM improvement_attempts attempt JOIN improvements incident ON incident.id = attempt."improvementId"
        JOIN audits proof ON proof.id = attempt."verificationAuditId" AND proof."projectId" = ${projectId}
          AND proof."parentId" = attempt."sourceAuditId"
        LEFT JOIN LATERAL (SELECT "workState" FROM audit_execution_tasks
          WHERE "auditId" = proof.id AND "workKind" = 'finalize' AND "workState" IN ('READY', 'RUNNING', 'RETRY_WAIT')
          ORDER BY "createdAt" DESC, id DESC LIMIT 1) finalizer ON true
        WHERE incident.id = requested."improvementId" AND incident."projectId" = ${projectId}
          AND (${verificationAuditId}::text IS NULL OR proof.id = ${verificationAuditId})
          AND (cardinality(attempt."sourceFlagIds") > 0 AND requested."flagId" = ANY(attempt."sourceFlagIds")
            OR cardinality(attempt."sourceFlagIds") = 0 AND attempt."sourceAuditId" = requested."sourceAuditId"
              AND (attempt."handoffReference" IS NULL OR attempt."handoffReference" NOT LIKE 'flag:%'
                OR attempt."handoffReference" = 'flag:' || requested."flagId")
            OR (proof.id = requested."sourceAuditId" AND proof.status = 'COMPLETED' AND proof."completedAt" IS NOT NULL
              AND attempt.comparable AND attempt.outcome IN ('UNCHANGED', 'REGRESSED')
              AND attempt."evidenceReference"->>'beforeAuditId' = proof."parentId"
              AND attempt."evidenceReference"->>'afterAuditId' = proof.id
              AND attempt."evidenceReference"->>'afterFlagId' = captured.id
              AND EXISTS (SELECT 1 FROM improvement_occurrences occurrence
                WHERE occurrence."improvementId" = incident.id AND occurrence."flagId" = captured.id
                  AND occurrence."auditId" = proof.id AND occurrence.kind IN ('CONFIRMED', 'REGRESSED'))
              AND EXISTS (SELECT 1 FROM audits parent WHERE parent.id = proof."parentId" AND parent."projectId" = incident."projectId")))
        ORDER BY proof."createdAt" DESC, proof.id DESC, attempt."createdAt" DESC, attempt.id DESC LIMIT 1
      ) current ON true`
    const byId = new Map(batch.map(target => [target.id, target]))
    for (const row of rows) {
      const target = byId.get(row.flagId)
      if (!target) continue
      // The worker records a fresh occurrence after collection finishes. Its
      // own timestamp can be later than the result that created it. Only the
      // exact afterFlagId in the receipt can carry that result forward.
      if (row.repeated) {
        if (row.completedAt && (row.outcome === 'UNCHANGED' || row.outcome === 'REGRESSED')) {
          states.set(row.flagId, { auditId: row.verificationAuditId, verifying: false,
            feedback: { result: row.outcome === 'UNCHANGED' ? 'still_open' : 'regressed', checkedAt: row.completedAt.toISOString() } })
        }
        continue
      }
      const attempt = { ...row, verificationAudit: { id: row.verificationAuditId, projectId: row.projectId,
        parentId: row.parentId, status: row.status, createdAt: row.createdAt, completedAt: row.completedAt,
        verifierExecutions: row.finalizeState ? [{ workKind: 'finalize', workState: row.finalizeState }] : [] } }
      states.set(row.flagId, { auditId: row.verificationAuditId, verifying: attemptHasActiveVerification(attempt, projectId, target.auditId, target.id),
        feedback: flagVerificationFeedback({ projectId, sourceAuditId: target.auditId, sourceFlagId: target.id,
          observedAt: target.createdAt, attempts: [attempt] }) })
    }
  }
  return states
}

export async function loadSiteFlagVerification(site: SiteRecord, flagId: string, verificationAuditId: string) {
  const projectId = site.projectId
  if (!projectId) return null
  return readSiteEvidence(site, async () => {
    let source = await prisma.flag.findFirst({ where: { id: flagId, audit: { projectId } },
      select: { id: true, auditId: true, improvementOccurrence: { select: { improvementId: true } } } })
    if (!source) {
      // The visible Flag ID names its incident. Resolve it through this exact
      // admitted check, so a newer occurrence cannot replace the original proof.
      const attempt = await prisma.improvementAttempt.findFirst({ where: { improvementId: flagId, verificationAuditId,
        improvement: { projectId }, sourceAudit: { projectId }, verificationAudit: { projectId } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { sourceAuditId: true, sourceFlagIds: true, handoffReference: true, verificationAudit: { select: { parentId: true } } } })
      if (!attempt || attempt.verificationAudit?.parentId !== attempt.sourceAuditId) return null
      const legacyFlag = attempt.handoffReference?.startsWith('flag:') ? attempt.handoffReference.slice(5) : null
      source = await prisma.flag.findFirst({ where: { auditId: attempt.sourceAuditId, audit: { projectId },
        improvementOccurrence: { improvementId: flagId },
        ...(attempt.sourceFlagIds.length ? { id: { in: attempt.sourceFlagIds } } : legacyFlag !== null ? { id: legacyFlag } : {}) },
        select: { id: true, auditId: true, improvementOccurrence: { select: { improvementId: true } } } })
    }
    if (!source?.improvementOccurrence) return null
    return (await loadCurrentFlagVerifications(projectId, [{ id: source.id, auditId: source.auditId,
      improvementId: source.improvementOccurrence.improvementId }], prisma, verificationAuditId)).get(source.id) ?? null
  })
}
