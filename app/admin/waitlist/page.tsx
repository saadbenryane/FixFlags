import { AdminActionButton } from '@/components/admin/AdminActionButton'
import { requireAdminPage } from '@/lib/auth/require-admin-page'
import Link from 'next/link'
import type { Route } from 'next'
import { prisma } from '@/lib/db'
import {
  listWaitlistRows,
  waitlistBatchCounts,
  waitlistGrantCounts,
  waitlistTierCounts,
} from '@/lib/billing/waitlist-segments'
import { adminRead } from '@/lib/admin/workspace-queries'
import { proInterest } from '@/lib/billing/early-access'
import { ADMIN_COPY } from '@/lib/marketing/copy/admin'
import { openBatch, isPaidOpenServer } from '@/lib/billing/paid-open'
import { Container } from '@/components/ui/container'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { WaitlistTable } from '@/components/admin/WaitlistTable'

export default async function AdminWaitlistPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>
}) {
  const actor = await requireAdminPage()
  const params = await searchParams
  const planFilter = params.plan === 'BUILDER' || params.plan === 'TEAM' ? params.plan : undefined

  const [rows, interest] = await Promise.all([
    listWaitlistRows(planFilter),
    planFilter === 'TEAM' ? null : adminRead(actor, proInterest),
  ])
  const copy = ADMIN_COPY.earlyAccess
  const proCount = await prisma.paidPlanWaitlistEntry.count({ where: { plan: 'BUILDER' } })
  const studioCount = await prisma.paidPlanWaitlistEntry.count({ where: { plan: 'TEAM' } })
  const proTiers = await waitlistTierCounts('BUILDER')
  const studioTiers = await waitlistTierCounts('TEAM')
  const proBatches = await waitlistBatchCounts('BUILDER')
  const studioBatches = await waitlistBatchCounts('TEAM')
  const proGrants = await waitlistGrantCounts('BUILDER')
  const studioGrants = await waitlistGrantCounts('TEAM')
  const releasedBatch = openBatch()

  function tierBadge(tiers: { tier1: number; tier2: number; noTier: number }) {
    return (
      <span className="text-3xs text-muted-foreground">
        <span className="font-medium text-foreground">T1 {tiers.tier1}</span> ·{' '}
        <span className="font-medium text-foreground">T2 {tiers.tier2}</span> · None {tiers.noTier}
      </span>
    )
  }

  function batchBadge(batches: { batch1: number; batch2: number; noBatch: number }) {
    return (
      <span className="text-3xs text-muted-foreground">
        <span className="font-medium text-foreground">B1 {batches.batch1}</span> ·{' '}
        <span className="font-medium text-foreground">B2 {batches.batch2}</span> · None{' '}
        {batches.noBatch}
      </span>
    )
  }

  function releaseBadge(grants: {
    granted: number
    grantedBatch1: number
    grantedBatch2: number
    converted: number
  }) {
    return (
      <span className="text-3xs text-muted-foreground">
        Granted <span className="font-medium text-foreground">{grants.granted}</span>
        {' ('}B1 <span className="font-medium text-foreground">{grants.grantedBatch1}</span> · B2{' '}
        <span className="font-medium text-foreground">{grants.grantedBatch2}</span>
        {')'} · Converted <span className="font-medium text-foreground">{grants.converted}</span>
      </span>
    )
  }

  return (
    <Container variant="wide" className="space-y-6 py-8">
      <PageHeader title={copy.title} description={copy.description} />
      <p role="status" className="text-sm font-medium">
        {!isPaidOpenServer() ? copy.closed : process.env.STRIPE_ENROLLMENT === 'invite'
          ? copy.pilot(releasedBatch) : copy.public}
      </p>
      {interest && <section className="space-y-4 rounded-card bg-muted/40 p-5">
        <h2 className="font-semibold">{copy.interest}</h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {([['accounts', interest.accounts], ['guests', interest.guests], ['duplicates', interest.duplicates],
            ['excluded', interest.excluded]] as const).map(([key, value]) =>
            <div key={key}><dt className="text-sm text-muted-foreground">{copy[key]}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{value}</dd></div>)}
        </dl>
        <p className="text-sm text-muted-foreground">{copy.note}</p>
      </section>}

      <div className="flex flex-wrap items-center gap-3">
        <AdminActionButton
          action="DATA_EXPORT"
          targetId="waitlist"
          input={{ ...(planFilter ? { plan: planFilter } : {}) }}
        />
        <Button variant={planFilter === 'BUILDER' ? 'default' : 'outline'} size="sm" asChild>
          <Link href={'/admin/waitlist?plan=BUILDER' as Route}>
            Pro ({proCount}) {planFilter === 'BUILDER' && batchBadge(proBatches)}
          </Link>
        </Button>
        <Button variant={planFilter === 'TEAM' ? 'default' : 'outline'} size="sm" asChild>
          <Link href={'/admin/waitlist?plan=TEAM' as Route}>
            Team ({studioCount}) {planFilter === 'TEAM' && batchBadge(studioBatches)}
          </Link>
        </Button>

      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-card border border-border/60 bg-muted/40 p-4 text-sm">
          <p className="font-medium text-foreground">Pro batches</p>
          <p className="mt-1 text-xs text-muted-foreground">{batchBadge(proBatches)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{tierBadge(proTiers)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{releaseBadge(proGrants)}</p>
        </div>
        <div className="rounded-card border border-border/60 bg-muted/40 p-4 text-sm">
          <p className="font-medium text-foreground">Team batches</p>
          <p className="mt-1 text-xs text-muted-foreground">{batchBadge(studioBatches)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{tierBadge(studioTiers)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{releaseBadge(studioGrants)}</p>
        </div>
      </div>

      <WaitlistTable rows={rows} />
    </Container>
  )
}
