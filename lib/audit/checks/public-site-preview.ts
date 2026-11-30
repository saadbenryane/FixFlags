import type { Prisma } from '@prisma/client'
import { checkReceiptSchema } from './receipt'
import { currentPageResponseObservation } from './assertion'
import { publicPreviewChecks as checks, type SitePreviewObservation } from '@/lib/sites/results-gate-contract'
import { privatePublicPreview, publicPreviewRetrySpecWhere } from '../public-preview-scope'

type PreviewModule = keyof typeof checks
const modules = Object.keys(checks) as PreviewModule[]

export function isPublicPreviewTask(module: string | undefined, targetKey: string) {
  return modules.some(name => name === module && targetKey === `task:p0:${name}`)
}

/** Only committed, complete primary-page assertions are eligible for the public preview. */
export async function readPublicPreviewObservations(db: Pick<Prisma.TransactionClient, 'auditVerificationReceipt'>,
  { auditId, pageUrl, taskId }: { auditId: string; pageUrl: string; taskId?: string }): Promise<SitePreviewObservation[]> {
  const receipts = await db.auditVerificationReceipt.findMany({
    where: {
      auditId,
      pageUrl,
      ...(taskId ? { taskId } : {}),
      audit: { ...privatePublicPreview, OR: [{ parentId: null }, { parentId: { not: null }, executionSpec: publicPreviewRetrySpecWhere }] },
      targetKey: { in: modules.map(module => `module:${module}`) },
      task: { is: { targetKey: { in: modules.map(module => `task:p0:${module}`) }, pageUrl, workKind: 'check', workState: 'COMPLETED', status: 'COMPLETED' } },
      source: 'DETERMINISTIC',
      status: 'COMPLETED',
    },
    take: modules.length,
    orderBy: { targetKey: 'asc' },
    select: { detail: true, taskId: true, targetKey: true, task: { select: { targetKey: true } } },
  })

  return modules.flatMap(module => {
    const matching = receipts.filter(row => row.targetKey === `module:${module}` && row.task?.targetKey === `task:p0:${module}`)
    if (matching.length !== 1) return []
    const [row] = matching
    const { success, data } = checkReceiptSchema.safeParse(row.detail)
    if (!success || data.module !== module || data.pageUrl !== pageUrl || !data.applicable || data.failed) return []
    const execution = data.execution
    if (execution?.auditId !== auditId || execution.taskId !== row.taskId) return []

    return checks[module].flatMap<SitePreviewObservation>(check => {
      const assertions = data.assertions.filter(assertion => assertion.key === check)
      if (assertions.length !== 1) return []
      const [assertion] = assertions
      if (assertion.complete !== true || assertion.disposition === 'observed' || !currentPageResponseObservation(assertion)) return []
      const result = assertion.passed ? 'passed' as const : 'attention' as const
      if (check !== 'page-response') return [{ check, result }]
      const fact = assertion.pageResponse
      const pageResponse = execution.source === 'http' && fact && (fact.kind === 'success') === assertion.passed ? fact : undefined
      return [{ check, result, ...(pageResponse ? { pageResponse } : {}) }]
    })
  })
}
