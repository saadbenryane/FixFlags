'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import type { Route } from 'next'
import { Radio } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useSiteAction } from '@/hooks/useSiteAction'
import { MONITORING_COPY } from '@/lib/marketing/copy/monitoring'
import { executeSiteAction } from '@/lib/sites/client-actions'
import { siteDetailContextHref } from '@/lib/sites/workspace-location'
import type { WatchBoardState } from '@/lib/sites/watch-state'

const C = MONITORING_COPY.pageWatch

export function RecordedPageWatch({ siteId, auditId, pageUrl, pageLabel, scopeId, configured, watchState, readAt, unavailable, refresh }: {
  siteId: string; auditId: string; pageUrl: string; pageLabel: string; scopeId: string;
  configured?: { id: string; enabled: boolean }; watchState: WatchBoardState;
  readAt?: number; unavailable?: boolean; refresh: () => Promise<unknown>;
}) {
  const button = useRef<HTMLButtonElement>(null)
  const focusReceipt = useRef(false)
  const { busy, message, error, submit } = useSiteAction()
  const [accepted, setAccepted] = useState<{ outcome: NonNullable<typeof configured>; readAt: number }>()
  const check = configured ?? (accepted && (readAt ?? 0) <= accepted.readAt ? accepted.outcome : undefined)
  const root = `/sites/${encodeURIComponent(siteId)}`

  async function add() {
    await submit(signal => executeSiteAction(`/api${root}/outcomes`, {
      signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'watch-recorded-page', auditId, pageUrl }),
    }, 'recordedPageWatch'), ({ outcome }) => {
      focusReceipt.current = document.activeElement === button.current
      setAccepted({ outcome, readAt: readAt ?? 0 })
      return outcome.enabled ? C.saved : null
    }, refresh)
  }

  const label = check ? check.enabled ? C.view : C.viewPaused : busy ? C.adding : C.add
  const scheduleLabel = watchState === 'off' ? C.schedule : C.manageSchedule
  const limitReached = error?.code === 'PAGE_CHECK_LIMIT_REACHED'
  return <div className="mt-2 space-y-1">
    <div className="flex flex-wrap items-center gap-x-2">
      {check ? <Button variant="ghost" size="sm" className="min-h-11" asChild>
        <Link prefetch={false} aria-label={C.pageAction(label, pageLabel)} aria-describedby={scopeId}
          ref={link => { if (link && focusReceipt.current) { focusReceipt.current = false; link.focus() } }}
          href={siteDetailContextHref(`${root}/outcomes/${encodeURIComponent(check.id)}`, { siteId, viewMode: 'pages', selectedCard: null }) as Route}>{label}</Link>
      </Button> : <Button ref={button} variant="ghost" size="sm" className="min-h-11" aria-label={C.pageAction(label, pageLabel)}
        aria-describedby={scopeId} aria-busy={busy || undefined} aria-disabled={busy || unavailable || undefined} onClick={() => { if (!busy && !unavailable) void add() }}>
        <Radio size={15} aria-hidden />{label}</Button>}
      {limitReached || accepted && check?.enabled && ['off', 'paused', 'quota'].includes(watchState) ?
        <Button variant="ghost" size="sm" className="min-h-11" asChild><Link href={`${root}/settings#watch` as Route}>{limitReached ? C.manageChecks : scheduleLabel}</Link></Button> : null}
    </div>
    {message ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
  </div>
}
