import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'
import { validateRecordedConclusion } from '@/lib/sites/application/recorded-assessment'
import { executionTransaction, lockExecutionScope } from './execution-ownership'
import { FLAG_COMPARISON_TARGET, flagComparisonAuditScopeSelect, readFlagComparisonFacts } from './flag-comparison'
import { recoveryReceiptTargets } from './recovery-executions'

const DETAIL_DAYS = 30
const PAGE_SIZE = 8

// Only positively identified free full-site runs can become summaries. An
// expired subscription, a claimed preview or an unknown legacy plan is not
// sufficient evidence of a free admission.
function eligible(now: Date) {
  const cutoff = new Date(+now - DETAIL_DAYS * 86_400_000)
  return Prisma.sql`a."planAtAdmission" = 'FREE' AND NOT a."isPublic" AND NOT a."includeAi"
    AND a.status = 'COMPLETED' AND a."executionHistoryPrunedAt" IS NULL
    AND a."createdAt" < ${cutoff} AND a."completedAt" < ${cutoff}
    AND a."anonymousClaimExpiresAt" IS NULL AND a."previewArchiveAfter" IS NULL
    AND a."scanAccessEncrypted" IS NULL AND a."executionSpec"->>'scope' = 'SITE'
    AND a."watchNotificationStatus" = 'NOT_APPLICABLE'
    AND a."executionSpec"->>'version' = '1' AND a."executionSpec"->>'environment' = 'production'
    AND a."executionSpec"->>'verificationTarget' IS NULL
    AND COALESCE(a."executionSpec"#>>'{scanAccess,kind}', 'public') = 'public'
    AND a."executionSpec"->>'accountChecks' IS NULL AND a."executionSpec"->>'fixtureSetup' IS NULL
    AND a."executionSpec"->>'publicPreviewRetry' IS NULL
    AND (a."executionLeaseUntil" IS NULL OR a."executionLeaseUntil" <= ${now})
    AND EXISTS (SELECT FROM projects p JOIN users u ON u.id = p."userId"
      WHERE p.id = a."projectId" AND p."deletedAt" IS NULL AND u.id = a."userId"
        AND u."lifecycleStatus" = 'ACTIVE' AND u.plan = 'FREE' AND u."subscriptionStatus" = 'NONE'
        AND NOT EXISTS (SELECT FROM credit_purchases c WHERE c."userId" = u.id AND c."paidAt" IS NOT NULL))
    AND EXISTS (SELECT FROM audits newer WHERE newer."projectId" = a."projectId" AND newer."userId" = a."userId"
      AND newer."createdAt" > a."createdAt" AND newer.status = 'COMPLETED'
      AND newer."executionSpec"->>'scope' = 'SITE' AND newer."executionHistoryPrunedAt" IS NULL OFFSET 1)
    AND EXISTS (SELECT FROM audit_verifier_executions v WHERE v."auditId" = a.id
      AND v."targetKey" = ${FLAG_COMPARISON_TARGET} AND v.status = 'COMPLETED' AND v.detail ? 'siteAssessment')
    AND NOT EXISTS (SELECT FROM share_links s WHERE s."auditId" = a.id)
    AND NOT EXISTS (SELECT FROM report_canvases c WHERE c."sourceAuditId" = a.id)
    AND NOT EXISTS (SELECT FROM provisional_sites s WHERE s."primaryAuditId" = a.id)
    AND NOT EXISTS (SELECT FROM improvement_attempts i WHERE i."sourceAuditId" = a.id OR i."verificationAuditId" = a.id)
    AND NOT EXISTS (SELECT FROM improvement_cycle_events e WHERE e."verificationAuditId" = a.id)
    AND NOT EXISTS (SELECT FROM flags f WHERE f."resolvedInId" = a.id)
    AND NOT EXISTS (SELECT FROM run_requests r WHERE r."projectId" = a."projectId" AND r.status IN ('QUEUED','RUNNING'))
    AND NOT EXISTS (SELECT FROM audits live WHERE live."projectId" = a."projectId" AND live.status NOT IN ('COMPLETED','FAILED'))
    AND NOT EXISTS (SELECT FROM audit_pipeline_events e WHERE e."auditId" = a.id AND starts_with(e.event,'protected_'))
    AND NOT EXISTS (SELECT FROM audit_execution_tasks t WHERE t."auditId" = a.id AND
      (t."workState" IS NULL OR t."workState" NOT IN ('COMPLETED','EXHAUSTED','BLOCKED')
        OR t."workLeaseUntil" > ${now} OR t."workKind" IN ('automatic-accounts','fixture-setup')))`
}

