'use client'

import { InteractiveSelect } from '@/components/ui/interactive-controls'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Bell, ChevronDown, ClipboardCheck, Clock3, Globe, Route, Rocket, UserRound, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import type { Route as SiteRoute } from 'next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { SiteSettingsSection } from './SiteSettingsSection'
import { SiteActionFeedback } from './SiteActionFeedback'
import { SITE_SETTINGS_COPY as S } from '@/lib/marketing/copy/site-settings'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy-barrel'
import { MONITORING_COPY, MONITORING_SCHEDULE_COPY as M } from '@/lib/marketing/copy/monitoring'
import { ACCOUNT_CHECK_COPY as A } from '@/lib/marketing/copy/account-checks'
import type { AccountChecksView } from '@/lib/sites/accounts/contracts'
import type { OutcomeFixtureView } from '@/lib/sites/application/outcome-fixtures'
import { SafeFormFixtures } from './SafeFormFixtures'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { useSiteAction } from '@/hooks/useSiteAction'
import { executeSiteAction, SiteActionError } from '@/lib/sites/client-actions'
import { siteCheckAddressSchema, siteJourneyFocusSchema, siteNameSchema, type ObservedJourneyFocus, type ObservedSiteName, type SiteJourneyFocus } from '@/lib/sites/settings-contract'
import styles from './SiteSettingsPanels.module.css'
import type { SiteOutcomeView } from '@/lib/sites/outcomes'
import { outcomeCardFreshness } from '@/lib/sites/board-view'
import { outcomeStatusLabel, UNASSESSED_OUTCOME_SUMMARY } from '@/lib/sites/outcome-state'
import { useOutcomeState } from '@/hooks/useOutcomeState'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'

export type NotificationLevel = 'FLAGS' | 'CRITICAL_ONLY' | 'OFF'

function PanelHeading({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return <div className={styles.heading}><span className={styles.icon}><Icon size={18} aria-hidden /></span><div><h2>{title}</h2><p>{description}</p></div></div>
}

export function SiteIdentitySettingsPanel({ siteId, name, observation, onRefresh }: {
  siteId: string; name: string; observation?: ObservedSiteName; onRefresh: () => Promise<unknown>
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const { busy, message, error, submit, clearFeedback } = useSiteAction({ namespace: `site:${siteId}:name` })
  const candidate = siteNameSchema.safeParse(draft ?? name)
  const observedAt = formatEvidenceTimestamp(observation?.observedAt)

  async function save(siteName: string) {
    const result = await submit(async signal => {
      const saved = await executeSiteAction(`/api/sites/${siteId}/settings`, {
        signal, method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteName }),
      }, 'settings')
      if (saved.siteName !== siteName) throw new SiteActionError(S.identity.unconfirmed)
      return saved
    }, () => S.identity.saved, onRefresh)
    if (result.kind === 'saved') setDraft(null)
    if (result.kind === 'saved_refresh_pending') setDraft(siteName)
  }

  return <SiteSettingsSection id="website">
    <PanelHeading icon={Globe} title={S.identity.title} description={S.identity.body} />
    <form aria-busy={busy} onSubmit={event => {
      event.preventDefault()
      if (candidate.success && candidate.data !== name) void save(candidate.data)
    }}>
      <div className={styles.field}>
        <label htmlFor={id}>{S.identity.label}</label>
        <Input id={id} value={draft ?? name} required maxLength={120} disabled={busy} dir="auto" onChange={event => {
          clearFeedback()
          setDraft(event.target.value)
        }} />
      </div>
      <div className={styles.actions}><Button type="submit" variant="outline" disabled={busy || !candidate.success || candidate.data === name}>{S.identity.save}</Button></div>
      {observation && observedAt ? <div className={styles.note}>
        <p>{S.identity.observed(observedAt)} <bdi className="break-words font-medium">{observation.name}</bdi></p>
        <Button type="button" variant="ghost" className="mt-1" disabled={busy} onClick={() => void save(observation.name)}>{S.identity.useSuggestion}</Button>
      </div> : null}
      <SiteActionFeedback message={message} error={error} siteId={siteId} />
    </form>
  </SiteSettingsSection>
}

