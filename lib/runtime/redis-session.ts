import type Redis from 'ioredis'

/** Share a socket across overlapping requests, including multi-command reads.
 * Leave long-lived queue consumers and worker publishers under their own lifecycle. */
export function createRedisSession(connect: () => Redis) {
  let client: Redis | undefined
  let pending = 0
  let release: NodeJS.Timeout | undefined

  return async function withRedis<T>(run: (redis: Redis) => Promise<T>): Promise<T> {
    if (release) clearTimeout(release)
    client ??= connect()
    pending++
    try {
      return await run(client)
    } finally {
      if (--pending === 0) {
        release = setTimeout(() => {
          client?.disconnect()
          client = undefined
          release = undefined
        }, 30_000)
        release.unref?.()
      }
    }
  }
}
