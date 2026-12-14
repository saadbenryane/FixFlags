import { canConfirmStandby } from '../lib/queue/worker-heartbeat'
import { createQueueRedis } from '../lib/queue/redis'
import { canPark } from '../lib/queue/worker-demand'
import { ACTIVE_KEY, STANDBY_KEY } from '../lib/runtime/worker-wake.mjs'
import { logger } from '../lib/logger'

export function standbyController(drain: () => void) {
  const redis = createQueueRedis()
  let timer: NodeJS.Timeout | undefined
  let draining = false
  let pending: Promise<void> | undefined
  let startedAt = 0

  async function check() {
    await redis.set(ACTIVE_KEY, '1', 'EX', 90)
    // All startup maintenance callbacks, including the 180s retention sweep,
    // get a chance to start before the first idle decision.
    if (Date.now() - startedAt >= 200_000 && canConfirmStandby() && await canPark(redis) && !draining)
      process.send?.({ type: 'fixflags:park' })
  }
  function tick() {
    pending ??= check().catch(() => logger.warn('Cannot confirm idle worker, retaining consumers'))
      .finally(() => { pending = undefined })
  }
  return {
    async start() {
      await redis.del(STANDBY_KEY)
      process.on('message', message => {
        if ((message as { type?: string })?.type !== 'fixflags:drain' || draining) return
        draining = true
        drain()
      })
      startedAt = Date.now()
      tick()
      timer = setInterval(tick, 30_000)
      timer.unref()
    },
    async finish(code: number) {
      clearInterval(timer)
      try {
        await pending
        if (draining && code === 0) {
          const idle = await canPark(redis)
          await new Promise<void>((resolve, reject) => {
            if (!process.send || !process.connected) return reject(new Error('Supervisor disconnected'))
            process.send({ type: 'fixflags:drained', idle }, (error: Error | null) => error ? reject(error) : resolve())
          })
        }
      } finally { redis.disconnect() }
    },
  }
}
