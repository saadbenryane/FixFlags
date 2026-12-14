import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { providerId, repoName, revision } from './release-app'

export function signedRelease(body: Buffer, signature: string | null, secret: string) {
  if (!signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false
  return timingSafeEqual(Buffer.from(signature.slice(7), 'hex'), createHmac('sha256', secret).update(body).digest())
}

const installed = z.object({ installation: z.object({ id: providerId }) })
const repository = installed.extend({ repository: z.object({ id: providerId, full_name: repoName }) })
const deployment = repository.extend({
  deployment: z.object({ id: providerId, sha: revision, environment: z.string(), transient_environment: z.boolean().optional() }),
  deployment_status: z.object({ environment_url: z.string().url(), state: z.literal('success'),
    environment: z.string().optional(), created_at: z.string().datetime() }),
})
const push = repository.extend({ ref: z.string().startsWith('refs/heads/'), after: revision,
  deleted: z.literal(false), repository: repository.shape.repository.extend({ pushed_at: z.number().int().positive() }) })

// Never persist the webhook payload, author, branch name or commit messages.
export function parseReleaseEvent(event: string, raw: unknown) {
  if (event === 'installation' || event === 'installation_repositories') {
    const removal = installed.extend({ action: z.enum(['deleted', 'suspend', 'removed']),
      repositories_removed: z.array(z.object({ id: providerId })).optional() }).safeParse(raw)
    if (!removal.success || (event === 'installation_repositories') !== (removal.data.action === 'removed')) return null
    const repositoryIds = event === 'installation_repositories'
      ? (removal.data.repositories_removed ?? []).map(repo => String(repo.id)) : undefined
    return { kind: 'remove', installationId: String(removal.data.installation.id), repositoryIds } as const
  }
  const repo = repository.safeParse(raw)
  if (!repo.success) return null
  const scope = { installationId: String(repo.data.installation.id), repositoryId: String(repo.data.repository.id),
    repository: repo.data.repository.full_name }
  if (event === 'push') {
    const parsed = push.safeParse(raw)
    if (!parsed.success) return null
    const at = new Date(parsed.data.repository.pushed_at * 1000)
    return Number.isFinite(at.getTime()) ? { kind: 'push', scope, at, sha: parsed.data.after } as const : null
  }
  if (event !== 'deployment_status') return null
  const parsed = deployment.safeParse(raw)
  if (!parsed.success) return null
  const { deployment: release, deployment_status: status } = parsed.data
  const url = new URL(status.environment_url)
  if (url.protocol !== 'https:' || url.username || url.password || release.transient_environment ||
      release.environment.toLowerCase() !== 'production' || (status.environment ?? 'production').toLowerCase() !== 'production') return null
  return { kind: 'release', scope, origin: url.origin, at: new Date(status.created_at),
    sha: release.sha, deploymentId: String(release.id) } as const
}
