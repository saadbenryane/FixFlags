import { monitoringAccessSummary } from '@/lib/analytics/monitoring-access'
import { providerBudgetConfiguration } from '@/lib/billing/provider-budget'
import { requireAdminPage } from '@/lib/auth/require-admin-page'
import Link from 'next/link'
import { prisma } from '@/lib/db'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Container } from '@/components/ui/container'
import { PageHeader } from '@/components/layout/PageHeader'
import { SectionTitle } from '@/components/ui/typography'
import { StatValue } from '@/components/admin/StatValue'
import { MetricCard } from '@/components/admin/MetricCard'
import { startOf } from '@/lib/admin/date-ranges'
import { PLAN_DEFINITIONS } from '@/lib/billing/plans'
import { subscriptionMetrics } from '@/lib/analytics/subscription-metrics'
import {
  calculateImprovementValueMetrics,
  type DurationDistribution,
} from '@/lib/analytics/improvement-value-metrics'
import { SITE_LIFECYCLE_EVENTS } from '@/lib/analytics/site-events'
import { loadSiteFirstValueFunnel } from '@/lib/analytics/site-first-value-funnel'
import { proCohort } from '@/lib/analytics/pro-cohort'
import { projectedMonitoringCost } from '@/lib/analytics/monitoring-offer'
import { loadWatchLaunchReadiness } from '@/lib/analytics/watch-launch-readiness'
import { loadWeeklyScoreboard, type ScoreboardStage } from '@/lib/analytics/weekly-scoreboard'
import { loadCheckCostSummary, type CheckCostGap, type CostDistribution } from '@/lib/analytics/check-cost'
import { loadPageWatchActivation } from '@/lib/analytics/page-watch-activation'
import { ADMIN_COPY } from '@/lib/marketing/copy/admin'

function planPriceUsd(plan: keyof typeof PLAN_DEFINITIONS): number {
  return Number(PLAN_DEFINITIONS[plan].price.replace(/[^0-9.]/g, '')) || 0
}

function formatDuration(value: DurationDistribution): string {
  return value === null ? 'N/A' : `${value.medianHours.toFixed(1)}h median`
}

function durationDetail(value: DurationDistribution) {
  return value === null ? undefined : (
    <span className="text-xs text-muted-foreground">
      n={value.n} · p75 {value.p75Hours.toFixed(1)}h · p90 {value.p90Hours.toFixed(1)}h
    </span>
  )
}

const REJECTION_LABELS = {
  WRONG: 'Wrong',
  ALREADY_KNOWN: 'Already known',
  LOW_IMPACT: 'Low impact',
  POOR_TIMING: 'Poor timing',
  TOO_COSTLY: 'Too costly',
  WEAK_RECOMMENDATION: 'Weak recommendation',
  MISUNDERSTOOD_PRODUCT_CONTEXT: 'Misunderstood Product context',
} as const

const WATCH_GATE_LABELS = {
  sample: 'Observation sample',
  terminalCompletion: 'Completed requests and executions',
  noLostRuns: 'No lost runs or assessments',
  notificationRecords: 'Notification records',
  providerAcceptance: 'Email provider acceptance',
  quietClear: 'Quiet Clear results',
  flagDeduplication: 'Flag deduplication',
  economics: 'Estimated cost of daily checks',
} as const

const COST_ROWS = [
  ['Anonymous first check', 'anonymousFirstCheck'], ['Watch site review', 'watchSiteCheck'], ['Watch outcome check', 'watchOutcomeCheck'],
  ['Other Watch check', 'watchOtherCheck'], ['Other check', 'otherCheck'], ['Per Site with owned checks', 'perActiveSite'],
  ['Validation and operator checks', 'internalCheck'],
] as const

const usd = (value: number | null) => (value === null ? 'N/A' : '$' + value.toFixed(3))
const pageWatchCopy = ADMIN_COPY.analytics.pageWatchActivation
const checkCostGapCopy = ADMIN_COPY.analytics.checkCostGaps

function costValue(cost: CostDistribution) {
  return cost.medianUsd === null ? 'N/A' : usd(cost.medianUsd) + ' median'
}

function costDetail(cost: CostDistribution) {
  return 'p90 ' + usd(cost.p90Usd) + ' · n=' + cost.count + (cost.missing ? ' · ' + cost.missing + ' without an estimate' : '')
}

function CheckCostGaps({ gaps }: { gaps: Partial<Record<CheckCostGap, number>> }) {
  return <details className="text-xs text-muted-foreground">
    <summary className="cursor-pointer font-medium text-foreground">{checkCostGapCopy.summary}</summary>
    <dl className="mt-2 space-y-1">
      {(Object.keys(checkCostGapCopy.labels) as CheckCostGap[]).map(gap => gaps[gap] ? (
        <div key={gap} className="flex justify-between gap-3">
          <dt>{checkCostGapCopy.labels[gap]}</dt>
          <dd className="tabular-nums">{gaps[gap]?.toLocaleString()}</dd>
        </div>
      ) : null)}
    </dl>
    <p className="mt-2">{checkCostGapCopy.description}</p>
  </details>
}

