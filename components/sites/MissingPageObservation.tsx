import type { Route } from 'next'
import Link from 'next/link'
import { Check, Flag, GitBranch } from 'lucide-react'
import { FLAG_PAGE_COPY as C } from '@/lib/marketing/copy/flag-page'
import { siteWorkspaceHref } from '@/lib/sites/workspace-location'
import { formatEvidenceTimestamp } from '@/lib/time/format'

type Observation = { path: string; status: number; lastPassedAt?: Date | string; detectedAt?: Date | string }

export function MissingPageObservation({ observation, siteId, open, fromRelease, releaseReportedAt, className = '' }: {
  observation: Observation; siteId: string; open: boolean; fromRelease?: boolean; releaseReportedAt?: string; className?: string
}) {
  const { path, status, lastPassedAt, detectedAt } = observation
  const timing = lastPassedAt && detectedAt ? [
    { label: C.lastPassed, when: lastPassedAt, Icon: Check, tone: 'bg-success/10 text-foreground' },
    ...(fromRelease && releaseReportedAt ? [
      { label: C.deployed, when: releaseReportedAt, Icon: GitBranch, tone: 'bg-muted text-foreground' },
    ] : []),
    { label: C.detected, when: detectedAt, Icon: Flag, tone: 'bg-destructive/10 text-destructive' },
  ] : null
  return (
    <section className={`${className} space-y-3 rounded-board-panel bg-muted/50 p-5 text-sm sm:p-6`} aria-label={C.observed}>
      <p className="break-words font-medium">{C.response(path, status)}</p>
      {timing ? <>
        <dl className="flex flex-wrap gap-x-6 gap-y-3">
          {timing.map(({ label, when, Icon, tone }) => {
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
        <p className="text-muted-foreground">{fromRelease && releaseReportedAt ? C.deploymentContext : C.observationWindow}</p>
      </> : null}
      {open && <p>{C.nextStep}</p>}
      {open && fromRelease && <Link className="inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        href={siteWorkspaceHref(siteId, 'timeline') as Route}>{C.reviewReleases}</Link>}
    </section>
  )
}
