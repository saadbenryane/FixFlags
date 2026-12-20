import { SiteMonitoringOffer } from './SiteMonitoringOffer'
import { useId } from 'react'
import { CalendarDays, Activity } from 'lucide-react'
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
  const scopeId = useId()
  if (watch.state !== 'off' || site.watchPausedAt || watch.eligible === undefined) return null
  const settings = `/sites/${encodeURIComponent(siteId)}/settings`
  if (watch.eligible && site.watchInterval) return null
  if (!watch.eligible && !site.watchInterval) return <div className="rounded-card bg-muted/50 p-4">
    <SiteMonitoringOffer />
  </div>
  return <div className="flex flex-wrap items-center gap-3 rounded-card bg-muted/50 p-4">
    <div className="min-w-0 flex-1 basis-64 text-sm">
      {watch.eligible ? <>
        <div id={scopeId} className="space-y-2">
          <p className="break-words font-medium [overflow-wrap:anywhere]">{site.url}</p>
          <p className="flex items-center gap-2"><CalendarDays size={16} aria-hidden />{C.quickStartReview}</p>
          <p className="flex items-center gap-2"><Activity size={16} aria-hidden />{C.quickStartUptime}</p>
        </div>
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href={`${settings}#notifications` as Route}>
          {C.quickStartAlerts}
        </Link>
      </> : <p>{C.savedSchedule}</p>}
    </div>
    {watch.eligible ? <Button type="button" aria-describedby={scopeId} disabled={busy} onClick={() => void onStart()}>{C.quickStart}</Button>
      : <Button asChild variant="outline"><Link href={`${settings}#watch` as Route}>{C.manageSaved}</Link></Button>}
  </div>
}
