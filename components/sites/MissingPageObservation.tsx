import type { Route } from 'next'
import Link from 'next/link'
import { ObservationTimeline } from './ObservationTimeline'
import { FLAG_PAGE_COPY as C } from '@/lib/marketing/copy/flag-page'
import { siteWorkspaceHref } from '@/lib/sites/workspace-location'

type Observation = { path: string; status: number; lastPassedAt?: Date | string; detectedAt?: Date | string }

export function MissingPageObservation({ observation, siteId, open, fromRelease, releaseReportedAt, className = '' }: {
  observation: Observation; siteId: string; open: boolean; fromRelease?: boolean; releaseReportedAt?: string; className?: string
}) {
  const { path, status, lastPassedAt, detectedAt } = observation
  const deployment = fromRelease && lastPassedAt ? releaseReportedAt : undefined
  return (
    <section className={`${className} space-y-3 rounded-board-panel bg-muted/50 p-5 text-sm sm:p-6`} aria-label={C.observed}>
      <p className="break-words font-medium">{C.response(path, status)}</p>
      {detectedAt && <>
        <ObservationTimeline detectedAt={detectedAt} lastPassedAt={lastPassedAt} releaseReportedAt={deployment} />
        <p className="text-muted-foreground">{deployment ? C.deploymentContext : lastPassedAt ? C.observationWindow : C.singleObservation}</p>
      </>}
      {open && <p>{C.nextStep}</p>}
      {open && fromRelease && <Link className="inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        href={siteWorkspaceHref(siteId, 'timeline') as Route}>{C.reviewReleases}</Link>}
    </section>
  )
}
