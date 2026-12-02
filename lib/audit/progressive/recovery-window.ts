import { Prisma, type Audit, type AuditExecutionTask } from '@prisma/client'
import { ANALYSIS_RECOVERY_MS } from './contracts'

/** A stored admission deadline stays authoritative across queue delays and
 * restarts. Historical work without one retains the original bounded fallback. */
export function analysisRecoveryEndsAt(audit: Pick<Audit, 'createdAt' | 'recoveryUntil'>): number {
  return audit.recoveryUntil?.getTime() ?? audit.createdAt.getTime() + ANALYSIS_RECOVERY_MS
}

type RecoveryTask = Pick<AuditExecutionTask, 'workKind' | 'workRecoveryUntil' | 'createdAt'>
export const TASK_RECOVERY_EXPIRED_EVENT = 'task_recovery_expired'

/** Finalization can publish retained observations after the collection window.
 * Prescription owns a later admission window anchored to its own task. */
export function taskRecoveryEndsAt(audit: Pick<Audit, 'createdAt' | 'recoveryUntil'>, task: RecoveryTask): number {
  if (task.workKind === 'finalize') return Infinity
  const admittedUntil = task.workKind === 'prescription' ? task.createdAt.getTime() + ANALYSIS_RECOVERY_MS : analysisRecoveryEndsAt(audit)
  return Math.min(admittedUntil, task.workRecoveryUntil?.getTime() ?? Infinity)
}

/** SQL counterpart for delivery queries using the fixed delivery and a aliases. */
export function openDeliveryRecoverySql(now: Date) {
  const cutoff = new Date(now.getTime() - ANALYSIS_RECOVERY_MS)
  return Prisma.sql`(delivery."workKind" = 'finalize' OR (
    (delivery."workRecoveryUntil" IS NULL OR delivery."workRecoveryUntil" > ${now}) AND
    CASE WHEN delivery."workKind" = 'prescription' THEN delivery."createdAt" > ${cutoff}
         ELSE COALESCE(a."recoveryUntil" > ${now}, a."createdAt" > ${cutoff}) END
  ))`
}

export function expiredAnalysisRecoveryWhere(now: Date): Prisma.AuditWhereInput {
  return { OR: [
    { recoveryUntil: { lte: now } },
    { recoveryUntil: null, createdAt: { lte: new Date(now.getTime() - ANALYSIS_RECOVERY_MS) } },
  ] }
}
