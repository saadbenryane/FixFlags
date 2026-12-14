import { Check, Flag, GitBranch } from 'lucide-react'
import { FLAG_PAGE_COPY as C } from '@/lib/marketing/copy/flag-page'
import { formatEvidenceTimestamp } from '@/lib/time/format'

type Instant = Date | string

export function ObservationTimeline({ lastPassedAt, releaseReportedAt, detectedAt }: {
  lastPassedAt?: Instant; releaseReportedAt?: Instant; detectedAt: Instant
}) {
  const events = []
  if (lastPassedAt) events.push({ label: C.lastPassed, when: lastPassedAt, Icon: Check, tone: 'bg-success/10 text-foreground' })
  if (releaseReportedAt) events.push({ label: C.deployed, when: releaseReportedAt, Icon: GitBranch, tone: 'bg-muted text-foreground' })
  events.push({ label: C.detected, when: detectedAt, Icon: Flag, tone: 'bg-destructive/10 text-destructive' })

  return <dl className="flex flex-wrap gap-x-6 gap-y-3">
    {events.map(({ label, when, Icon, tone }) => {
      const timestamp = typeof when === 'string' ? when : when.toISOString()
      return <div key={label} className="grid grid-cols-[auto_1fr] items-center gap-x-2">
        <dt className="contents">
          <span className={`row-span-2 grid size-8 place-items-center rounded-full ${tone}`} aria-hidden><Icon size={16} /></span>
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
        </dt>
        <dd className="text-xs font-medium tabular-nums"><time dateTime={timestamp}>{formatEvidenceTimestamp(timestamp)}</time></dd>
      </div>
    })}
  </dl>
}
