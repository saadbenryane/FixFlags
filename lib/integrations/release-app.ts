import { revision } from './release-contract'
import { createHash, randomBytes, sign } from 'node:crypto'
import { z } from 'zod'
import { getAppUrl } from '@/lib/get-app-url'

export const repoName = z.string().max(160).regex(/^[a-z\d][a-z\d-]{0,38}\/[\w.-]+$/i)
  .refine(name => !['.', '..'].includes(name.split('/')[1]))
export { revision }
export const providerId = z.number().int().positive().safe()
export function releaseConfig() {
  const { RELEASE_APP_ID: id, RELEASE_APP_CLIENT_ID: clientId, RELEASE_APP_CLIENT_SECRET: secret,
    RELEASE_APP_PRIVATE_KEY: key, RELEASE_APP_SLUG: slug, RELEASE_APP_WEBHOOK_SECRET: webhook } = process.env
  if (process.env.RELEASE_APP_ENABLED !== 'true' || !id || !clientId || !secret || !key || !slug ||
      !/^[a-z0-9-]+$/.test(slug) || !webhook) return null
  return { id, clientId, secret, key: key.replace(/\\n/g, '\n'), slug, webhook,
    callback: new URL('/api/integrations/release/callback', getAppUrl()).href }
}
type Config = NonNullable<ReturnType<typeof releaseConfig>>
export const pendingSchema = z.object({ site: z.string().min(1).max(100), repository: repoName,
  user: z.string(), state: z.string(), verifier: z.string(), until: z.number() }).strict()
export function startAuthorization(config: Config, site: string, repository: string, user: string) {
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  const params = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.callback, state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })
  return { href: 'https://github.com/login/oauth/authorize?' + params,
    pending: { site, repository, user, state, verifier, until: Date.now() + 600000 } }
}

function appToken(config: Config) {
  const now = Math.floor(Date.now() / 1000)
  const unsigned = [{ alg: 'RS256', typ: 'JWT' }, { iat: now - 60, exp: now + 480, iss: config.id }]
    .map(data => Buffer.from(JSON.stringify(data)).toString('base64url')).join('.')
  return unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), config.key).toString('base64url')
}

async function github(path: string, token: string, body?: object) {
  const res = await fetch('https://api.github.com' + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error('Repository access unavailable')
  // Bound decompressed bytes before parsing provider data, including private patches.
  if (!res.body) throw new Error('Missing repository response')
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 4_000_000) {
      await reader.cancel()
      throw new Error('Repository comparison too large')
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

export async function verifyInstallation(config: Config, pending: z.infer<typeof pendingSchema>, code: string) {
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: config.clientId, client_secret: config.secret, code,
      code_verifier: pending.verifier, redirect_uri: config.callback }),
  })
  if (!response.ok) throw new Error('Authorization failed')
  const { access_token } = z.object({ access_token: z.string().min(1) }).parse(await response.json())
  const path = '/repos/' + repoName.parse(pending.repository)
  // The app JWT can see other installations. Verify the human's admin authority separately.
  const repo = z.object({ id: providerId, full_name: repoName, permissions: z.object({ admin: z.literal(true) }) })
    .parse(await github(path, access_token))
  const installation = z.object({ id: providerId, repository_selection: z.literal('selected'), suspended_at: z.null() })
    .parse(await github(path + '/installation', appToken(config)))
  return { repositoryId: String(repo.id), installationId: String(installation.id), repository: repo.full_name }
}

type RepositoryBinding = { repository: string; repositoryId: string; installationId: string }
async function scopedToken(config: Config, binding: RepositoryBinding, scope: 'contents' | 'deployments') {
  const id = providerId.parse(Number(binding.installationId))
  const token = z.object({ token: z.string().min(1) }).parse(await github(`/app/installations/${id}/access_tokens`, appToken(config),
    { repository_ids: [providerId.parse(Number(binding.repositoryId))], permissions: { [scope]: 'read' } }))
  return token.token
}

// A missed event can only trigger work for a recent production release.
// The polling token has no source access. Only the newest status can qualify.
export async function recentDeployments(config: Config, binding: RepositoryBinding, now: Date) {
  const token = await scopedToken(config, binding, 'deployments')
  const path = '/repos/' + repoName.parse(binding.repository) + '/deployments'
  const releases = z.array(z.object({ id: providerId, environment: z.string(), sha: revision,
    transient_environment: z.boolean().optional(), updated_at: z.string().datetime() })).max(20)
    .parse(await github(path + '?per_page=20', token))
  const candidates = releases.filter(row => row.environment.toLowerCase() === 'production' && !row.transient_environment &&
    Date.parse(row.updated_at) >= now.getTime() - 3600_000).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
  const events = []
  for (const deployment of candidates.slice(0, 3)) {
    const [status] = z.array(z.unknown()).max(1).parse(await github(path + '/' + deployment.id + '/statuses?per_page=1', token))
    if (status) events.push({ installation: { id: Number(binding.installationId) },
      repository: { id: Number(binding.repositoryId), full_name: binding.repository }, deployment, deployment_status: status })
  }
  return events
}

export async function compareRelease(config: Config, binding: RepositoryBinding, base: string, head: string) {
  const token = await scopedToken(config, binding, 'contents')
  const url = '/repos/' + repoName.parse(binding.repository) + '/compare/' + revision.parse(base) + '...' + revision.parse(head)
  return github(url, token)
}
