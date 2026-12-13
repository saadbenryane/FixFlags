'use client'

import { SiteAccountChecksControls } from './SiteAccountChecksControls'
import { SiteAdvancedSettings, SiteCheckAddressForm, SiteIdentitySettingsPanel, SiteJourneySettingsPanel, SiteMonitoringCoverage, SiteMonitoringSettingsPanel, SiteNotificationSettingsPanel, SiteRemovalSettingsPanel, type NotificationLevel } from './SiteSettingsPanels'
import { useEffect, useState, useRef, type ReactNode } from 'react'
import { SiteRemovalDialog } from './SiteRemovalDialog'
import { ACCOUNT_CHECK_COPY as A } from '@/lib/marketing/copy/account-checks'
import type { AccountChecksView } from '@/lib/sites/accounts/contracts'
import { MONITORING_COPY as M } from '@/lib/marketing/copy/monitoring'
import { SiteMonitoringSchedule } from './SiteMonitoringSchedule'
import Link from 'next/link'
import type { Route } from 'next'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Callout } from '@/components/ui/callout'
import { WATCH_ALERT_DELIVERY } from '@/lib/marketing/copy-barrel'
import type { SiteHomeView } from '@/lib/sites/application/queries'
import { formatAlertDate, siteWatchAlertNotice } from '@/lib/sites/watch-alert-notice'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { executeSiteAction, SiteActionError } from '@/lib/sites/client-actions'
import { SITE_ACTION_COPY as C } from '@/lib/marketing/copy/site-actions'
import { useSiteAction } from '@/hooks/useSiteAction'
import { SiteActionFeedback } from './SiteActionFeedback'
import { SITE_SETTINGS_COPY } from '@/lib/marketing/copy/site-settings'
import type { SiteJourneyFocus } from '@/lib/sites/settings-contract'
import { scheduleFromWatch, scheduleLabel } from '@/lib/sites/monitoring-schedule'
import { watchFirstCheckPending } from '@/lib/sites/watch-state'

