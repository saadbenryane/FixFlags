import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { describe, it, expect, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { expireReleaseHistory, reconcileReleases } from '@/lib/integrations/release-worker'
import { POST, GET, DELETE } from '../route'
import { GET as callback } from '../callback/route'

const session = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: session } } }))
vi.mock('@/lib/security/rate-limit', () => ({ enforceRateLimit: vi.fn() }))

describe.skipIf(process.env.DEFAULT_MONITORING_DB_REQUIRED !== 'true')('selected repository consent', () => {
  it('binds the owner and origin, expires evidence, and permits disconnect after a downgrade', async () => {
    const target = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(target.pathname))
      throw new Error('Use the disposable execution verifier')
    const id = randomUUID()
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const origin = 'https://fixflags.example'
    const provider = vi.fn()
    const owner = await prisma.user.create({ data: { id, email: id + '@example.test', plan: 'BUILDER', subscriptionStatus: 'ACTIVE' } })
    try {
      for (const key of ['ID', 'CLIENT_ID', 'CLIENT_SECRET', 'SLUG', 'WEBHOOK_SECRET']) vi.stubEnv('RELEASE_APP_' + key, 'fixture')
      vi.stubEnv('RELEASE_APP_ENABLED', 'true')
      vi.stubEnv('RELEASE_APP_PRIVATE_KEY', privateKey.export({ format: 'pem', type: 'pkcs8' }).toString())
      vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'ac'.repeat(32))
      vi.stubEnv('NEXT_PUBLIC_APP_URL', origin)
      vi.stubGlobal('fetch', provider)
      session.mockResolvedValue({ user: owner })
      const project = await prisma.project.create({ data: { userId: id, name: 'Consent', url: 'https://shop.example/',
        canonicalHost: 'shop.example', watchInterval: 'WEEKLY' } })
      const url = origin + '/api/integrations/release?site=' + project.id
      const start = () => POST(new NextRequest(url, { method: 'POST', headers: { origin }, body: JSON.stringify({ repository: 'example/web' }) }))
      const response = await start()
      const authUrl = new URL((await response.json()).href)
      expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')
      const cookie = response.headers.get('set-cookie')!.split(';')[0]
      const finish = (state: string) => callback(new NextRequest(origin + '/api/integrations/release/callback?code=fixture&state=' + state,
        { headers: { cookie } }))
      const state = authUrl.searchParams.get('state')!
      expect((await finish('wrong')).headers.get('location')).toContain('release=failed')
      session.mockResolvedValue({ user: { id: 'another' } })
      expect((await finish(state)).headers.get('location')).toContain('release=failed')
      expect(provider).not.toHaveBeenCalled()
      session.mockResolvedValue({ user: owner })
      provider.mockResolvedValueOnce(Response.json({ access_token: 'temporary' }))
        .mockResolvedValueOnce(Response.json({ id: 17, full_name: 'example/web', permissions: { admin: true } }))
        .mockResolvedValueOnce(Response.json({ id: 88, repository_selection: 'selected', suspended_at: null }))
      expect((await finish(state)).headers.get('location')).toContain('release=connected')
      const binding = await prisma.releaseBinding.findUniqueOrThrow({ where: { projectId: project.id } })
      expect(binding.origin).toBe('https://shop.example')
      const read = () => GET(new NextRequest(url))
      expect(await (await read()).json()).toMatchObject({ binding: { repository: 'example/web' } })
      const when = new Date(Date.now() + 100)
      provider.mockResolvedValueOnce(Response.json({ token: 'deployment-reader' }))
        .mockResolvedValueOnce(Response.json([{ id: 400, environment: 'production', sha: 'b'.repeat(40), updated_at: when.toISOString() }]))
        .mockResolvedValueOnce(Response.json([{ environment_url: project.url, state: 'success', created_at: when.toISOString() }]))
      await Promise.all([reconcileReleases(when), reconcileReleases(when)])
      expect(provider).toHaveBeenCalledTimes(6)
      expect(JSON.parse(provider.mock.calls[3][1].body)).toEqual({ repository_ids: [17], permissions: { deployments: 'read' } })
      expect(await prisma.releaseCheck.count({ where: { bindingId: binding.id } })).toBe(1)
      await prisma.releaseCheck.deleteMany({ where: { bindingId: binding.id } })
      session.mockResolvedValue({ user: { id: 'another' } })
      expect((await read()).status).toBe(404)
      const disconnect = (expected = binding.id) => DELETE(new NextRequest(url, { method: 'DELETE', headers: { origin },
        body: JSON.stringify({ binding: expected }) }))
      expect((await disconnect()).status).toBe(409)
      const old = new Date(Date.now() - 31 * 86400000)
      await prisma.releaseBinding.update({ where: { id: binding.id }, data: { lastPushAt: old, lastPushSha: 'a'.repeat(40),
        releases: { create: { reportedAt: old, receivedAt: old, deploymentId: '3', revision: 'a'.repeat(40) } } } })
      session.mockResolvedValue({ user: owner })
      await prisma.user.update({ where: { id }, data: { subscriptionStatus: 'CANCELED' } })
      vi.stubEnv('RELEASE_APP_ENABLED', 'false')
      await expireReleaseHistory()
      expect(await (await read()).json()).toMatchObject({ slug: null, binding: { lastPushSha: null, releases: [] } })
      expect((await disconnect('another-binding')).status).toBe(409)
      expect(await (await read()).json()).toMatchObject({ binding: { id: binding.id } })
      expect((await disconnect()).status).toBe(200)
      expect(await (await read()).json()).toMatchObject({ binding: null })
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      await prisma.user.delete({ where: { id } })
    }
  })
})
