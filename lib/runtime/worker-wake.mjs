import { createHmac, timingSafeEqual } from 'node:crypto'

export const STANDBY_KEY = 'fixflags:worker:standby:v1'
export const RECOVERY_KEY = 'fixflags:worker:recovery:v1'
export const WAKE_PATH = '/internal/wake'

export function signWake(secret, timestamp = Date.now()) {
  if (!secret || secret.length < 32) throw new Error('Worker wake key is missing or too short')
  const signature = createHmac('sha256', secret).update('POST ' + WAKE_PATH + ' ' + timestamp).digest('hex')
  return timestamp + '.' + signature
}

export function validWake(secret, value, now = Date.now()) {
  if (typeof value !== 'string' || !/^\d{13}\.[a-f0-9]{64}$/.test(value)) return false
  const time = Number(value.slice(0, 13))
  return Math.abs(now - time) <= 30_000 && timingSafeEqual(Buffer.from(value), Buffer.from(signWake(secret, time)))
}
export const ACTIVE_KEY = 'fixflags:worker:active:v1'
