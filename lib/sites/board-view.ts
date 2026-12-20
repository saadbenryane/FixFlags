import type { SiteHomeView } from './site-home'
import { type SiteCardArea } from './card-areas'
import { siteTrendChecks, type MonitoringHistoryEntry } from './monitoring-history'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { outcomeFreshnessDisclosure } from './outcome-state'
import { BOARD_PREVIEW_COPY as B } from '@/lib/marketing/copy/board-preview'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { discoveryCoverageNote, SITE_DASHBOARD_COPY } from '@/lib/marketing/copy/site-dashboard'
import { UPTIME_COPY as U, uptimeFailureDetail } from '@/lib/marketing/copy/uptime'
import type { ToolItem, BoardSummaryItem } from './board-types'
import { siteRecordedCheckHref } from './workspace-location'

export function outcomeCardFreshness(outcome: SiteHomeView['outcomes'][number]): string {
  const when = outcome.lastVerifiedAt ? formatEvidenceTimestamp(outcome.lastVerifiedAt) : null
  if (!when) return SITE_ACTION_COPY.outcome.noVerification
  if (outcome.state === 'COULD_NOT_VERIFY') return SITE_ACTION_COPY.outcome.lastAttempted(when)
  if (outcome.state === 'STALE') {
    return `${SITE_ACTION_COPY.outcome.lastVerified(when)}. ${outcomeFreshnessDisclosure(outcome.state, outcome.staleAfterMinutes)}`
  }
  return SITE_ACTION_COPY.outcome.lastVerified(when)
}

function historyCoverage(item: MonitoringHistoryEntry) {
  if (item.status === 'FAILED' || item.executionState === 'FAILED' || item.completionState === 'FAILED') return 'failed'
  return item.executionState === 'COMPLETED' && item.completionState !== 'PARTIAL' ? 'complete' : 'incomplete'
}

function timelineCheckStatus(item: MonitoringHistoryEntry) {
  const state = historyCoverage(item)
  const complete = state === 'complete'
  const partial = item.executionState === 'COMPLETED' && item.completionState === 'PARTIAL'
  const coverage = state === 'failed' ? B.history.failed : complete ? B.complete : partial ? B.partial : B.incomplete
  // The targeted receipt can confirm a failure even if collection was partial.
  const confirmedFailure = item.afterFix && item.result === 'FLAG' && item.completionState === 'COMPLETED' && state !== 'failed'
  const result = !complete && item.result === 'CLEAR' ? 'COULD_NOT_VERIFY' : item.result
  const foundFlag = result === 'FLAG' || !item.afterFix && item.flagCount > 0
  return {
    title: item.afterFix ? B.history.afterFix : item.detailsPruned ? B.history.summary : coverage,
    coverageDetail: confirmedFailure && !complete ? B.history.partialCoverage : item.afterFix && !complete ? coverage : null,
    resultLabel: confirmedFailure ? B.history.stillOpen : foundFlag ? B.history.flagged : result === 'COULD_NOT_VERIFY' ? B.history.uncertain
      : result === 'CLEAR' ? item.afterFix ? B.history.recovered : B.history.clear : undefined,
    state: foundFlag ? 'attention' as const : !complete || result !== 'CLEAR' ? 'unknown' as const : 'healthy' as const,
    flagCount: item.scope === 'SITE' && item.flagCount > (item.flags?.length ?? 0) ? item.flagCount : undefined,
  }
}

export function projectTimelineCheck(item: MonitoringHistoryEntry, siteId: string) {
  const { coverageDetail, ...check } = timelineCheckStatus(item)
  return {
    ...check,
    id: item.id ?? item.checkedAt,
    detail: [item.trigger === 'SCHEDULED' ? B.history.scheduled : item.trigger === 'MANUAL' ? B.history.manual : item.trigger === 'OTHER' ? B.history.other : null,
      item.scope === 'SITE' ? B.history.site : item.scope === 'CATEGORY' ? item.targetLabel ?? B.history.unknown : item.scope === 'OUTCOMES' ? B.history.outcomes : item.scope === 'DIAGNOSTIC' ? B.history.diagnostic : item.scope === 'UNKNOWN' ? B.history.unknown : null,
      item.scope === 'CATEGORY' ? null : item.targetLabel, coverageDetail].filter(Boolean).join(', '),
    time: formatEvidenceTimestamp(item.checkedAt) ?? item.checkedAt,
    dateTime: item.checkedAt,
    coverageNote: [discoveryCoverageNote(item.discovery), item.detailsPruned && B.history.detailsPruned].filter(Boolean).join(' '),
    flags: (item.flags ?? []).map(flag => ({ ...flag, href: `/sites/${encodeURIComponent(siteId)}/flags/${encodeURIComponent(flag.id)}` })),
  }
}

