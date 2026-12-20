'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMe } from '@/hooks/useMe'
import { Button } from '@/components/ui/button'
import { Container } from '@/components/ui/container'
import { Section } from '@/components/ui/section'
import { Heading } from '@/components/ui/typography'
import { MarketingEyebrow } from '@/components/marketing/MarketingEyebrow'
import { WAITLIST_PAGE } from '@/lib/marketing/copy/plans'
import { submitWaitlistJoin } from '@/lib/billing/client-checkout'
import { WAITLIST_PLAN_BY_SEGMENT, waitlistPathForSegment, type WaitlistPlanSegment } from '@/lib/billing/waitlist-path'

const copy = WAITLIST_PAGE.invitation

export function WaitlistInvitation({ segment, code }: { segment: WaitlistPlanSegment, code: string | null }) {
  const { user, isLoading, error: accountError, refresh } = useMe({ load: Boolean(code) })
  const [state, setState] = useState<'ready' | 'pending' | 'accepted'>('ready')
  const [error, setError] = useState<string | null>(null)
  const plan = WAITLIST_PAGE.plans[segment]
  const next = `${waitlistPathForSegment(segment)}?code=${code}`

  async function accept() {
    if (!code || !user || state !== 'ready') return
    setState('pending')
    setError(null)
    const result = await submitWaitlistJoin({ code, plan: WAITLIST_PLAN_BY_SEGMENT[segment] })
    if (result.kind === 'submitted') setState('accepted')
    else {
      setError(result.message)
      setState('ready')
    }
  }

  return <Section spacing="tight">
    <Container variant="marketing" className="mx-auto max-w-xl space-y-5 px-4 sm:px-6 sm:py-6">
      <MarketingEyebrow>{copy.eyebrow}</MarketingEyebrow>
      <Heading as="h1" className="text-balance text-3xl font-bold">{copy.title(plan.label)}</Heading>
      {!code ? <p>{copy.invalid}</p> : state === 'accepted' ? <>
        <p role="status">{copy.success}</p>
        <Button asChild><Link href="/billing">{copy.billing}</Link></Button>
      </> : <>
        <p>{copy.description}</p>
        {isLoading ? <p role="status">{copy.loading}</p> : accountError ? <>
          <p role="alert">{accountError}</p>
          <Button onClick={() => void refresh()}>{copy.retry}</Button>
        </> : !user ? <Button asChild>
          <Link prefetch={false} href={`/sign-in?next=${encodeURIComponent(next)}`}>{copy.signIn}</Link>
        </Button> : <>
          <p className="break-all rounded-card bg-muted/50 p-4">{user.email}</p>
          <Button onClick={accept} loading={state === 'pending'} loadingLabel={copy.submitting}>{copy.accept}</Button>
          {error && <p role="alert">{error}</p>}
        </>}
      </>}
      <div><Link href="/pricing" className="inline-flex min-h-11 items-center underline underline-offset-4">{copy.back}</Link></div>
    </Container>
  </Section>
}