async function compact(id: string, userId: string, now: Date, signal?: AbortSignal) {
  return executionTransaction(async tx => {
    await tx.$executeRaw`SET LOCAL jit = off`
    const [owner] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${userId} FOR SHARE SKIP LOCKED`
    if (!owner || !await lockExecutionScope(tx, id, { skipLocked: true })) return
    const [current] = await tx.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM audits a WHERE a.id = ${id} AND a."userId" = ${userId} AND ${eligible(now)}`
    if (!current || signal?.aborted) return
    const audit = await tx.audit.findUniqueOrThrow({ where: { id }, select: {
      id: true, ...flagComparisonAuditScopeSelect, executionSpec: true, completedAt: true,
      flags: { select: { checkId: true, supportingObservations: true } },
      verificationReceipts: { where: { targetKey: FLAG_COMPARISON_TARGET, status: 'COMPLETED' }, select: { detail: true } },
    } })
    if (audit.verificationReceipts.length !== 1) return
    const facts = readFlagComparisonFacts(audit.verificationReceipts[0].detail, audit)
    validateRecordedConclusion(facts, audit.executionSpec, audit.completedAt)

    // Keep the published assessment, Flag sources, intent, observations,
    // link evidence, screenshots and every task behind a surviving receipt.
    const protectedTargets = recoveryReceiptTargets(audit.flags)
    const receipts = await tx.$executeRaw`
      DELETE FROM audit_verifier_executions v WHERE v."auditId" = ${id}
        AND (starts_with(v."targetKey",'module:') OR starts_with(v."targetKey",'check:'))
        AND v."targetKey" NOT IN (${Prisma.join([FLAG_COMPARISON_TARGET, ...protectedTargets])})
        AND strpos(v."scopeKey", ':public-links:') = 0`
    const tasks = await tx.$executeRaw`
      DELETE FROM audit_execution_tasks t WHERE t."auditId" = ${id}
        AND t."workKind" IN ('browser','http','discovery','search-resources','check','search','cross-page',
          'flow','keyboard','crux','motion','slow-replay')
        AND NOT EXISTS (SELECT FROM audit_verifier_executions v WHERE v."auditId" = t."auditId" AND v."taskId" = t.id)`
    signal?.throwIfAborted()
    if (tasks + receipts === 0) return
    await tx.$executeRaw`UPDATE audits SET "executionHistoryPrunedAt" = ${now} WHERE id = ${id}`
    return { tasks, receipts }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

// A rotating cursor lets an unreadable or locked report defer independently.
// Every new process can safely restart at the beginning.
let cursor = ''
export async function runFreeHistoryRetention({ now = new Date(), signal }: { now?: Date; signal?: AbortSignal } = {}) {
  const result = { summaries: 0, tasks: 0, receipts: 0, failed: 0 }
  if (signal?.aborted) return result
  const [, rows] = await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL jit = off`,
    prisma.$queryRaw<{ id: string; userId: string }[]>`
      SELECT a.id, a."userId" FROM audits a WHERE a.id > ${cursor} AND ${eligible(now)}
      ORDER BY a.id LIMIT ${PAGE_SIZE}`,
  ])
  for (const { id, userId } of rows) {
    if (signal?.aborted) break
    cursor = id
    try {
      const removed = await compact(id, userId, now, signal)
      if (removed) {
        result.summaries++
        result.tasks += removed.tasks
        result.receipts += removed.receipts
      }
    } catch {
      if (!signal?.aborted) result.failed++
    }
  }
  if (rows.length < PAGE_SIZE) cursor = ''
  if (result.failed) logger.warn('Free check history deferred', result)
  else if (result.summaries) logger.info('Free check summaries retained', result)
  return result
}
