// Manual beta access is independent of enrollment. Invites never advertise public availability.
export function isPaidOpenServer(): boolean {
  if (process.env.STRIPE_PAID_OPEN !== 'true') return false
  const mode = process.env.STRIPE_ENROLLMENT
  if (mode !== 'invite' && mode !== 'public') return false
  if (isPaidOpenClient() !== (mode === 'public')) return false
  const key = process.env.STRIPE_SECRET_KEY
  if (!process.env.STRIPE_WEBHOOK_SECRET || !key) return false
  const origin = process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL
  if (!origin) return false
  try {
    const url = new URL(origin)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    return local ? key.startsWith('sk_test_') : url.protocol === 'https:' && key.startsWith('sk_live_')
  } catch {
    return false
  }
}

export function isPaidOpenClient(): boolean {
  return process.env.NEXT_PUBLIC_PAID_OPEN === 'true'
}

export function isPaidCheckoutGatedClient(): boolean {
  return !isPaidOpenClient()
}

/**
 * Highest released batch from WAITLIST_OPEN_BATCH (e.g. "1" or "2"). 0 when
 * unset or invalid: no batch is open, so waitlist members cannot check out even
 * if the master switch is on. Reading the env here keeps the value server-side
 * only (never shipped to the client bundle).
 */
export function openBatch(): number {
  const raw = process.env.WAITLIST_OPEN_BATCH
  return raw === '1' || raw === '2' ? Number(raw) : 0
}

/** True when a member's batch has been released (batch 1 and 2 open in order). */
export function isBatchReleased(batch: number | null | undefined): boolean {
  if (batch == null || batch <= 0) return false
  return batch <= openBatch()
}
