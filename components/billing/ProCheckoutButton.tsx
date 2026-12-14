'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { requestPlanCheckout, type ReviewedOffer } from '@/lib/billing/client-checkout'
import { BILLING_PAGE_COPY as copy } from '@/lib/marketing/copy/plans'

export function ProCheckoutButton({ reviewedOffer }: { reviewedOffer: ReviewedOffer }) {
  const offer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!offer.current || typeof IntersectionObserver === 'undefined') return
    let visible = false, sent = false
    function record() {
      if (sent || !visible || document.visibilityState !== 'visible') return
      sent = true
      observer.disconnect()
      void fetch('/api/billing/offer', { method: 'POST', keepalive: true }).catch(() => undefined)
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting)
      record()
    })
    document.addEventListener('visibilitychange', record)
    observer.observe(offer.current)
    return () => {
      document.removeEventListener('visibilitychange', record)
      observer.disconnect()
    }
  }, [])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function start() {
    if (pending) return
    setPending(true)
    setError('')
    const result = await requestPlanCheckout('BUILDER', undefined, reviewedOffer)
    if (result.kind === 'redirect' && ['https://checkout.stripe.com', 'https://billing.stripe.com'].includes(new URL(result.url).origin)) {
      window.location.assign(result.url)
      return
    }
    setPending(false)
    setError('message' in result ? result.message : copy.checkoutFailed)
  }
  return <div ref={offer} className="space-y-2">
    <Button onClick={start} disabled={pending} loading={pending} loadingLabel={copy.checkoutBusy}>{copy.checkout}</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>
}
