import { afterEach, describe, expect, it, vi } from 'vitest'
import { ensureWorkerAwake } from '../wake'
import { validWake } from '@/lib/runtime/worker-wake.mjs'
const key = 'x'.repeat(32)
function configure() {
  vi.stubEnv('WORKER_WAKE_SECRET', key)
  vi.stubEnv('WORKER_WAKE_ORIGIN', 'https://worker.example.com')
  vi.stubEnv('FIXFLAGS_PROCESS_ROLE', 'web')
}
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
describe('worker wake', () => {
  it('does not recurse inside a worker', async () => {
    configure()
    vi.stubEnv('FIXFLAGS_PROCESS_ROLE', 'worker')
    const post = vi.fn()
    vi.stubGlobal('fetch', post)
    await ensureWorkerAwake()
    expect(post).not.toHaveBeenCalled()
  })
  it('shares a bounded, signed start and waits for readiness', async () => {
    configure()
    const post = vi.fn().mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', post)
    await Promise.all([ensureWorkerAwake(), ensureWorkerAwake()])
    expect(post).toHaveBeenCalledTimes(2)
    const [url, options] = post.mock.calls[0]
    expect(url).toBe('https://worker.example.com/internal/wake')
    expect(options).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(validWake(key, options.headers['x-fixflags-wake'])).toBe(true)
  })
  it('rejects invalid configuration and does not retain a failed start', async () => {
    configure()
    vi.stubEnv('WORKER_WAKE_ORIGIN', 'http://worker.example.com')
    await expect(ensureWorkerAwake()).rejects.toThrow('Invalid worker origin')
    configure()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 })))
    await expect(ensureWorkerAwake()).rejects.toThrow('refused')
    await ensureWorkerAwake()
  })
})
