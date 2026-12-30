import Link from 'next/link'
import { Activity, CalendarDays, ChevronDown, GitBranch, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MONITORING_COPY as C } from '@/lib/marketing/copy/monitoring'
import { PRO_FEATURE_KEYS, PRO_MONITORING as pro } from '@/lib/marketing/copy/pro-monitoring'

const featureIcons = { deploys: GitBranch, weekly: CalendarDays, alerts: Mail, uptime: Activity }

export function SiteMonitoringOffer() {
  return <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
    <div className="min-w-0 flex-1 basis-72 space-y-2">
      <p className="font-semibold">{pro.priceLine}</p>
      <p className="text-muted-foreground">{C.paidBody}</p>
      <details className="group">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-control text-caption font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
          {C.included}<ChevronDown size={15} className="motion-safe:transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <ul className="flex list-none flex-wrap gap-x-5 gap-y-3 py-2">
          {PRO_FEATURE_KEYS.map(key => {
            const Icon = featureIcons[key]
            return <li key={key} className="flex items-center gap-2"><Icon className="shrink-0" size={16} aria-hidden />{pro[key]}</li>
          })}
        </ul>
      </details>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 sm:flex-col">
      <Button asChild variant="outline"><Link href={C.paidHref}>{C.paidLink}</Link></Button>
      <Link href="/pricing" className="inline-flex min-h-11 items-center underline underline-offset-4">{pro.details}</Link>
    </div>
  </div>
}