export function SiteCheckAddressForm({ siteId, address, onRefresh }: { siteId: string; address: string; onRefresh: () => Promise<unknown> }) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const { busy, message, error, submit, clearFeedback } = useSiteAction({ namespace: `site:${siteId}:check-address` })
  const candidate = siteCheckAddressSchema.safeParse(draft ?? address)
  const changed = candidate.success && candidate.data !== siteCheckAddressSchema.safeParse(address).data
  const invalid = draft !== null && !candidate.success
  const copy = S.checkAddress

  return <form aria-busy={busy} onSubmit={async event => {
    event.preventDefault()
    if (!candidate.success || !changed) return
    const checkAddress = candidate.data
    const result = await submit(async signal => {
      const saved = await executeSiteAction(`/api/sites/${siteId}/settings`, {
        signal, method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checkAddress }),
      }, 'settings')
      if (saved.checkAddress !== checkAddress) throw new SiteActionError(copy.unconfirmed)
      return saved
    }, () => copy.saved, onRefresh)
    if (result.kind === 'saved') setDraft(null)
    if (result.kind === 'saved_refresh_pending') setDraft(checkAddress)
  }}>
    <div className={styles.field}>
      <label htmlFor={id}>{copy.label}</label>
      <Input id={id} value={draft ?? address} inputMode="url" autoCapitalize="none" spellCheck={false} dir="ltr" required maxLength={2048}
        aria-describedby={`${id}-hint`} aria-invalid={invalid || undefined} disabled={busy} onChange={event => {
          clearFeedback()
          setDraft(event.target.value)
        }} />
      <p id={`${id}-hint`} className={styles.saveHint}>{invalid ? copy.invalid : copy.hint}</p>
    </div>
    <div className={styles.actions}><Button type="submit" variant="outline" disabled={busy || !changed}>{copy.save}</Button></div>
    <SiteActionFeedback message={message} error={error} siteId={siteId} />
  </form>
}

export function SiteMonitoringSettingsPanel({ label, paused, scheduled, attention = false, pendingCadence, nextCheck, reviewRetry, lastCheck, lastError, busy = false, onEdit, onPause, addressForm, coverage, notice, editor }: {
  label: string; paused: boolean; scheduled: boolean; attention?: boolean; nextCheck?: string | null; reviewRetry?: string | null; lastCheck?: string | null;
  pendingCadence?: string | null;
  lastError?: string | null; busy?: boolean; onEdit: () => void; onPause: (paused: boolean) => void;
  addressForm?: ReactNode; coverage?: ReactNode; notice?: ReactNode; editor?: ReactNode;
}) {
  return <SiteSettingsSection id="watch" tabIndex={-1}>
    <PanelHeading icon={Clock3} title={S.monitoring} description={S.monitoringBody} />
    <div className={styles.schedule}><span className={styles.scheduleLabel} role="status"><i data-active={scheduled && !paused && !attention && !pendingCadence} data-attention={attention && !paused} aria-hidden /><span className="sr-only">{S.monitoring}. </span>{paused ? S.paused : label}</span>
      <div className={styles.actions}><Button variant="outline" disabled={busy} onClick={onEdit}>{scheduled ? M.edit : SITE_BOARD_COPY.watchSetup}</Button>
        {scheduled ? <Button variant="ghost" disabled={busy} onClick={() => onPause(!paused)}>{paused ? S.resume : S.pause}</Button> : null}</div>
    </div>
    {((pendingCadence || nextCheck || reviewRetry) && !paused) || lastCheck ? <dl className={styles.facts}>
      {pendingCadence && !paused ? <div><dt>{M.frequency}</dt><dd>{pendingCadence}</dd></div> : null}
      {nextCheck && !paused ? <div><dt>{reviewRetry ? M.priorityCheck : S.next}</dt><dd>{nextCheck}</dd></div> : null}
      {reviewRetry && !paused ? <div><dt>{M.fullReviewRetry}</dt><dd>{reviewRetry}</dd></div> : null}
      {lastCheck ? <div><dt>{S.last}</dt><dd>{lastCheck}</dd></div> : null}
    </dl> : null}
    {lastError ? <p className={styles.note}>{lastError}</p> : null}
    {notice}{editor}{addressForm}{coverage}
    {/* The fine print comes after the controls it explains. */}
    <details className={styles.details}><summary>{S.monitoringDetails}<ChevronDown size={14} aria-hidden /></summary><p>{S.monitoringScope}</p></details>
  </SiteSettingsSection>
}

export function SiteMonitoringCoverage({ siteId, checks }: { siteId: string; checks: SiteOutcomeView[] }) {
  const headingId = useId()
  return <section className="space-y-2" aria-labelledby={headingId}>
    <h3 id={headingId} className="text-sm font-semibold">{S.priorityChecks}</h3>
    {checks.length ? <ul className="space-y-2">{checks.map(check => <MonitoringCoverageRow key={check.id} siteId={siteId} check={check} />)}</ul>
      : <p className={styles.note}>{S.priorityChecksEmpty}</p>}
  </section>
}