export function SiteSettingsControls({
  siteId,
  websiteName,
  websiteAddress,
  watch,
  priorityChecks,
  initial,
  onRefresh,
  children,
}: {
  siteId: string
  websiteName?: string
  websiteAddress?: string
  watch: SiteHomeView['watch']
  priorityChecks?: SiteHomeView['outcomes']
  initial: SiteHomeView['settings']
  onRefresh: () => Promise<unknown>
  children?: ReactNode
}) {
  const router = useRouter()
  const level: NotificationLevel | null = initial.notificationLevel
  const recovery = initial.notifyOnRecovery
  const { busy, message, error, submit, clearFeedback, requestKey, completeIntent } = useSiteAction({ namespace: `site:${siteId}:settings` })
  const [removalOpen, setRemovalOpen] = useState(false)
  const removalOpener = useRef<HTMLElement | null>(null)
  const paused = watch.state === 'paused'
  const needsAttention = watch.state === 'delayed' || watch.state === 'quota'
  const firstCheckPending = watchFirstCheckPending(watch.state, watch.lastRunAt)
  useEffect(() => {
    const hash = window.location.hash
    if (hash === '#connections' || hash.startsWith('#connection-')) router.replace(`/sites/${siteId}?view=integrations${hash}`)
  }, [router, siteId])
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const alertNotice = watch.alert ? siteWatchAlertNotice(watch.alert) : null
  async function saveNotifications(nextLevel = level, nextRecovery = recovery) {
    if (!nextLevel || nextRecovery == null) return
    const changes = {
      ...(nextLevel !== level ? { notificationLevel: nextLevel } : {}),
      ...(nextRecovery !== recovery ? { notifyOnRecovery: nextRecovery } : {}),
    }
    if (!Object.keys(changes).length) return
    await submit(signal => executeSiteAction(`/api/sites/${siteId}/settings`, {
      signal,
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(changes),
    }, 'settings'), () => C.settings.notificationsSaved, onRefresh)
  }

  async function saveJourneyFocus(journeyFocus: SiteJourneyFocus | null) {
    if (journeyFocus === initial.journeyFocus) return
    await submit(async signal => {
      const saved = await executeSiteAction(`/api/sites/${siteId}/settings`, {
        signal, method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ journeyFocus }),
      }, 'settings')
      if (saved.journeyFocus !== journeyFocus) throw new SiteActionError(SITE_SETTINGS_COPY.journey.unconfirmed)
      return saved
    }, () => SITE_SETTINGS_COPY.journey.saved, onRefresh)
  }

  async function setMonitoringPaused(value: boolean) {
    await submit(signal => executeSiteAction(`/api/sites/${siteId}/watch`, { signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: value ? 'pause' : 'resume' }) }, 'acknowledgement'),
      () => value ? C.settings.monitoringPaused : C.settings.monitoringResumed, onRefresh)
  }

  async function cleanupAccounts() {
    await submit(signal => executeSiteAction(`/api/sites/${siteId}/account-checks`, {
      signal,
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey('cleanup') },
      body: JSON.stringify({ action: 'cleanup' }),
    }, 'run'), () => { completeIntent('cleanup'); return A.requested }, onRefresh)
  }
  async function removeSite(remaining: AccountChecksView['accounts']) {
    const result = await submit(signal => executeSiteAction(`/api/sites/${siteId}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(remaining.length ? { acknowledgeRemainingAccounts: true,
        remainingAccounts: remaining.map(({ email, state }) => ({ email, state })) } : {}),
    }, 'acknowledgement'), () => { router.push('/dashboard'); return null })
    if (result.kind === 'refused') {
      // The Site resource exposes refresh failure while retaining its dated view.
      await onRefresh().catch(() => undefined)
    }
  }

  return (
    <div className="flex w-full max-w-3xl flex-col gap-4">
      {websiteName !== undefined ? <SiteIdentitySettingsPanel siteId={siteId} name={websiteName} observation={initial.observedSiteName} onRefresh={onRefresh} /> : null}
      {watch.eligible === false && websiteAddress ? <section className="space-y-3 rounded-card bg-muted/50 p-5">
        <SiteCheckAddressForm siteId={siteId} address={websiteAddress} onRefresh={onRefresh} />
      </section> : null}
      {watch.eligible === false ? <section id="watch" className="space-y-3 rounded-card bg-muted/50 p-5">
        <h2 className="font-semibold">{M.paidTitle}</h2>
        <p className="text-sm text-muted-foreground">{M.paidBody}</p>
        <Button asChild variant="outline"><Link href="/waitlist/pro">{M.paidLink}</Link></Button>
        {watch.interval && !watch.nextRunAt && !paused ? <>
          <p className="text-sm">{M.savedSchedule}</p>
          <Button variant="ghost" disabled={busy} onClick={() => void setMonitoringPaused(true)}>{M.pauseSaved}</Button></> : null}
      </section> : <SiteMonitoringSettingsPanel label={watch.label} paused={paused} scheduled={Boolean(watch.interval)}
        attention={needsAttention}
        pendingCadence={firstCheckPending ? scheduleLabel(scheduleFromWatch(watch.interval, watch.everyMinutes)) : null}
        nextCheck={firstCheckPending ? null : formatEvidenceTimestamp(watch.reviewRecovery ? watch.reviewRecovery.priorityCheckAt : watch.nextRunAt)}
        reviewRetry={formatEvidenceTimestamp(watch.reviewRecovery?.retryAt)}
        lastCheck={watch.lastRunAt ? formatEvidenceTimestamp(watch.lastRunAt) : null}
        lastError={needsAttention ? watch.lastError : null} busy={busy} onEdit={() => setScheduleOpen(true)} onPause={value => void setMonitoringPaused(value)}
        addressForm={websiteAddress ? <SiteCheckAddressForm siteId={siteId} address={websiteAddress} onRefresh={onRefresh} /> : null}
        coverage={priorityChecks ? <SiteMonitoringCoverage siteId={siteId} checks={priorityChecks} /> : null}
        notice={alertNotice ? <div className="mt-3"><Callout variant="warning">
          <p className="font-medium">{alertNotice.title}</p><p className="mt-1">{WATCH_ALERT_DELIVERY.undeliveredBody(formatAlertDate(alertNotice.at), watch.covered)}</p>
          <Button asChild size="sm" variant="outline" className="mt-2"><Link href={alertNotice.actionHref as Route}>{alertNotice.actionLabel}</Link></Button>
        </Callout></div> : null}
        editor={scheduleOpen ? <SiteMonitoringSchedule siteId={siteId} interval={watch.interval} everyMinutes={watch.everyMinutes} onClose={() => setScheduleOpen(false)} onRefresh={onRefresh} /> : null}
      />}
      {watch.eligible !== false ? <SiteNotificationSettingsPanel level={level} recovery={recovery} busy={busy} onChange={(nextLevel, nextRecovery) => void saveNotifications(nextLevel, nextRecovery)} /> : null}
      {initial.journeyFocus !== undefined
        ? <SiteJourneySettingsPanel focus={initial.journeyFocus} observation={initial.observedJourneyFocus}
          busy={busy} onChange={focus => void saveJourneyFocus(focus)} /> : null}

      {busy ? <p role="status" className="text-sm">{C.settings.saving}</p> : null}
      {!removalOpen ? <SiteActionFeedback message={message} error={error} siteId={siteId} /> : null}
      <SiteAdvancedSettings><SiteAccountChecksControls siteId={siteId} initial={initial.accountChecks} onRefresh={onRefresh} />
      {children}</SiteAdvancedSettings>
      <SiteRemovalSettingsPanel busy={busy} onRemove={() => { clearFeedback(); removalOpener.current = document.activeElement as HTMLElement; setRemovalOpen(true) }} />
      <SiteRemovalDialog open={removalOpen} onOpenChange={setRemovalOpen} accounts={initial.accountChecks} busy={busy}
        feedback={<SiteActionFeedback message={message} error={error} siteId={siteId} />}
        onCleanup={() => void cleanupAccounts()} onRemove={remaining => void removeSite(remaining)}
        onCloseAutoFocus={event => { event.preventDefault(); removalOpener.current?.focus() }} />
    </div>
  )
}
