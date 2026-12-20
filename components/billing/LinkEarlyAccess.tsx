'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { fetchJsonWithDeadline } from '@/lib/api/client-request'
import { BILLING_PAGE_COPY as copy } from '@/lib/marketing/copy/plans'
import { z } from 'zod'

const receipt = z.object({ ok: z.literal(true), mode: z.literal('linked') })

export function LinkEarlyAccess() {
  const router = useRouter()
  const [status, setStatus] = useState<'idle' | 'saving' | 'error' | 'linked'>('idle')
  async function link() {
    setStatus('saving')
    try {
      const { response, body } = await fetchJsonWithDeadline('/api/stripe/waitlist', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'BUILDER', action: 'link' }),
      })
      if (response.ok && receipt.safeParse(body).success) {
        setStatus('linked')
        router.refresh()
        return
      }
    } catch {
      // A lost response does not establish whether the account was linked.
    }
    setStatus('error')
  }
  return <div className="space-y-3">
    <p className="text-sm">{copy.linkBody}</p>
    {status === 'linked' ? <p role="status">{copy.linked}</p> :
      <Button onClick={link} loading={status === 'saving'} loadingLabel={copy.linking}>{copy.link}</Button>}
    {status === 'error' && <p role="alert" className="text-sm text-destructive">{copy.linkError}</p>}
  </div>
}