function MonitoringCoverageRow({ siteId, check }: { siteId: string; check: SiteOutcomeView }) {
  const state = useOutcomeState(check.state, check.validUntil, check.running)
  return <li className="flex flex-wrap items-center justify-between gap-x-3 rounded-control bg-muted/30 px-3">
    <Link href={`/sites/${encodeURIComponent(siteId)}/outcomes/${encodeURIComponent(check.id)}` as SiteRoute} className="inline-flex min-h-11 items-center text-sm font-medium [overflow-wrap:anywhere] hover:underline">
      {check.name}
    </Link>
    <div className="py-2 text-xs text-muted-foreground">
      <p role="status">{check.running ? SITE_ACTION_COPY.outcome.verifying
        : check.summary === UNASSESSED_OUTCOME_SUMMARY ? MONITORING_COPY.notRun : outcomeStatusLabel(state)}</p>
      {check.lastVerifiedAt ? <p>{outcomeCardFreshness({ ...check, state })}</p> : null}
    </div>
  </li>
}

export function SiteNotificationSettingsPanel({ level, recovery, busy = false, onChange }: {
  level: NotificationLevel | null; recovery: boolean | null; busy?: boolean;
  onChange: (level: NotificationLevel, recovery: boolean) => void;
}) {
  const id = useId()
  return <SiteSettingsSection id="notifications">
    <PanelHeading icon={Bell} title={S.notifications} description={S.notificationsBody} />
    {level == null || recovery == null ? <p className={styles.note}>{SITE_BOARD_COPY.notificationsUnavailable}</p> : <>
      <div className={styles.field}><label htmlFor={id}>{S.emailMe}</label><InteractiveSelect id={id} value={level} disabled={busy} onChange={event => onChange(event.target.value as NotificationLevel, recovery)}>
        <option value="FLAGS">{S.levels.FLAGS}</option><option value="CRITICAL_ONLY">{S.levels.CRITICAL_ONLY}</option><option value="OFF">{S.levels.OFF}</option>
      </InteractiveSelect></div>
      <label className={styles.toggle}><input type="checkbox" className="size-4 accent-primary" checked={recovery} disabled={busy || level === 'OFF'} onChange={event => onChange(level, event.currentTarget.checked)} /><span>{S.recovery}</span></label>
      <p className={styles.saveHint}>{level === 'OFF' ? S.recoveryDisabled : S.automaticSave}</p>
    </>}
    <details className={styles.details}><summary>{S.notificationDetails}<ChevronDown size={14} aria-hidden /></summary><p>{S.notificationPolicy}</p></details>
  </SiteSettingsSection>
}

export function SiteJourneySettingsPanel({ focus, observation, busy, onChange }: {
  focus: SiteJourneyFocus | null; observation?: ObservedJourneyFocus;
  busy: boolean; onChange: (focus: SiteJourneyFocus | null) => void;
}) {
  const id = useId()
  const observedAt = formatEvidenceTimestamp(observation?.observedAt)
  const observationLabel = !focus && observation && observedAt ? S.journey.observed[observation.focus](observedAt) : null
  return <SiteSettingsSection id="customer-journey">
    <PanelHeading icon={Route} title={S.journey.title} description={S.journey.body} />
    <div className={styles.field}>
      <label htmlFor={id}>{S.journey.label}</label>
      <InteractiveSelect id={id} aria-describedby={observationLabel ? `${id}-evidence` : undefined} value={focus ?? ''} disabled={busy} onChange={({ target }) => {
        if (!target.value) return onChange(null)
        const parsed = siteJourneyFocusSchema.safeParse(target.value)
        if (parsed.success) onChange(parsed.data)
      }}>
        <option value="">{S.journey.automatic}</option>
        {siteJourneyFocusSchema.options.map(value => <option key={value} value={value}>{S.journey.options[value]}</option>)}
      </InteractiveSelect>
    </div>
    {observationLabel ? <p id={`${id}-evidence`} className={styles.note}>{observationLabel}</p> : null}
    <p className={styles.saveHint}>{S.automaticSave}</p>
  </SiteSettingsSection>
}

