'use client'

import { InteractiveInput, InteractiveSelect } from '@/components/ui/interactive-controls'
import { useLayoutEffect, useRef, useState } from 'react'
import { MONITORING_SCHEDULE_COPY as C } from '@/lib/marketing/copy/monitoring'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ResponsiveDepth } from './ResponsiveDepth'
import { scheduleInterval, scheduleLabel, scheduleMilliseconds, type MonitoringSchedule } from '@/lib/sites/monitoring-schedule'
import { MAX_WATCH_MINUTES, type WatchInterval } from '@/lib/sites/watch-schedule'
import { SCAN_LIMIT_GATE } from '@/lib/marketing/copy-barrel'
import { cn } from '@/lib/utils'

type Choice = 'daily' | 'hourly' | 'weekly' | 'custom' | 'off'

export function MonitoringScheduleEditor({ open, onOpenChange, schedule, availableIntervals, loading = false, loadError, onRetry, busy = false, message, sample = false, upgradeRequired = false, signInHref, onSave }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  schedule: MonitoringSchedule
  availableIntervals: readonly WatchInterval[]
  loading?: boolean
  loadError?: string | null
  onRetry?: () => void
  busy?: boolean
  message?: string | null
  sample?: boolean
  upgradeRequired?: boolean
  signInHref?: string
  onSave: (schedule: MonitoringSchedule) => void
}) {
  const [choice, setChoice] = useState<Choice>(() => schedule ? schedule.every === 1 ? { hours: 'hourly', days: 'daily', weeks: 'weekly' }[schedule.unit] as Choice : 'custom' : 'off')
  const [every, setEvery] = useState(String(schedule?.every ?? 3))
  const [unit, setUnit] = useState<'hours' | 'days' | 'weeks'>(schedule?.unit ?? 'hours')
  const frequency = useRef<HTMLSelectElement>(null)
  const recovering = useRef<{ focused: Element | null; dialog: Element | null } | null>(null)
  const selected: MonitoringSchedule = choice === 'off' ? null : choice === 'custom' ? { every: Number(every), unit } : { every: 1, unit: choice === 'daily' ? 'days' : choice === 'weekly' ? 'weeks' : 'hours' }
  const maximum = sample ? 365 : MAX_WATCH_MINUTES * 60_000 / scheduleMilliseconds({ every: 1, unit })
  const valid = !selected || (Number.isInteger(selected.every) && selected.every >= 1 && selected.every <= maximum)
  const interval = scheduleInterval(selected)
  const supported = sample || interval === null || availableIntervals.includes(interval)
  const starting = !sample && !schedule
  const canSave = valid && supported && !busy && !loading && !loadError && !(starting && !selected)
  const preview = !selected ? starting || sample ? C.setupOff : C.scheduleOff
    : interval === 'weekly' && !sample ? C.weeklyReceipt : C.checks(scheduleLabel(selected))
  const optionsKnown = !loading && !loadError
  useLayoutEffect(() => {
    if (recovering.current && optionsKnown && !busy) {
      const request = recovering.current
      recovering.current = null
      const active = document.activeElement
      if (active === request.focused || active === document.body || active === request.dialog) frequency.current?.focus()
    }
  }, [optionsKnown, busy])

  return <ResponsiveDepth header={<DialogTitle>{C.title}</DialogTitle>} open={open} onOpenChange={value => { if (!busy) onOpenChange(value) }}>
    <DialogDescription>{C.description}</DialogDescription>
    {sample ? <p className="text-sm text-muted-foreground">{C.sample}</p> : null}
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (canSave) onSave(selected) }}>
      <label className="grid gap-2 text-sm font-medium">{C.frequency}
        <InteractiveSelect ref={frequency} className={cn('min-h-11 rounded-control border border-border bg-background px-3', !sample && 'max-sm:text-base')} value={choice} disabled={busy || loading || Boolean(loadError)} onChange={event => setChoice(event.target.value as Choice)}>
          {(sample || availableIntervals.includes('daily') || choice === 'daily') && <option value="daily">{C.daily}</option>}
          {(sample || availableIntervals.includes('hourly') || choice === 'hourly') && <option value="hourly">{C.hourly}</option>}
          {(sample || availableIntervals.includes('weekly') || choice === 'weekly') && <option value="weekly">{C.weekly}</option>}
          {(sample || availableIntervals.includes('custom') || choice === 'custom') && <option value="custom">{C.custom}</option>}
          <option value="off">{C.off}</option>
        </InteractiveSelect>
      </label>
      {choice === 'custom' ? <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-2 text-sm font-medium">{C.every}
          <InteractiveInput type="number" min={1} max={maximum} step={1} className={cn('min-h-11 w-full rounded-control border border-border bg-background px-3', !sample && 'max-sm:text-base')} value={every} disabled={busy} onChange={event => setEvery(event.target.value)} />
        </label>
        <label className="grid gap-2 text-sm font-medium">{C.unit}
          <InteractiveSelect className={cn('min-h-11 rounded-control border border-border bg-background px-3', !sample && 'max-sm:text-base')} value={unit} disabled={busy} onChange={event => setUnit(event.target.value as typeof unit)}>
            <option value="hours">{C.hours}</option><option value="days">{C.days}</option><option value="weeks">{C.weeks}</option>
          </InteractiveSelect>
        </label>
      </div> : null}
      {loading ? <p role="status" className="text-sm text-muted-foreground">{C.loading}</p> : loadError ? <div role="status"><p className="text-sm">{loadError}</p><Button type="button" variant="outline" className="mt-2" onClick={event => { recovering.current = { focused: document.activeElement, dialog: event.currentTarget.closest('[role="dialog"]') }; onRetry?.() }}>{C.retry}</Button></div> : !valid ? <p role="status" className="text-sm">{C.invalid(maximum)}</p> : !supported ? <p role="status" className="text-sm text-muted-foreground">{C.unavailable}</p> : <p role="status" className="rounded-control bg-muted/50 p-4 text-sm leading-relaxed">{preview}</p>}
      {message ? <p role="status" className="text-sm">{message}</p> : null}
      {!sample && optionsKnown && valid && (!supported || upgradeRequired) ? <Button asChild variant="outline"><a href="/pricing">{SCAN_LIMIT_GATE.upgrade.secondaryCta}</a></Button> : null}
      {signInHref ? <Button asChild variant="outline"><a href={signInHref}>{C.signIn}</a></Button> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{C.cancel}</Button>
        <Button type="submit" variant="brand" disabled={!canSave}>{busy ? C.saving : sample ? C.updateSample : starting ? C.enable : C.save}</Button>
      </div>
    </form>
  </ResponsiveDepth>
}