function WatchCoverageGroup<Key extends string>({ copy, counts }: {
  copy: { title: string; description: string; labels: Record<Key, string> }
  counts: Record<NoInfer<Key>, number>
}) {
  return <section className="space-y-2">
    <h3 className="text-sm font-medium">{copy.title}</h3>
    <p className="text-sm text-muted-foreground">{copy.description}</p>
    <dl className="grid gap-3 text-sm sm:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
      {(Object.keys(copy.labels) as Key[]).map(key => (
        <div key={key} className="space-y-1">
          <dt className="text-muted-foreground">{copy.labels[key]}</dt>
          <dd className="font-medium tabular-nums">{counts[key].toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  </section>
}

const SCOREBOARD_COLUMNS: [ScoreboardStage, string][] = [
  ['checks', 'First checks'],
  ['claimed', 'Sites claimed'],
  ['fixHandoffs', 'Fixes copied'],
  ['rechecks', 'Rechecks'],
  ['verifiedFixes', 'Verified fixes'],
  ['watchEnabled', 'Watch turned on'],
]

export default async function AdminAnalyticsPage() {
  await requireAdminPage()
  const todayStart = startOf(0)
  const weekAgo = startOf(7)
  const monthAgo = startOf(30)

  const [
    totalUsers,
    usersWeek,
    usersMonth,
    usersWithAudits,
    usersWithCompletedAudits,
    paidUsers,
    paidUsersWeek,
    paidUsersMonth,
    auditsToday,
    auditsWeek,
    auditsMonth,
    anonUnlinkedLeads,
    improvementValueRows,
    schedules,
    activeProductCount,
    watchLaunchReadiness,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: weekAgo } } }),
    prisma.user.count({ where: { createdAt: { gte: monthAgo } } }),
    prisma.user.count({ where: { audits: { some: {} } } }),
    prisma.user.count({ where: { audits: { some: { status: 'COMPLETED' } } } }),
    prisma.user.count({ where: { lifecycleStatus: 'ACTIVE', subscriptionStatus: 'ACTIVE', plan: { not: 'FREE' } } }),
    prisma.user.count({ where: { lifecycleStatus: 'ACTIVE', subscriptionStatus: 'ACTIVE', plan: { not: 'FREE' }, createdAt: { gte: weekAgo } } }),
    prisma.user.count({ where: { lifecycleStatus: 'ACTIVE', subscriptionStatus: 'ACTIVE', plan: { not: 'FREE' }, createdAt: { gte: monthAgo } } }),
    prisma.audit.count({ where: { createdAt: { gte: todayStart } } }),
    prisma.audit.count({ where: { createdAt: { gte: weekAgo } } }),
    prisma.audit.count({ where: { createdAt: { gte: monthAgo } } }),
    prisma.lead.count({ where: { linkedUserId: null } }),
    prisma.improvementCycle.findMany({
      where: { createdAt: { gte: monthAgo } },
      select: {
        id: true,
        projectId: true,
        createdAt: true,
        project: { select: { createdAt: true } },
        occurrence: { select: { flag: { select: { createdAt: true } } } },
        sourceAudit: {
          select: {
            id: true,
            createdAt: true,
            runCost: { select: { estimatedCostUsd: true } },
            monitoringAudits: {
              select: {
                id: true,
                runCost: { select: { estimatedCostUsd: true } },
              },
            },
          },
        },
        events: {
          orderBy: { occurredAt: 'asc' },
          select: {
            type: true,
            occurredAt: true,
            outcome: true,
            rejectionReason: true,
            attempt: {
              select: {
                verificationAudit: {
                  select: {
                    id: true,
                    completedAt: true,
                    runCost: { select: { estimatedCostUsd: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    monitoringAccessSummary(new Date()),
    prisma.project.count({
      where: {
        audits: { some: { status: 'COMPLETED', completedAt: { gte: monthAgo } } },
      },
    }),
    loadWatchLaunchReadiness(),
  ])

  const [
    activePaidUsers,
    subscriptionTransitions,
    firstSubscriptionEvent,
    completedAuditsMonth,
    trafficSources,
    siteLifecycleCounts,
    firstValueFunnel,
    weeklyScoreboard,
    checkCosts,
    pageWatchActivation,
  ] = await Promise.all([
    prisma.user.findMany({
      where: { plan: { not: 'FREE' }, subscriptionStatus: 'ACTIVE', lifecycleStatus: 'ACTIVE' },
      select: { plan: true },
    }),
    prisma.subscriptionLifecycleEvent.findMany({
      where: { occurredAt: { gte: monthAgo } },
      select: {
        userId: true,
        previousPlan: true,
        plan: true,
        occurredAt: true,
      },
      orderBy: { occurredAt: 'asc' },
    }),
    prisma.subscriptionLifecycleEvent.findFirst({
      select: { occurredAt: true },
      orderBy: { occurredAt: 'asc' },
    }),
    prisma.audit.findMany({
      where: {
        status: 'COMPLETED',
        createdAt: { gte: monthAgo },
        startedAt: { not: null },
        completedAt: { not: null },
      },
      select: { startedAt: true, completedAt: true },
    }),
    prisma.audit.groupBy({
      by: ['utmSource'],
      _count: { _all: true },
      where: { createdAt: { gte: monthAgo } },
      orderBy: { _count: { utmSource: 'desc' } },
    }),
    prisma.siteLifecycleEvent.groupBy({
      by: ['name'],
      _count: { _all: true },
      where: { createdAt: { gte: monthAgo } },
    }),
    loadSiteFirstValueFunnel(monthAgo),
    loadWeeklyScoreboard(),
    loadCheckCostSummary(monthAgo, 30),
    loadPageWatchActivation(monthAgo),
  ])

  const mrr = activePaidUsers.reduce(
    (sum, u) => sum + planPriceUsd(u.plan as keyof typeof PLAN_DEFINITIONS),
    0,
  )
  const paidUserCount = activePaidUsers.length
  const budget = providerBudgetConfiguration()
  const cohort = await proCohort()
  const pilot = projectedMonitoringCost(watchLaunchReadiness.metrics)
  const preview = firstValueFunnel.publicPreview
  const hasCompleteLifecycleWindow =
    firstSubscriptionEvent !== null && firstSubscriptionEvent.occurredAt <= monthAgo
  const { newMrr, expansionMrr, churnedMrr, churnedUsers, churnRate } = subscriptionMetrics(
    subscriptionTransitions,
    paidUserCount,
    hasCompleteLifecycleWindow,
  )

  const avgAuditDurationSeconds =
    completedAuditsMonth.length > 0
      ? completedAuditsMonth.reduce((sum, a) => {
          const ms = a.completedAt!.getTime() - a.startedAt!.getTime()
          return sum + ms / 1000
        }, 0) / completedAuditsMonth.length
      : null

  const trafficSourceRows = trafficSources
    .map((row) => ({ source: row.utmSource || 'Direct / unknown', count: row._count._all }))
    .slice(0, 8)
  const lifecycleCount = new Map(siteLifecycleCounts.map((row) => [row.name, row._count._all]))

  const improvementValue = calculateImprovementValueMetrics(improvementValueRows, {
    activeProductCount,
  })

  const periodStats = [
    {
      label: 'Today',
      audits: auditsToday,
      users: null,
      paid: null,
    },
    {
      label: 'Last 7 days',
      audits: auditsWeek,
      users: usersWeek,
      paid: paidUsersWeek,
    },
    {
      label: 'Last 30 days',
      audits: auditsMonth,
      users: usersMonth,
      paid: paidUsersMonth,
    },
  ]

  return (
    <Container variant="report" className="py-8 space-y-8">
      <PageHeader title="Funnel analytics">
        <Link
          href="https://analytics.google.com"
          target="_blank"
          className="text-xs text-muted-foreground underline hover:text-foreground"
        >
          Open GA4 dashboard &rarr;
        </Link>
      </PageHeader>

      <nav aria-label="Growth areas" className="flex flex-wrap gap-4 text-sm">
        <Link href="/admin/leads" className="underline">
          Leads
        </Link>
        <Link href="/admin/waitlist" className="underline">
          Waitlist
        </Link>
        <Link href="/admin/analytics/waitlist" className="underline">
          Waitlist trends
        </Link>
      </nav>
      <section className="space-y-4" aria-labelledby="weekly-scoreboard-heading">
        <SectionTitle id="weekly-scoreboard-heading">Weekly scoreboard</SectionTitle>
        <p className="max-w-4xl text-sm text-muted-foreground">
          The North Star is verified fixes: an independent recheck confirmed the change. Weeks start
          Monday UTC and the first row is the current, partial week.
        </p>
        <div className="overflow-x-auto rounded-card bg-muted/30 p-4">
          <div role="table" aria-labelledby="weekly-scoreboard-heading" className="min-w-[640px] space-y-1 text-sm">
            <div role="row" className="grid grid-cols-7 gap-4 pb-2 text-xs font-medium text-muted-foreground">
              <span role="columnheader">Week of</span>
              {SCOREBOARD_COLUMNS.map(([, label]) => (
                <span key={label} role="columnheader" className="text-right">{label}</span>
              ))}
            </div>
            {weeklyScoreboard.map((week) => (
              <div key={week.weekStart} role="row" className="grid grid-cols-7 gap-4">
                <span role="rowheader" className="text-muted-foreground">{week.weekStart}</span>
                {SCOREBOARD_COLUMNS.map(([stage]) => (
                  <span
                    key={stage}
                    role="cell"
                    className={`text-right font-mono tabular-nums${stage === 'verifiedFixes' ? ' font-semibold text-foreground' : ''}`}
                  >
                    {week[stage].toLocaleString()}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="space-y-4" aria-labelledby="check-cost-heading">
        <SectionTitle id="check-cost-heading">Estimated check cost (last 30 days)</SectionTitle>
        <p className="max-w-4xl text-sm text-muted-foreground">
          Configured estimates for completed and failed checks created in this window. Watch includes checks started by the schedule.
          A schedule can also share an existing check, which stays with its original cohort.
          Validation and operator checks have their own row and are excluded from the total per Site.
          Browser time measures occupied capacity. Older elapsed-time estimates and incomplete measurements count as unpriced here.
          Hosting, storage and support still need separate reconciliation.
        </p>
        {checkCosts ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {COST_ROWS.map(([label, key]) => {
            const cost = checkCosts[key]
            return <MetricCard key={label} label={label} value={costValue(cost)} variant="subtle" detail={<>
              <span className="block text-xs text-muted-foreground">{costDetail(cost)}</span>
              {cost.browser.medianMs !== null ? <span className="block text-xs text-muted-foreground">
                Browser median {(cost.browser.medianMs / 1000).toFixed(1)}s · {cost.browser.measured} measured
              </span> : null}
              {cost.missing ? <CheckCostGaps gaps={cost.gaps} /> : null}
            </>} />
          })}
        </div> : <p className="text-sm text-muted-foreground">
          Cost estimates are unavailable because this window exceeds the report’s run limit.
        </p>}
      </section>
      <section className="space-y-4">
        <SectionTitle>Watch launch evidence</SectionTitle>
        <p className="max-w-4xl text-sm text-muted-foreground">
          Evidence from 14 days of customer Watch requests started by the scheduler in production. Paid access also requires
          proof of the proposed coverage, delivery, billing, and direct costs.
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Overall gate"
            value={watchLaunchReadiness.status}
            detail={
              <span className="text-xs text-muted-foreground">
                As of {watchLaunchReadiness.asOf.slice(0, 10)} UTC
              </span>
            }
            variant="subtle"
          />
          <MetricCard
            label={ADMIN_COPY.analytics.qualifyingSchedules}
            value={`${watchLaunchReadiness.metrics.qualifyingSchedules}/100`}
            detail={<span className="text-xs text-muted-foreground">14-day minimum</span>}
            variant="subtle"
          />
          <MetricCard
            label="Completed requests and executions"
            value={
              watchLaunchReadiness.metrics.terminalCompletionRate === null
                ? 'N/A'
                : `${watchLaunchReadiness.metrics.terminalCompletionRate.toFixed(2)}%`
            }
            detail={
              <span className="text-xs text-muted-foreground">
                99% required · target outages excluded
                {watchLaunchReadiness.metrics.settledRequestsWithoutExecution > 0 ? (
                  <span className="block">{ADMIN_COPY.analytics.watchMissingExecution(watchLaunchReadiness.metrics.settledRequestsWithoutExecution)}</span>
                ) : null}
              </span>
            }
            variant="subtle"
          />
          <MetricCard
            label="Estimated cost for 30 checks"
            value={
              watchLaunchReadiness.metrics.projectedDailyCareCostUsd === null
                ? 'N/A'
                : `$${watchLaunchReadiness.metrics.projectedDailyCareCostUsd.toFixed(2)}`
            }
            detail={
              <span className="text-xs text-muted-foreground">Median completed check × 30 · $12 budget</span>
            }
            variant="subtle"
          />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{ADMIN_COPY.analytics.pilotCost.title}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>{ADMIN_COPY.analytics.pilotCost.cohort(cohort)}</p>
            <p>{ADMIN_COPY.analytics.pilotCost.access(schedules)}</p>
            <p>{budget.configured && budget.mode === 'application' && 'runUsd' in budget
              ? ADMIN_COPY.analytics.pilotCost.limits(usd(budget.runUsd ?? null), usd(budget.siteDailyUsd ?? null), usd(budget.dailyUsd ?? null))
              : ADMIN_COPY.analytics.pilotCost.unconfirmed}</p>
            <p>{ADMIN_COPY.analytics.pilotCost.projected(pilot.days, usd(pilot.ceiling), pilot.uptimeSlots)}</p>
            <p>{ADMIN_COPY.analytics.pilotCost.included(pilot.included.slots, usd(pilot.included.cost))}</p>
            {pilot.budgets.map(b => (
              <p key={b.discount}>{ADMIN_COPY.analytics.pilotCost.budget(b.discount, usd(b.revenueCents / 100),
                usd(b.ceilingCents / 100), b.remainingCents === null ? null : usd(b.remainingCents / 100))}</p>
            ))}
            {[pilot.weekly, pilot.daily].map(scenario => (
              <p key={scenario.interval}>
                {ADMIN_COPY.analytics.pilotCost[scenario.interval](scenario.slots, usd(scenario.cost))}{' '}
                {scenario.status === 'over-budget' ? ADMIN_COPY.analytics.pilotCost['over-budget'] : null}
              </p>
            ))}
            {pilot.weekly.status !== 'over-budget' ? <p>{ADMIN_COPY.analytics.pilotCost[pilot.weekly.status]}</p> : null}
            <p className="text-muted-foreground">{ADMIN_COPY.analytics.pilotCost.coverage(pilot.runs, pilot.unknown, usd(pilot.p95))}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{ADMIN_COPY.analytics.watchCoverageTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <p className="text-sm">{ADMIN_COPY.analytics.scheduleQuality(watchLaunchReadiness.metrics.scheduleQuality)}</p>
            <WatchCoverageGroup copy={ADMIN_COPY.analytics.watchAnalysisCoverage} counts={watchLaunchReadiness.metrics.analysisCoverage} />
            <WatchCoverageGroup copy={ADMIN_COPY.analytics.watchOutcomeCoverage} counts={watchLaunchReadiness.metrics.outcomeCoverage} />
            <WatchCoverageGroup copy={pageWatchCopy} counts={pageWatchActivation} />
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{pageWatchCopy.firstResultTime}</dt>
                <dd className="font-medium tabular-nums">{pageWatchActivation.medianSecondsToResult === null
                  ? 'N/A' : (pageWatchActivation.medianSecondsToResult / 3600).toFixed(1) + 'h'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{pageWatchCopy.firstExecutionCost}</dt>
                <dd className="font-medium tabular-nums">{usd(pageWatchActivation.configuredCostUsd)}</dd>
                <dd className="text-muted-foreground">{pageWatchCopy.costCoverage(pageWatchActivation.pricedExecutions, pageWatchActivation.terminalExecutions)}</dd>
                {pageWatchActivation.medianBrowserMs === null ? null :
                  <dd className="text-muted-foreground">{pageWatchCopy.browserCoverage((pageWatchActivation.medianBrowserMs / 1000).toFixed(1), pageWatchActivation.measuredExecutions)}</dd>}
              </div>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Release gates</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {Object.entries(watchLaunchReadiness.gates).map(([key, gate]) => (
              <div
                key={key}
                className="grid gap-1  border-border/40 pb-3  last:pb-0 sm:grid-cols-[11rem_6rem_1fr] sm:gap-3"
              >
                <span>{WATCH_GATE_LABELS[key as keyof typeof WATCH_GATE_LABELS]}</span>
                <span className="font-mono text-xs uppercase text-muted-foreground">
                  {gate.status}
                </span>
                <span className="text-muted-foreground">{gate.summary}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </section>

      <section className="space-y-4">
        <SectionTitle>Site lifecycle activity (last 30 days)</SectionTitle>
        <p className="max-w-4xl text-sm text-muted-foreground">
          Durable, idempotent server-event volume without URLs, prompts, evidence, or email
          addresses. These events describe different actions and are not a sequential conversion
          funnel.
        </p>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {SITE_LIFECYCLE_EVENTS.map((event) => (
            <MetricCard
              key={event}
              label={event.replaceAll('_', ' ')}
              value={(lifecycleCount.get(event) ?? 0).toLocaleString()}
              variant="subtle"
            />
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle>
          Customer value cycle cohort (cycles created in the last 30 days)
        </SectionTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Generated"
            value={improvementValue.generated.toLocaleString()}
            detail={
              <span className="text-xs text-muted-foreground">
                {improvementValue.recommended} delivered
              </span>
            }
            variant="subtle"
          />
          <MetricCard
            label="Accepted"
            value={improvementValue.accepted.toLocaleString()}
            detail={
              <span className="text-xs text-muted-foreground">
                {improvementValue.acceptedExplicit} explicit · {improvementValue.acceptedInferred}{' '}
                inferred
              </span>
            }
            variant="subtle"
          />
          <MetricCard
            label="Attempted"
            value={improvementValue.attempted.toLocaleString()}
            variant="subtle"
          />
          <MetricCard
            label="Outcome issued"
            value={improvementValue.outcomeIssued.toLocaleString()}
            detail={
              <span className="text-xs text-muted-foreground">
                {improvementValue.improved} improved
              </span>
            }
            variant="subtle"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Cohort n={improvementValue.cohortSize}; {improvementValue.matureCycleCount} cycles are at
          least seven days old. Active Site means a Site with a completed check in the last 30 days
          (n={improvementValue.activeProductCount}).
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Recommended"
            value={improvementValue.recommended.toLocaleString()}
            variant="subtle"
          />
          <MetricCard
            label="URL to first evidence"
            value={formatDuration(improvementValue.urlToFirstEvidence)}
            detail={durationDetail(improvementValue.urlToFirstEvidence)}
            variant="subtle"
          />
          <MetricCard
            label="Recommendation to acceptance"
            value={formatDuration(improvementValue.recommendationToAcceptance)}
            detail={durationDetail(improvementValue.recommendationToAcceptance)}
            variant="subtle"
          />
          <MetricCard
            label="Acceptance to attempt"
            value={formatDuration(improvementValue.acceptanceToAttempt)}
            detail={durationDetail(improvementValue.acceptanceToAttempt)}
            variant="subtle"
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Attempt to outcome"
            value={formatDuration(improvementValue.attemptToOutcome)}
            detail={durationDetail(improvementValue.attemptToOutcome)}
            variant="subtle"
          />
          <MetricCard
            label="Site to improved"
            value={formatDuration(improvementValue.productToImproved)}
            detail={durationDetail(improvementValue.productToImproved)}
            variant="subtle"
          />
          <MetricCard
            label="Verified worthwhile improvements / active Site"
            value={improvementValue.verifiedWorthwhileImprovementsPerActiveProduct.toFixed(2)}
            variant="subtle"
          />
          <MetricCard
            label="Fully loaded check cost / improved"
            value={
              improvementValue.fullyLoadedReviewCostPerImprovedUsd === null
                ? 'N/A'
                : `$${improvementValue.fullyLoadedReviewCostPerImprovedUsd.toFixed(2)}`
            }
            variant="subtle"
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Sites with a second cycle"
            value={improvementValue.productsWithSecondCycle.toLocaleString()}
            detail={
              <span className="text-xs text-muted-foreground">{schedules.eligible} eligible schedules</span>
            }
            variant="subtle"
          />
          <MetricCard
            label="Verification cost / outcome"
            value={
              improvementValue.outcomeReviewCostPerOutcomeUsd === null
                ? 'N/A'
                : `$${improvementValue.outcomeReviewCostPerOutcomeUsd.toFixed(2)}`
            }
            variant="subtle"
          />
          <MetricCard
            label="Improved outcomes"
            value={improvementValue.improved.toLocaleString()}
            detail={<span className="text-xs text-muted-foreground">Outcome, not self-report</span>}
            variant="subtle"
          />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Verification outcomes</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 text-sm">
              {Object.entries(improvementValue.outcomes).map(([label, count]) => (
                <div key={label} className="flex justify-between gap-3">
                  <span className="text-muted-foreground">{label.toLowerCase()}</span>
                  <span className="font-mono tabular-nums">{count}</span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Why recommendations were declined</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {Object.entries(improvementValue.rejections).map(([reason, count]) => (
                <div key={reason} className="flex justify-between gap-3">
                  <span className="text-muted-foreground">
                    {REJECTION_LABELS[reason as keyof typeof REJECTION_LABELS]}
                  </span>
                  <span className="font-mono tabular-nums">{count}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
        <p className="max-w-4xl text-xs text-muted-foreground">
          Generated, delivered, accepted, attempted, outcome-issued, and improved are separate
          append-only events. Copying instructions and Agent answers do not count as acceptance or
          verification.
        </p>
      </section>

      <section className="space-y-4">
        <SectionTitle>
          Consenting landing-to-value journeys (latest GA4 observation window)
        </SectionTitle>
        <p className="max-w-4xl text-sm text-muted-foreground">
          One opaque journey ID joins a consented homepage journey to the exact anonymous Site
          start, completed analysis, and later claim. It is created only after analytics consent,
          lasts for one browser tab, and contains no visitor cookie, URL, account, or customer
          content.
        </p>
        {firstValueFunnel.landing.landingSessions === null ? (
          <Card>
            <CardContent className="pt-6 text-sm text-muted-foreground">
              No comparable GA4 journey export is available yet. The export needs the FixFlags
              production property, stream, and homepage, plus a valid observation window and reporting
              timezone. Configure the <code>journey_id</code> event
              dimension, deploy the instrumentation, and run the GA pull. Missing telemetry is not
              counted as zero.
              {firstValueFunnel.landing.instrumentedStarts > 0
                ? ` ${firstValueFunnel.landing.instrumentedStarts} recent anonymous starts already carry the server-side journey key.`
                : ''}
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Consenting landing journeys"
                value={firstValueFunnel.landing.landingSessions.toLocaleString()}
                variant="subtle"
              />
              <MetricCard
                label="Journeys with a Site start"
                value={(firstValueFunnel.landing.startedSessions ?? 0).toLocaleString()}
                detail={
                  <span className="text-xs text-muted-foreground">
                    {firstValueFunnel.landing.startRate === null
                      ? firstValueFunnel.landing.status === 'partial' ? 'Landing evidence incomplete' : 'No observed landing journeys'
                      : `${firstValueFunnel.landing.startRate}% of landing journeys`}
                  </span>
                }
                variant="subtle"
              />
              <MetricCard
                label={ADMIN_COPY.analytics.landingCompletedAnalysis}
                value={(firstValueFunnel.landing.completedAnalysisSessions ?? 0).toLocaleString()}
                detail={
                  <span className="text-xs text-muted-foreground">
                    {firstValueFunnel.landing.resultRate === null
                      ? firstValueFunnel.landing.landingSessions ? 'Completion rate unavailable' : 'No observed landing journeys'
                      : `${firstValueFunnel.landing.resultRate}% of landing journeys`}
                  </span>
                }
                variant="subtle"
              />
              <MetricCard
                label="Journeys claimed later"
                value={(firstValueFunnel.landing.claimedSessions ?? 0).toLocaleString()}
                detail={
                  <span className="text-xs text-muted-foreground">
                    {firstValueFunnel.landing.claimRate === null
                      ? firstValueFunnel.landing.landingSessions ? 'Claim rate unavailable' : 'No observed landing journeys'
                      : `${firstValueFunnel.landing.claimRate}% of landing journeys`}
                  </span>
                }
                variant="subtle"
              />
            </div>
            <p className="max-w-4xl text-xs text-muted-foreground">
              GA window {firstValueFunnel.landing.startDate} to {firstValueFunnel.landing.endDate};
              fetched {firstValueFunnel.landing.fetchedAt}.{' '}
              {firstValueFunnel.landing.computedAt && `Joined to retained evidence as of ${firstValueFunnel.landing.computedAt}. `}
              {firstValueFunnel.landing.instrumentedStarts} recent anonymous starts carry a journey
              key. Joined starts use the GA observation dates and export cutoff. Completion
              receipts and exact claims use seven days of follow-up per start.{' '}
              {!firstValueFunnel.landing.followupComplete && 'The reporting window still has starts eligible for follow-up. '}
              {firstValueFunnel.landing.status === 'partial'
                ? ` This cohort is partial${firstValueFunnel.landing.unattributedEventCount > 0 ? ` because GA4 grouped ${firstValueFunnel.landing.unattributedEventCount} landing events without a usable journey key` : ''}${firstValueFunnel.landing.rowLimitReached ? ' because the journey export reached its row limit' : ''}${firstValueFunnel.landing.providerLimited ? ' because the GA4 response indicates a coverage limit' : ''}.`
                : ''}
            </p>
          </>
        )}
      </section>

      <section className="space-y-4">
        <SectionTitle>{ADMIN_COPY.analytics.completionCohort}</SectionTitle>
        <p className="max-w-4xl text-sm text-muted-foreground">
          Each start is fixed by its immutable server event, then matched to the same check&apos;s
          completed analysis and later account claim. Claiming a Site never removes its start from
          this denominator.
        </p>
        <p className="max-w-4xl text-sm text-muted-foreground">{ADMIN_COPY.analytics.firstPreviewMeaning} {ADMIN_COPY.analytics.completionMeaning}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <MetricCard
            label="Anonymous Sites started"
            value={firstValueFunnel.started.toLocaleString()}
            variant="subtle"
          />
          <MetricCard
            label={ADMIN_COPY.analytics.firstPreview}
            value={preview.medianMs === null ? ADMIN_COPY.analytics.firstPreviewMissing : `${(preview.medianMs / 1000).toFixed(1)}s median`}
            detail={<span className="text-xs text-muted-foreground">
              {ADMIN_COPY.analytics.firstPreviewSample(preview.available, preview.trackedStarts)}
              {preview.p90Ms !== null ? ` · p90 ${(preview.p90Ms / 1000).toFixed(1)}s` : null}
            </span>}
            variant="subtle"
          />
          <MetricCard
            label={ADMIN_COPY.analytics.completedAnalysis}
            value={firstValueFunnel.analysisCompleted.toLocaleString()}
            detail={
              <span className="text-xs text-muted-foreground">
                {firstValueFunnel.resultRate}% of starts
              </span>
            }
            variant="subtle"
          />
          <MetricCard
            label="Claimed after start"
            value={firstValueFunnel.claimed.toLocaleString()}
            detail={
              <span className="text-xs text-muted-foreground">
                {firstValueFunnel.claimRate === null
                  ? firstValueFunnel.started ? 'Claim evidence incomplete' : 'No observed starts'
                  : `${firstValueFunnel.claimRate}% of starts`}
              </span>
            }
            variant="subtle"
          />
          <MetricCard
            label={ADMIN_COPY.analytics.failedBeforeCompletion}
            value={firstValueFunnel.failedBeforeResult.toLocaleString()}
            detail={
              <span className="text-xs text-muted-foreground">
                {firstValueFunnel.stillRunning} pending · {firstValueFunnel.completedWithoutReceipt} completed without a receipt
              </span>
            }
            variant="subtle"
          />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Cohort by acquisition source</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {firstValueFunnel.sources.length === 0 ? (
                <p className="text-muted-foreground">No anonymous Site starts in this period.</p>
              ) : (
                <>
                  <div className="grid grid-cols-[minmax(0,1fr)_3rem_3rem_3rem] gap-3  pb-2 text-xs text-muted-foreground">
                    <span>Source</span>
                    <span className="text-right">Start</span>
                    <span className="text-right">Result</span>
                    <span className="text-right">Claim</span>
                  </div>
                  {firstValueFunnel.sources.slice(0, 8).map((row) => (
                    <div
                      key={row.source}
                      className="grid grid-cols-[minmax(0,1fr)_3rem_3rem_3rem] items-center gap-3"
                    >
                      <span className="truncate text-muted-foreground">{row.source}</span>
                      <span className="text-right font-mono tabular-nums">{row.started}</span>
                      <span className="text-right font-mono tabular-nums">
                        {row.analysisCompleted}
                      </span>
                      <span className="text-right font-mono tabular-nums">{row.claimed}</span>
                    </div>
                  ))}
                </>
              )}
            </CardContent>
          </Card>
          <MetricCard
            label="Unlinked leads (domains)"
            value={anonUnlinkedLeads.toLocaleString()}
            detail={
              firstValueFunnel.missingAudit > 0 ? (
                <span className="text-xs text-destructive">
                  {firstValueFunnel.missingAudit} cohort records missing their check
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">Cohort records reconciled</span>
              )
            }
            action={
              <Link href="/admin/leads" className="text-xs text-brand underline">
                Open leads &rarr;
              </Link>
            }
            variant="subtle"
          />
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle>Account and check totals (all time)</SectionTitle>
        <p className="max-w-3xl text-sm text-muted-foreground">
          These are independent database totals, not sequential funnel steps. Use the GA4 event
          funnel for stage-to-stage conversion.
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Total accounts', value: totalUsers },
            { label: 'Accounts with a check', value: usersWithAudits },
            { label: 'Accounts with a completed check', value: usersWithCompletedAudits },
            { label: 'Paid accounts', value: paidUsers },
          ].map((item) => (
            <MetricCard
              key={item.label}
              label={item.label}
              value={item.value.toLocaleString()}
              variant="subtle"
            />
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle>Subscription estimates</SectionTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard label="Estimated MRR at list price" value={`$${mrr.toLocaleString()}`} variant="subtle" />
          <MetricCard
            label="Active subscriptions"
            value={paidUserCount.toLocaleString()}
            variant="subtle"
          />
          <MetricCard
            label="Estimated new + expansion MRR (30d)"
            value={`$${(newMrr + expansionMrr).toLocaleString()}`}
            detail={
              <span className="text-xs text-muted-foreground">
                ${newMrr} new · ${expansionMrr} expansion
              </span>
            }
            variant="subtle"
          />
          <MetricCard
            label="Churn (30d)"
            value={churnRate === null ? 'N/A' : `${churnRate.toFixed(1)}%`}
            detail={
              <span className="text-xs text-muted-foreground">
                {churnedUsers} accounts · ${churnedMrr} MRR
              </span>
            }
            variant="subtle"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Revenue transitions come from idempotent Stripe lifecycle events. Churn remains N/A until
          a complete 30-day event window exists; historical transitions are not invented during
          migration.
        </p>
      </section>

      <section className="space-y-4">
        <SectionTitle>Period breakdown</SectionTitle>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {periodStats.map((p) => (
            <Card key={p.label} variant="solid">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs text-muted-foreground font-medium">
                  {p.label}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div>
                  <span className="text-xs text-muted-foreground">Checks</span>
                  <StatValue>{p.audits.toLocaleString()}</StatValue>
                </div>
                {p.users !== null && (
                  <div>
                    <span className="text-xs text-muted-foreground">New users</span>
                    <StatValue>{p.users.toLocaleString()}</StatValue>
                  </div>
                )}
                {p.paid !== null && (
                  <div>
                    <span className="text-xs text-muted-foreground">New paid</span>
                    <StatValue>{p.paid.toLocaleString()}</StatValue>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle>Check reliability (last 30 days)</SectionTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <MetricCard
            label="Average check duration"
            value={
              avgAuditDurationSeconds === null ? 'N/A' : `${avgAuditDurationSeconds.toFixed(1)}s`
            }
            detail={<span className="text-xs text-muted-foreground">Target: under 30s</span>}
            variant="subtle"
          />
          <MetricCard
            label="Completed checks"
            value={completedAuditsMonth.length.toLocaleString()}
            variant="subtle"
          />
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle>Traffic sources (last 30 days, by check UTM source)</SectionTitle>
        <div className="rounded-card bg-muted/30 p-4 text-sm space-y-2">
          {trafficSourceRows.length === 0 ? (
            <p className="text-muted-foreground">No checks in this period.</p>
          ) : (
            trafficSourceRows.map((row) => (
              <div key={row.source} className="flex items-center justify-between">
                <span className="text-muted-foreground">{row.source}</span>
                <span className="font-mono tabular-nums">{row.count.toLocaleString()}</span>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle>Measurement contract</SectionTitle>
        <div className="rounded-card bg-muted/30 p-4 text-sm text-muted-foreground space-y-1">
          <p>
            Server lifecycle events are the source of truth for product conversion, verification,
            Watch delivery, Agent escalation, and support resolution.
          </p>
          <p>
            Consent-aware browser events remain useful for landing, acquisition source, signup
            intent, and pricing interest. They are not used to infer that a Flag was fixed.
          </p>
          <p className="pt-2 text-xs">
            Event version: 1. Private properties are rejected before persistence.
          </p>
        </div>
      </section>
    </Container>
  )
}
