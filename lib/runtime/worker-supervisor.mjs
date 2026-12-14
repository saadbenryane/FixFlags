import { createWorkerHealth } from './worker-health.mjs'
import { ACTIVE_KEY, STANDBY_KEY, WAKE_PATH, validWake, signWake } from './worker-wake.mjs'

/** Serialize ownership across the final drain, browser cleanup and a new wake.
 * Never acknowledge a request while the old child is relinquishing intake. */
export function createDemandSupervisor({ secret, start, standby, fatal, now = Date.now }) {
  signWake(secret)
  let current, stopping = false, requested = false, parked = false, lastWake = 0
  function launch() {
    if (current || stopping) return
    requested = false
    parked = false
    const health = createWorkerHealth(now)
    const owner = { health, draining: false, idleConfirmed: false }
    current = owner
    const { child, browsers } = start()
    owner.child = child
    child.on('error', fatal)
    child.on('disconnect', () => health.stop())
    child.on('message', message => {
      health.receive(message)
      if (message?.type === 'fixflags:park' && !stopping && !owner.draining &&
          now() - lastWake >= 60_000 && health.snapshot().ready) {
        owner.draining = true
        health.stop()
        child.send({ type: 'fixflags:drain' }, error => { if (error) fatal(error) })
      }
      if (message?.type === 'fixflags:drained' && owner.draining) owner.idleConfirmed = message.idle === true
    })
    child.once('exit', (code, signal) => {
      void (async () => {
        await browsers.stop()
        if (stopping) return fatal(null, code ?? (signal ? 1 : 0))
        if (!owner.draining || code !== 0 || signal) return fatal(new Error('Unexpected worker exit'))
        if (!requested && owner.idleConfirmed) await standby()
        current = undefined
        if (stopping) return fatal(null, 0)
        if (requested || !owner.idleConfirmed) launch()
        else {
          parked = true
          console.log('[worker] Standby, consumers and browser stopped')
        }
      })().catch(fatal)
    })
  }
  return {
    start(sleeping) {
      if (sleeping) parked = true
      else launch()
    },
    handle(req, res) {
      res.setHeader('Cache-Control', 'no-store')
      if (req.url === WAKE_PATH) {
        if (req.method !== 'POST' || !validWake(secret, req.headers['x-fixflags-wake'], now())) {
          res.writeHead(403).end()
          return
        }
        if (stopping) return res.writeHead(503).end()
        lastWake = now()
        if (current?.draining) requested = true
        launch()
        return res.writeHead(current.health.snapshot().ready ? 204 : 202).end()
      }
      const snapshot = current?.health.snapshot() ?? { status: parked ? 'standby' : 'starting', ready: false }
      res.writeHead(snapshot.ready || parked ? 200 : 503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(snapshot))
    },
    stop(signal) {
      stopping = true
      if (!current) return fatal(null, 0)
      current.health.stop()
      current.child.kill(signal)
    },
  }
}

export async function runDemandWorker({ start, server, port, env }) {
  const { default: Redis } = await import('ioredis')
  const deployment = env.RAILWAY_DEPLOYMENT_ID
  if (!deployment || !env.REDIS_URL) throw new Error('Missing worker deployment identity or Redis')
  async function receipt(action) {
    const client = new Redis(env.REDIS_URL, { family: 0, maxRetriesPerRequest: 1, connectTimeout: 3000, commandTimeout: 5000 })
    client.on('error', () => {})
    try { return await action(client) }
    finally { client.disconnect() }
  }
  const supervisor = createDemandSupervisor({
    secret: env.WORKER_WAKE_SECRET, start,
    standby: () => receipt(async client => {
      await client.del(ACTIVE_KEY)
      await client.set(STANDBY_KEY, deployment, 'EX', 6 * 3600)
    }),
    fatal(error, code = 1) {
      if (error) console.error('Worker supervisor failed')
      process.exit(code)
    },
  })
  const sleeping = await receipt(async client => (await client.get(STANDBY_KEY)) === deployment)
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => supervisor.stop(signal))
  server.on('request', supervisor.handle)
  server.listen(port, '::', () => supervisor.start(sleeping))
}
