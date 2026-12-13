import type { Route } from 'next'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { MONITORING_COPY as C } from '@/lib/marketing/copy/monitoring'
import type { SiteHomeView } from '@/lib/sites/site-home'

type Props = Pick<SiteHomeView, 'site' | 'watch'> & {
  siteId: string
  busy: boolean
  onStart: () => Promise<void>
}

/** Monitoring follows the findings. A saved schedule belongs in settings, even after access ends. */
export function SiteMonitoringAction({ siteId, site, watch, busy, onStart }: Props) {
  if (watch.state !== 'off' || site.watchPausedAt || watch.eligible === undefined) return null
  const settings = `/sites/${encodeURIComponent(siteId)}/settings`
  if (watch.eligible && site.watchInterval) return null
  const saved = Boolean(site.watchInterval)
  return <div className="flex flex-wrap items-center gap-3 rounded-card bg-muted/50 p-4">
    <div className="min-w-0 flex-1 basis-64 text-sm">
      <p>{watch.eligible ? C.quickStartBody : saved ? C.savedSchedule : C.paidBody}</p>
      {watch.eligible ? <Link className="inline-flex min-h-11 items-center underline" href={`${settings}#notifications` as Route}>
        {C.quickStartAlerts}
      </Link> : null}
    </div>
    {watch.eligible ? <Button type="button" disabled={busy} onClick={() => void onStart()}>{C.quickStart}</Button>
      : <Button asChild variant="outline">{saved
        ? <Link href={`${settings}#watch` as Route}>{C.manageSaved}</Link>
        : <Link href="/waitlist/pro">{C.paidLink}</Link>}</Button>}
  </div>
}
