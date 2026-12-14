import { afterEach, expect, it, vi } from 'vitest'

const diagnostics = vi.hoisted(() => ({
  disconnect: vi.fn(), scan: vi.fn(), mget: vi.fn(), get: vi.fn(),
}))
vi.mock('../redis', () => ({ createQueueRedis: vi.fn(() => diagnostics) }))

afterEach(() => {
  vi.useRealTimers()
  vi.resetModules()
  vi.clearAllMocks()
})

it('keeps the socket for the last pending read, then closes it and reconnects on demand', async () => {
  vi.useFakeTimers()
  const { readWorkerHeartbeat, readStalledJobCount } = await import('../worker-heartbeat')
  const { createQueueRedis } = await import('../redis')
  let finish!: () => void
  diagnostics.scan.mockResolvedValue(['0', ['worker']])
  diagnostics.mget.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]) }))
  diagnostics.get.mockResolvedValue('7')
  const request = readWorkerHeartbeat()
  expect(await readStalledJobCount()).toBe(7)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(diagnostics.disconnect).not.toHaveBeenCalled()
  finish()
  expect(await request).toMatchObject({ alive: false })
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await readStalledJobCount()).toBe(7)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(diagnostics.disconnect).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(diagnostics.disconnect).toHaveBeenCalledOnce()
  expect(await readStalledJobCount()).toBe(7)
  expect(createQueueRedis).toHaveBeenCalledTimes(2)
})

it('releases the socket after a failed diagnostic without hiding the failure', async () => {
  vi.useFakeTimers()
  const { readWorkerHeartbeat } = await import('../worker-heartbeat')
  diagnostics.scan.mockRejectedValueOnce(new Error('Redis timeout'))
  await expect(readWorkerHeartbeat()).rejects.toThrow('Redis timeout')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(diagnostics.disconnect).toHaveBeenCalledOnce()
})