export function projectSiteBoard(view: SiteHomeView, siteId: string, _signedIn: boolean, checking: boolean, selectedCard: SiteCardArea | null) {
  const selected = selectedCard ? view.cards.find((card) => card.id === selectedCard) ?? null : null
  const selectedFlags = selected ? view.flags.filter((flag) => flag.area === selected.id) : []
  const findingPages = new Set(selectedFlags.map((flag) => flag.pageUrl).filter(Boolean)).size
  const selectedRecommendations = selected ? (view.recommendations ?? []).filter((item) => item.area === selected.id) : []
  const cardsById = new Map(view.cards.map((card) => [card.id, card]))
  const visibleCategories = view.presentation.categories.filter((category) => {
    const card = cardsById.get(category.id)
    if (!card || category.id === 'uptime' && view.actions.ownership === 'owner') return false
    if (category.id === 'site' && !checking && category.state === 'healthy' && category.flagCount === 0 && !card.incompleteReason && view.counts.recordedPages > 0) return false
    return true
  })
  const confirmedOutcomes = view.outcomes.filter((outcome) => outcome.kind !== 'GENERIC' && outcome.bindings.some(binding => binding.required)).sort((left, right) => {
    const rank: Record<string, number> = { FLAG: 0, COULD_NOT_VERIFY: 1, STALE: 2, CLEAR: 3 }
    return rank[left.state] - rank[right.state]
  })
  const pagesNeedingAttention = new Set(view.flags.flatMap(flag => flag.affectedPaths.length ? flag.affectedPaths : [flag.pageUrl ?? view.site.url])).size
  // A complete clean result is good news; zero Flags from a partial check is not.
  const clean = !checking && view.presentation.result.state === 'clear'
  const quietState = clean ? 'healthy' as const : 'unknown' as const
  const { flags, result } = view.presentation
  const summaryItems: BoardSummaryItem[] = []
  if (flags.count > 0 || clean) {
    summaryItems.push({ id: 'flags', value: flags.count, interactive: flags.count > 0,
      label: checking ? SITE_ACTION_COPY.execution.flagsSoFar : B.flags(flags.count).replace(/^\d+ /, ''),
      state: flags.count > 0 ? 'attention' : quietState })
  } else if (!checking) {
    const value = !view.audit.id && result.state === 'could_not_verify' ? SITE_BOARD_COPY.notCheckedYet : result.label
    summaryItems.push({ id: 'flags', value, label: B.checkResult, interactive: false, format: 'status',
      state: result.state === 'flags' ? 'attention' : 'unknown' })
  }
  const recordedPageCount = view.counts.recordedPages
  if (recordedPageCount > 0) summaryItems.push({ id: 'pages', value: recordedPageCount, label: SITE_DASHBOARD_COPY.pageLabel(recordedPageCount),
    detail: pagesNeedingAttention ? SITE_DASHBOARD_COPY.pagesWithFlags(pagesNeedingAttention) : undefined, state: pagesNeedingAttention ? 'attention' : quietState })
  const technologies: ToolItem[] = (view.technology?.items ?? []).map(item => ({
    name: item.name,
    status: view.technology?.status === 'complete' ? 'Detected' : 'Detected in an incomplete check',
    state: view.technology?.status === 'complete' ? 'healthy' : 'attention',
  }))
  const trend = siteTrendChecks(view.monitoringTrend)
  const days = trend.map(item => item.checkedAt.slice(0, 10))
  const sameDay = new Set(days).size < days.length
  const monitoringPoints = trend.map(item => ({
    label: trendLabel(item.checkedAt, sameDay),
    flagCount: historyCoverage(item) === 'complete' && item.evidenceAt ? item.flagCount : null,
  }))
  const monitoringEvents = (view.monitoringHistory ?? []).map(item => {
    const event = projectTimelineCheck(item, siteId)
    return view.actions.ownership === 'owner' && item.id ? { ...event,
      evidenceHref: siteRecordedCheckHref(siteId, item.id), evidenceLabel: B.history.openRecordedCheck,
      evidenceAccessibleName: B.history.openRecordedCheckAt(event.time),
    } : event
  })
  const uptimeEvents = (view.uptimeEvents ?? []).flatMap(incident => [
    { id: `uptime-down-${incident.id}`, title: U.eventDown, detail: incident.targetUrl, time: formatEvidenceTimestamp(incident.confirmedAt) ?? incident.confirmedAt,
      dateTime: incident.confirmedAt, state: 'attention' as const, resultLabel: uptimeFailureDetail(incident),
      evidenceHref: `/sites/${siteId}#category-uptime`, evidenceLabel: U.details },
    ...(incident.recoveredAt ? [{ id: `uptime-recovered-${incident.id}`, title: U.eventRecovered, detail: incident.targetUrl,
      time: formatEvidenceTimestamp(incident.recoveredAt) ?? incident.recoveredAt, dateTime: incident.recoveredAt, state: 'healthy' as const,
      resultLabel: incident.recoveryStatusCode == null ? undefined : U.httpStatus(incident.recoveryStatusCode),
      evidenceHref: `/sites/${siteId}#category-uptime`, evidenceLabel: U.details }] : incident.supersededAt ? [{
      id: `uptime-superseded-${incident.id}`, title: U.targetChanged, detail: incident.targetUrl,
      time: formatEvidenceTimestamp(incident.supersededAt) ?? incident.supersededAt, dateTime: incident.supersededAt, state: 'unknown' as const,
      evidenceHref: `/sites/${siteId}#category-uptime`, evidenceLabel: U.details }] : []),
  ])
  const timelineEvents = [...monitoringEvents, ...uptimeEvents].sort((a, b) => Date.parse(b.dateTime) - Date.parse(a.dateTime))
  return { selected, selectedFlags, findingPages, selectedRecommendations, cardsById, visibleCategories,
    confirmedOutcomes, pagesNeedingAttention, summaryItems, technologies, monitoringPoints, timelineEvents }
}

function trendLabel(value: string, withTime: boolean) {
  const date = new Date(value)
  const parts = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC',
    hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? ''
  return `${part('month')} ${part('day')}${withTime ? `, ${part('hour')}:${part('minute')} ${part('dayPeriod')} UTC` : ''}`
}