export function SiteAccountChecksPanel({ initial, enabled, busy = false, onToggle, onRequest, feedback }: {
  initial?: AccountChecksView; enabled: boolean; busy?: boolean; onToggle: (enabled: boolean) => void;
  onRequest: (mode: 'retest' | 'cleanup') => void; feedback?: ReactNode;
}) {
  return <SiteSettingsSection id="account-checks">
    <PanelHeading icon={UserRound} title={A.title} description={A.body} />
    <label className={styles.toggle}><Checkbox role="switch" checked={enabled} disabled={busy || !initial?.eligible} onCheckedChange={checked => onToggle(checked === true)} /><span>{A.enabled}</span></label>
    <details className={styles.details}><summary>{S.accountDetails}<ChevronDown size={14} aria-hidden /></summary><p>{A.email} {A.retention}</p></details>
    {initial?.reason ? <p className={styles.note}>{initial.reason}</p> : null}
    {initial?.accounts.length ? <dl className={styles.facts}>{initial.accounts.map(account => <div key={account.purpose}>
      <dt>{account.purpose === 'retained' ? A.retained : A.disposable}</dt><dd>{account.email}</dd><dd>{A.accountStates[account.state]}</dd>
    </div>)}</dl> : null}
    {initial?.results.length ? <ul className={styles.results}>{initial.results.map(item => <li key={item.kind + item.pageUrl}>
      <strong>{A.kinds[item.kind]}</strong><span data-state={item.state}>{A.states[item.state]}</span><p>{item.detail}</p><time dateTime={item.checkedAt}>{formatEvidenceTimestamp(item.checkedAt)}</time>
    </li>)}</ul> : <p className={styles.note}>{A.none}</p>}
    <div className={styles.actions}><Button variant="outline" disabled={busy || !enabled || !initial?.ready || !initial.eligible} onClick={() => onRequest('retest')}>{A.retest}</Button>
      <Button variant="ghost" disabled={busy || !initial?.canCleanup} onClick={() => onRequest('cleanup')}>{A.cleanup}</Button></div>
    {initial?.cleanupUnavailableReason ? <p className={styles.note}>{initial.cleanupUnavailableReason}</p> : null}
    {feedback}
  </SiteSettingsSection>
}

export function SiteRemovalSettingsPanel({ busy = false, onRemove }: { busy?: boolean; onRemove?: () => void }) {
  return <section className={styles.removal}><div><h2>{S.remove}</h2><p>{S.removeBody}</p></div><Button variant="destructive" disabled={busy || !onRemove} onClick={onRemove}>{S.remove}</Button></section>
}

/** The deploy hook needs a key with Run checks permission; nothing else in the app links to keys. */
export function SiteDeployChecksPanel() {
  return <SiteSettingsSection id="deploy-checks">
    <PanelHeading icon={Rocket} title={S.deploy.title} description={S.deploy.body} />
    <div className={styles.actions}>
      <Button asChild variant="outline"><Link href="/settings/api-keys">{S.deploy.keys}</Link></Button>
      <Button asChild variant="ghost"><Link href="/docs/site-care#check-after-every-deploy">{S.deploy.guide}</Link></Button>
    </div>
  </SiteSettingsSection>
}

/** Signup verification with a synthetic, reversible test account the owner authorizes. */
export function SiteSignupSetupPanel({ siteId, fixtures }: { siteId: string; fixtures: OutcomeFixtureView[] }) {
  return <SiteSettingsSection id="signup-setup">
    <PanelHeading icon={ClipboardCheck} title={S.signupSetup} description={S.signupBody} />
    <SafeFormFixtures siteId={siteId} initial={fixtures} />
  </SiteSettingsSection>
}

export function SiteAdvancedSettings({ children }: { children: ReactNode }) {
  const disclosure = useRef<HTMLDetailsElement>(null)
  const [visited, setVisited] = useState(false)
  const [destination, setDestination] = useState<{ id: string } | null>(null)
  useEffect(() => {
    const reveal = (hash: string) => {
      if (!['#deploy-checks', '#signup-setup', '#account-checks', '#scan-access', '#research'].includes(hash) || !disclosure.current) return
      setVisited(true)
      setDestination({ id: hash.slice(1) })
      disclosure.current.open = true
    }
    const fromLocation = () => reveal(window.location.hash)
    const fromLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target && anchor.target !== '_self' || anchor.hasAttribute('download')) return
      const next = new URL(anchor.href, window.location.href)
      if (next.origin === window.location.origin && next.pathname === window.location.pathname && next.search === window.location.search) reveal(next.hash)
    }
    fromLocation()
    window.addEventListener('hashchange', fromLocation)
    document.addEventListener('click', fromLink, true)
    return () => { window.removeEventListener('hashchange', fromLocation); document.removeEventListener('click', fromLink, true) }
  }, [])
  useLayoutEffect(() => {
    if (!visited || !destination) return
    const target = disclosure.current?.querySelector<HTMLElement>(`#${destination.id}`)
    if (!target) return
    const frame = requestAnimationFrame(() => { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'start' }) })
    return () => cancelAnimationFrame(frame)
  }, [visited, destination])
  return <details ref={disclosure} className={styles.advanced} onToggle={event => { if (event.currentTarget.open) setVisited(true) }}><summary><span><strong>{S.advanced}</strong><span>{S.advancedBody}</span></span><ChevronDown size={16} aria-hidden /></summary>{visited ? <div>{children}</div> : null}</details>
}
