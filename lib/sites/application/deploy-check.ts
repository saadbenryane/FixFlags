import { readExecutionSpec } from '../domain/execution-spec'
import { prisma } from '@/lib/db'
import { canonicalProductHost } from '@/lib/audit/product-intelligence'
import { requestSiteRun } from './run-requests'
import { loadOwnedRunRequestByKey } from './run-request-keys'

export function deploySiteKey(deployment: string) {
  return `deploy:${deployment}:site`
}

export class DeployCheckRefusal extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/**
 * Check a Site after a production deploy. Full Site scope includes eligible
 * Outcomes and open Flags. Older Outcome-only receipts remain replayable.
 */
export async function requestDeployCheck(input: { userId: string; url: string; deployment: string | null
  railway?: { outcomeIds: string[]; projectId: string }
  binding?: { projectId: string; id: string }
}) {
  const project = await prisma.project.findFirst({
    where: { userId: input.userId, canonicalHost: canonicalProductHost(input.url), deletedAt: null },
    select: { id: true },
  })
  if (!project) throw new DeployCheckRefusal('No owned Site matches this host.', 404)
  if ((input.railway && project.id !== input.railway.projectId) || (input.binding && project.id !== input.binding.projectId))
    throw new DeployCheckRefusal('Website connection changed.', 409)
  const identity = { projectId: project.id, userId: input.userId, source: 'DEPLOYMENT' as const }
  const idempotencyKey = input.deployment ? deploySiteKey(input.deployment) : undefined
  if (input.deployment && idempotencyKey) {
    const keys = [idempotencyKey, `deploy:${input.deployment}:outcomes`]
    if (input.railway) keys.push(`railway:${input.deployment}:${input.railway.outcomeIds.join(',')}`)
    for (const key of keys) {
      const recorded = await loadOwnedRunRequestByKey({ ...identity, cleanup: false, idempotencyKey: key })
      if (recorded) {
        const scope = readExecutionSpec(recorded.executionSpec)?.scope
        const mode = scope === 'OUTCOMES' || (!scope && key !== idempotencyKey) ? 'outcomes' : 'site'
        return { siteId: project.id, runId: recorded.id, auditId: recorded.auditId, reused: true, mode }
      }
    }
  }
  const started = await requestSiteRun({ ...identity, outcomeIds: input.railway?.outcomeIds ?? [],
    scope: input.railway ? 'OUTCOMES' : 'SITE', idempotencyKey,
    ...(input.railway ? { url: input.url } : {}),
    context: input.deployment ? { deployment: input.deployment,
      ...(input.binding ? { releaseBinding: input.binding.id } : {}) } : undefined })
  return { siteId: project.id, runId: started.runId, auditId: started.auditId, reused: started.reused,
    mode: input.railway ? 'outcomes' : 'site' }
}
