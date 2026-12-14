import { Prisma, type ReleaseBinding, type ReleaseCheck } from '@prisma/client'
import { uptimeProjectWhere } from '@/lib/uptime/eligibility'
import { prisma } from '@/lib/db'

type Sample = { id: string; revision: string; marker: string | null; finalUrl: string | null; origin: string }
export function servingEvidence(rows: Sample[]) {
  const results = new Map<string, 'matched' | 'different'>()
  for (const { id, marker, revision, finalUrl, origin } of rows) {
    if (!marker || !/^[a-f0-9]{40}$/i.test(marker) || !finalUrl || !URL.canParse(finalUrl) ||
        new URL(finalUrl).origin !== origin) continue
    if (marker.toLowerCase() !== revision) results.set(id, 'different')
    else if (!results.has(id)) results.set(id, 'matched')
  }
  return results
}

// Project only a revision marker from HTTP observations already paid for.
// A conflicting marker from another page overrides a match on the homepage.
export async function observedReleases(bindingId: string, userId: string, ids: string[]) {
  if (!ids.length) return servingEvidence([])
  const rows = await prisma.$queryRaw<Sample[]>`
    SELECT c.id, c.revision, b.origin,
      t."workResult"#>>'{data,document,headers,x-fixflags-revision}' AS marker,
      t."workResult"#>>'{data,document,finalUrl}' AS "finalUrl"
    FROM release_checks c
    JOIN release_bindings b ON b.id = c."bindingId"
    JOIN projects p ON p.id = b."projectId" AND p."userId" = b."userId" AND p."deletedAt" IS NULL
    JOIN run_requests r ON r.id = c."runId" AND r."projectId" = p.id AND r."requestedByUserId" = b."userId"
      AND r.source = 'DEPLOYMENT' AND r.environment = 'production' AND r.context->>'releaseBinding' = b.id
      AND r.context->>'deployment' = 'github:' || c."deploymentId"
    JOIN audits a ON a.id = r."auditId" AND a."userId" = b."userId" AND a."projectId" = p.id AND a.status = 'COMPLETED'
    JOIN audit_execution_tasks t ON t."auditId" = a.id AND t."workKind" = 'http' AND t."workState" = 'COMPLETED'
    WHERE b.id = ${bindingId} AND b."userId" = ${userId} AND c.id IN (${Prisma.join(ids)})
      AND t."workResult"->>'kind' = 'http' AND t."workResult"->>'version' = '1'
      AND t."workResult"#>>'{data,document,complete}' = 'true'
      AND t."workResult"#>>'{data,document,status}' ~ '^2[0-9]{2}$'
  `
  return servingEvidence(rows)
}

// Revisions can repeat. The run must belong to this owner, binding and deployment.
export function checkedRelease(binding: Pick<ReleaseBinding, 'id' | 'userId' | 'projectId'>,
  release: Pick<ReleaseCheck, 'deploymentId' | 'reportedAt' | 'runId'>): Prisma.RunRequestWhereInput {
  const { projectId, userId } = binding
  if (!release.runId) throw new Error('A deployment check requires a recorded run')
  return {
    id: release.runId, projectId, requestedByUserId: userId, source: 'DEPLOYMENT', environment: 'production',
    status: 'COMPLETED', completedAt: { gte: release.reportedAt },
    AND: [{ context: { path: ['releaseBinding'], equals: binding.id } },
      { context: { path: ['deployment'], equals: 'github:' + release.deploymentId } }],
    audit: { projectId, userId, status: 'COMPLETED' },
  }
}

export async function checkedDeploymentReportedAt(projectId: string, userId: string, auditId: string) {
  const binding = await prisma.releaseBinding.findFirst({
    where: { projectId, userId, project: { ...uptimeProjectWhere(new Date()), userId } },
    select: { id: true, userId: true, projectId: true, origin: true, project: { select: { url: true } },
      releases: { orderBy: { reportedAt: 'desc' }, take: 2, select: { deploymentId: true, reportedAt: true, runId: true } } },
  })
  if (!binding || new URL(binding.project.url).origin !== binding.origin) return null
  const [latest, previous] = binding.releases
  if (!latest?.runId || previous && previous.reportedAt >= latest.reportedAt) return null
  const checked = await prisma.runRequest.findFirst({ where: { ...checkedRelease(binding, latest), auditId }, select: { id: true } })
  return checked ? latest.reportedAt : null
}
