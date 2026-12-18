import { Check, Flag, GitBranch } from 'lucide-react'
import { FLAG_PAGE_COPY as C } from '@/lib/marketing/copy/flag-page'
import { formatEvidenceTimestamp } from '@/lib/time/format'

type Instant = Date | string

function instant(value?: Instant) {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

export function ObservationTimeline({ lastPassedAt, releaseReportedAt, detectedAt, explain = false }: {
  lastPassedAt?: Instant; releaseReportedAt?: Instant; detectedAt: Instant; explain?: boolean
}) {
  const failure = instant(detectedAt)
  if (!failure) return null
  const previous = instant(lastPassedAt)
  const passed = previous && previous < failure ? previous : null
  const release = instant(releaseReportedAt)
  const deployment = passed && release && release > passed && release < failure ? release : null
  const events = []
  if (passed) events.push({ label: C.lastPassed, when: lastPassedAt, Icon: Check, tone: 'bg-success/15' })
  if (deployment) events.push({ label: C.deployed, when: releaseReportedAt, Icon: GitBranch, tone: 'bg-muted' })
  events.push({ label: C.detected, when: detectedAt, Icon: Flag, tone: 'bg-destructive/10 text-destructive' })

  return <>
    <dl className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
      {events.map(({ label, when, Icon, tone }) =>
        <div key={label} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-2xl bg-background p-3">
          <dt className="contents">
            <span className={`row-span-2 grid size-8 place-items-center rounded-full ${tone}`} aria-hidden><Icon size={16} /></span>
            <span className="text-sm font-medium">{label}</span>
          </dt>
          <dd className="text-xs tabular-nums text-muted-foreground">
            <time dateTime={typeof when === 'string' ? when : when?.toISOString()}>{formatEvidenceTimestamp(when)}</time>
          </dd>
        </div>)}
    </dl>
    {explain && <p className="text-muted-foreground">
      {passed && <strong className="font-medium text-foreground">{C.checkGap(failure.getTime() - passed.getTime())} </strong>}
      {deployment ? C.deploymentContext : passed ? C.observationWindow : C.singleObservation}
    </p>}
  </>
}
