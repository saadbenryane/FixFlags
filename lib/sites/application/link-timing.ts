import { missingDestination } from '@/lib/audit/checks/missing-destination'
import { prisma } from '@/lib/db'
import { originalDestinationContexts, PUBLIC_LINK_VERIFICATION_RULE } from '@/lib/audit/checks/destination-evidence'
import { checkReceiptSchema, recordedCheckVersion } from '@/lib/audit/checks/receipt'
import { analysisEnvironmentWhere } from './analysis-scope'

type Source = { auditId: string; pageUrl: string | null; verificationRule: string | null; evidenceTargets: unknown }
export type MissingPageEvidence = { path: string; status: number; detectedAt?: Date; lastPassedAt?: Date }
type Receipt = { detail: unknown; auditId: string; taskId: string | null }

// A missing or contradictory observation cannot become the previous pass.
// Match the detector, source page and opaque destination identity, including query.
export function linkTiming(rows: Receipt[], source: Source, parentId: string | null): { detectedAt: Date; lastPassedAt?: Date } | undefined {
  if (!source.pageUrl || source.auditId === parentId || source.verificationRule !== PUBLIC_LINK_VERIFICATION_RULE) return
  const contexts = originalDestinationContexts([source], source.pageUrl, PUBLIC_LINK_VERIFICATION_RULE)
  if (contexts.length !== 1) return
  const samples = rows.flatMap(row => {
    const receipt = checkReceiptSchema.safeParse(row.detail)
    if (!receipt.success || receipt.data.module !== 'seo' || receipt.data.pageUrl !== source.pageUrl) return []
    const execution = receipt.data.execution
    if (!execution || execution.auditId !== row.auditId || execution.taskId !== row.taskId || execution.source !== 'http' ||
        recordedCheckVersion(receipt.data, 'broken-internal-links') !== 1) return []
    return receipt.data.assertions.filter(a => a.key === 'public-destination' && a.context === contexts[0])
      .map(a => ({ auditId: row.auditId, at: Date.parse(a.destinationCollectedAt ?? execution.collectedAt), passed: a.passed,
        complete: receipt.data.applicable && !receipt.data.failed && a.complete === true && !a.disposition }))
  })
  const prior = samples.filter(row => row.auditId === parentId)
  const current = samples.filter(row => row.auditId === source.auditId)
  if (!current.length || current.some(row => !row.complete || row.passed || !Number.isFinite(row.at))) return
  const detectedAt = new Date(Math.min(...current.map(row => row.at)))
  // An observation stands on its own. Only an earlier unambiguous pass bounds onset.
  if (prior.length && prior.every(row => row.complete && row.passed && row.at < detectedAt.getTime())) {
    return { detectedAt, lastPassedAt: new Date(Math.max(...prior.map(row => row.at))) }
  }
  return { detectedAt }
}

export async function comparableLinkTiming(projectId: string, userId: string, source: Source) {
  if (!source.pageUrl || source.verificationRule !== PUBLIC_LINK_VERIFICATION_RULE) return
  const scope = { projectId, userId, status: 'COMPLETED' as const, ...analysisEnvironmentWhere('production'),
    project: { userId, deletedAt: null, user: { lifecycleStatus: 'ACTIVE' as const } } }
  const audit = await prisma.audit.findFirst({ where: { ...scope, id: source.auditId }, select: { parentId: true } })
  if (!audit) return
  const audits = audit.parentId ? [source.auditId, audit.parentId] : [source.auditId]
  const rows = await prisma.auditVerificationReceipt.findMany({
    where: { audit: scope, auditId: { in: audits }, pageUrl: source.pageUrl,
      targetKey: 'module:seo', status: 'COMPLETED', source: 'DETERMINISTIC',
      scopeKey: { startsWith: 'page:' + source.pageUrl + ':public-links:' } },
    select: { detail: true, auditId: true, taskId: true }, take: 65,
  })
  if (rows.length > 64) return
  return linkTiming(rows, source, audit.parentId)
}

export async function missingPageObservation(projectId: string, userId: string, row: Source & {
  source: string; checkId: string | null; evidence: string
}, includeTiming = true): Promise<MissingPageEvidence | undefined> {
  if (row.source !== 'DETERMINISTIC' || row.checkId !== 'broken-internal-links' || !row.pageUrl || !URL.canParse(row.pageUrl)) return
  const destination = missingDestination(row.evidence, new URL(row.pageUrl).origin)
  if (!destination || destination.path.length > 180) return
  const timing = includeTiming ? await comparableLinkTiming(projectId, userId, row) : undefined
  return { path: destination.path, status: destination.status, ...timing }
}
