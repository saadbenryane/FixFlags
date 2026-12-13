'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { requestPlanCheckout } from '@/lib/billing/client-checkout'
import { BILLING_PAGE_COPY as copy } from '@/lib/marketing/copy/plans'

export function ProCheckoutButton() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function start() {
    if (pending) return
    setPending(true)
    setError('')
    const result = await requestPlanCheckout('BUILDER')
    if (result.kind === 'redirect' && ['https://checkout.stripe.com', 'https://billing.stripe.com'].includes(new URL(result.url).origin)) {
      window.location.assign(result.url)
      return
    }
    setPending(false)
    setError('message' in result ? result.message : copy.checkoutFailed)
  }
  return <div className="space-y-2">
    <Button onClick={start} disabled={pending} loading={pending} loadingLabel={copy.checkoutBusy}>{copy.checkout}</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>
}
