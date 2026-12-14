import { setTimeout as delay } from 'node:timers/promises'
import { signWake, WAKE_PATH } from '@/lib/runtime/worker-wake.mjs'

let pending: Promise<void> | undefined

async function requestWake(origin: string, secret: string) {
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Invalid worker origin')
  const signal = AbortSignal.timeout(20_000)
  for (;;) {
    const response = await fetch(origin + WAKE_PATH, {
      method: 'POST', headers: { 'x-fixflags-wake': signWake(secret) }, redirect: 'error', signal,
    }).catch(() => null)
    await response?.body?.cancel()
    if (response?.status === 204) return
    if (response && response.status !== 202 && response.status < 500) throw new Error('Worker refused wake request')
    await delay(500, undefined, { signal })
  }
}

/** Only server-side producers can request a wake. A successful response pins
 * intake across the gap between admission and publication of the first job. */
export async function ensureWorkerAwake() {
  const { WORKER_WAKE_ORIGIN: origin, WORKER_WAKE_SECRET: secret, FIXFLAGS_PROCESS_ROLE: role } = process.env
  if (role === 'worker' || !origin && !secret) return
  if (!origin || !secret) throw new Error('Incomplete worker wake configuration')
  await (pending ??= requestWake(origin, secret).finally(() => { pending = undefined }))
}

/** A committed outbox entry remains recoverable on transport failure. */
export async function signalWorker() {
  await ensureWorkerAwake().catch(() => { console.warn('Worker wake deferred to scheduled recovery') })
}
