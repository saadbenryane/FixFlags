'use client'

import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Route } from 'next'
import { ArrowRight, Check, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Container } from '@/components/ui/container'
import { Section } from '@/components/ui/section'
import { Body, Heading } from '@/components/ui/typography'
import { MarketingEyebrow } from '@/components/marketing/MarketingEyebrow'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { WAITLIST_PAGE, BILLING_ACTION_COPY } from '@/lib/marketing/copy-barrel'
import { trackEvent } from '@/lib/analytics/events'
import { submitWaitlistJoin } from '@/lib/billing/client-checkout'
import { consentedCampaignAttribution } from '@/lib/analytics/campaign-attribution'
import { EarlyPricing } from '@/components/pricing/EarlyPricing'
import { MarketingPageViewTracker } from '@/components/marketing/MarketingPageViewTracker'
import { WAITLIST_PLAN_BY_SEGMENT, waitlistPathForSegment, type WaitlistPlanSegment } from '@/lib/billing/waitlist-path'
import s from './WaitlistLanding.module.css'

interface WaitlistLandingProps {
  segment: WaitlistPlanSegment
}

const SEGMENTS: readonly WaitlistPlanSegment[] = ['pro', 'team', 'agency']

export function WaitlistLanding({ segment }: WaitlistLandingProps) {
  return <PlanWaitlist key={segment} segment={segment} />
}

function PlanWaitlist({ segment }: WaitlistLandingProps) {
  const router = useRouter()
  const inputId = useId()
  // Segment is a server-passed prop (/waitlist, /waitlist/pro, /waitlist/team, /waitlist/agency).
  const plan = WAITLIST_PLAN_BY_SEGMENT[segment]
  const copy = WAITLIST_PAGE.plans[segment]
  // Agency has no internal plan yet; its joins record TEAM with their own source.
  const source = segment === 'agency' ? 'waitlist-agency' : 'waitlist'
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const completingRef = useRef(false)
  const confirmation = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (submitted) confirmation.current?.focus()
  }, [submitted])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = email.trim()
    if (!trimmed || submitting || submitted || completingRef.current) return
    completingRef.current = true
    setSubmitting(true)
    setError(null)
    try {
      const campaign = consentedCampaignAttribution(new URLSearchParams(window.location.search))?.utmCampaign
      const outcome = await submitWaitlistJoin({ email: trimmed, plan, source, campaign })
      if (outcome.kind === 'error') {
        setError(outcome.message)
        return
      }
      setSubmitted(true)
      trackEvent('waitlist_joined', { plan, source })
    } finally {
      setSubmitting(false)
      completingRef.current = false
    }
  }

  return (
    <Section spacing="tight" className="relative overflow-hidden">
      <MarketingPageViewTracker page={waitlistPathForSegment(segment)} />
      <Container variant="marketing" className="mx-auto max-w-2xl px-4 sm:px-6 sm:py-6">
        {!copy.available && <MarketingEyebrow>{WAITLIST_PAGE.eyebrow}</MarketingEyebrow>}
        <Heading
          as="h1"
          className="mt-3 font-display text-balance text-3xl font-bold leading-display tracking-display sm:text-5xl"
        >
          {submitted ? WAITLIST_PAGE.confirmation : segment === 'pro' ? WAITLIST_PAGE.proHeadline : WAITLIST_PAGE.headline}
        </Heading>
        {!submitted && !copy.available && <Body className="mt-3 max-w-xl text-muted-foreground text-pretty sm:text-lg">
          {WAITLIST_PAGE.subhead}
        </Body>}

        <SegmentedControl
          size="md"
          value={segment}
          onValueChange={(value) => router.push(waitlistPathForSegment(value as WaitlistPlanSegment) as Route)}
          items={SEGMENTS.map((value) => ({ value, label: WAITLIST_PAGE.plans[value].label, disabled: submitting }))}
          aria-label={WAITLIST_PAGE.planLabel}
          className="mt-5"
        />

        <section aria-label={copy.label} className={s.panel}>
          <h2 className="font-semibold tracking-tight">{copy.priceLine}</h2>
          {!submitted && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{copy.detail}</p>}
          {copy.available ? <Button asChild className="mt-6"><Link href={copy.href as Route}>{copy.submit}</Link></Button> : submitted ? (
            <div className={s.confirmation}>
              <p ref={confirmation} role="status" tabIndex={-1} className={s.success}>
                <CheckCircle2 size={19} className="shrink-0 text-success" aria-hidden />
                {WAITLIST_PAGE.success}
              </p>
              <p className="text-sm text-muted-foreground">{WAITLIST_PAGE.chooseLater}</p>
              <p className="pt-3 text-sm leading-relaxed">{WAITLIST_PAGE.nowBody}</p>
              <Button asChild variant="brand"><Link href="/new">{WAITLIST_PAGE.startNow}<ArrowRight aria-hidden /></Link></Button>
              {segment === 'pro' && <Link href="/billing" className="flex min-h-11 w-fit items-center text-sm font-medium underline underline-offset-4">{WAITLIST_PAGE.linkAccount}</Link>}
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="mt-6 space-y-2"
            >
              <label htmlFor={inputId} className="text-sm font-medium">
                {WAITLIST_PAGE.emailLabel}
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id={inputId}
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder={WAITLIST_PAGE.emailPlaceholder}
                  value={email}
                  onChange={(event) => { setEmail(event.target.value); setError(null) }}
                  required
                  disabled={submitting}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `${inputId}-error` : `${inputId}-note`}
                  className="min-h-11 min-w-0 flex-1 text-base"
                />
                <Button
                  type="submit"
                  variant="brand"
                  loading={submitting}
                  loadingLabel={BILLING_ACTION_COPY.waitlist.submitting}
                >
                  {copy.submit}
                </Button>
              </div>
              <p id={`${inputId}-note`} className="text-caption text-muted-foreground">{WAITLIST_PAGE.contactNote}</p>
              {error && <p id={`${inputId}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
            </form>
          )}
          {!submitted && <ul className="mt-6 grid list-none gap-3 text-sm text-muted-foreground sm:grid-cols-2">
            {copy.features.map(feature => <li key={feature} className="flex items-start gap-2">
              <Check size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden />{feature}
            </li>)}
          </ul>}
          {segment === 'pro' && !copy.available && <EarlyPricing />}
        </section>
        {!submitted && <Link href="/new" className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline underline-offset-4">{WAITLIST_PAGE.tryFree}<ArrowRight size={15} aria-hidden /></Link>}
      </Container>
    </Section>
  )
}
