import type { Prisma } from '@prisma/client'
import { RESOURCE_TRANSPORT_CONTEXT } from '../resource-transport'
import { checkReceiptSchema } from './receipt'
import { currentPageResponseObservation } from './assertion'
import { publicPreviewChecks as checks, type SitePreviewObservation } from '@/lib/sites/results-gate-contract'
import { privatePublicPreview, publicPreviewRetrySpecWhere } from '../public-preview-scope'

type PreviewModule = keyof typeof checks
const modules = Object.keys(checks) as PreviewModule[]

export function isPublicPreviewTask(module: string | undefined, targetKey: string) {
  return targetKey === 'task:discovery' || modules.some(name => name === module && targetKey === `task:p0:${name}`)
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
      OR: [
        { targetKey: { in: modules.map(module => `module:${module}`) },
          task: { is: { targetKey: { in: modules.map(module => `task:p0:${module}`) }, pageUrl,
            workKind: 'check', workState: 'COMPLETED', status: 'COMPLETED' } } },
        { targetKey: 'module:seo', scopeKey: { startsWith: `page:${pageUrl}:public-links:first` },
          detail: { path: ['assertions'], array_contains: [{ key: 'public-destination', linkFailure: {} }] },
          task: { is: { targetKey: 'task:discovery', pageUrl, workKind: 'discovery', workState: 'COMPLETED', status: 'COMPLETED' } } },
      ],
      source: 'DETERMINISTIC',
      status: 'COMPLETED',
    },
    // Discovery reserves at most one confirmation. Reject ambiguous duplicates.
    take: modules.length + 2,
    orderBy: { targetKey: 'asc' },
    select: { detail: true, scopeKey: true, taskId: true, targetKey: true, task: { select: { targetKey: true } } },
  })

  const basics = modules.flatMap(module => {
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
      if (module === 'security') {
        if (execution.source !== 'http') return []
        const versions = execution.checkVersions
        // A verified certificate already establishes HTTPS. Only surface HTTP separately on failure.
        if (check === 'https' && (assertion.passed || versions?.['no-https'] !== 1)) return []
        if (check === 'tls-certificate' && versions?.['security-certificate-invalid'] !== 1) return []
        if (check === 'resource-transport' && (versions?.['security-mixed-content'] !== 1 ||
          assertion.context !== RESOURCE_TRANSPORT_CONTEXT)) return []
      }
      const result = assertion.passed ? 'passed' as const : 'attention' as const
      if (check !== 'page-response') return [{ check, result }]
      const fact = assertion.pageResponse
      const pageResponse = execution.source === 'http' && fact && (fact.kind === 'success') === assertion.passed ? fact : undefined
      return [{ check, result, ...(pageResponse ? { pageResponse } : {}) }]
    })
  })

  const prefix = `page:${pageUrl}:public-links:first`
  const failures = receipts.filter(row => row.targetKey === 'module:seo')
  if (failures.length !== 1) return basics
  const [row] = failures
  if (row.task?.targetKey !== 'task:discovery' || !row.scopeKey.startsWith(prefix) ||
    !/^(?::batch:\d+)?$/.test(row.scopeKey.slice(prefix.length))) return basics
  const parsed = checkReceiptSchema.safeParse(row.detail)
  if (!parsed.success) return basics
  const { module, execution, assertions, applicable, failed, passed, pageUrl: source } = parsed.data
  if (module !== 'seo' || source !== pageUrl || !applicable || failed || passed || execution?.source !== 'http' ||
    execution.auditId !== auditId || execution.taskId !== row.taskId || execution.checkVersions?.['broken-internal-links'] !== 1) return basics
  const candidates = assertions.filter(item => item.linkFailure)
  const [item] = candidates
  if (candidates.length !== 1 || !item.linkFailure || item.key !== 'public-destination' || item.passed ||
    item.complete !== true || item.disposition || !item.context || !/^destination:[a-f0-9]{64}$/.test(item.context) ||
    assertions.filter(other => other.context === item.context).length !== 1) return basics
  return [...basics, { check: 'link-failure', result: 'attention', linkFailure: item.linkFailure }]
}
