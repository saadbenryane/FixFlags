import type { Route } from 'next'
import Link from 'next/link'
import { FLAG_PAGE_COPY as C } from '@/lib/marketing/copy/flag-page'
import { siteWorkspaceHref } from '@/lib/sites/workspace-location'
import { formatEvidenceTimestamp } from '@/lib/time/format'

type Observation = { path: string; status: number; lastPassedAt?: Date | string; detectedAt?: Date | string }

export function MissingPageObservation({ observation, siteId, open, fromRelease, className = '' }: {
  observation: Observation; siteId: string; open: boolean; fromRelease?: boolean; className?: string
}) {
  const { path, status, lastPassedAt, detectedAt } = observation
  const timing = lastPassedAt && detectedAt
    ? [[C.lastPassed, lastPassedAt], [C.detected, detectedAt]] as const : null
  return (
    <section className={`${className} space-y-3 rounded-board-panel bg-muted/50 p-5 text-sm sm:p-6`} aria-label={C.observed}>
      <p className="break-words font-medium">{C.response(path, status)}</p>
      {timing ? <>
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          {timing.map(([label, when]) => {
            const timestamp = typeof when === 'string' ? when : when.toISOString()
            return <div key={label}>
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-medium tabular-nums"><time dateTime={timestamp}>{formatEvidenceTimestamp(timestamp)}</time></dd>
            </div>
          })}
        </dl>
        <p className="text-muted-foreground">{C.observationWindow}</p>
      </> : null}
      {open && <p>{C.nextStep}</p>}
      {open && fromRelease && <Link className="inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        href={siteWorkspaceHref(siteId, 'timeline') as Route}>{C.reviewReleases}</Link>}
    </section>
  )
}
