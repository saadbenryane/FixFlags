import { requireAdminPage } from '@/lib/auth/require-admin-page'
import Link from 'next/link'
import {
  AdminTable,
  AdminTableCell,
  AdminTableHead,
  AdminTableHeaderCell,
  AdminTableRow,
} from '@/components/admin/AdminTable'
import { MetricCard } from '@/components/admin/MetricCard'
import { Container } from '@/components/ui/container'
import { PageHeader } from '@/components/layout/PageHeader'
import { SectionTitle } from '@/components/ui/typography'
import { CsvDownloadButton } from './csv-download'
import {
  capRowsToCsv,
  conversionRowsToCsv,
  getWaitlistConversionData,
  waitlistEntryStatsToCsv,
} from '@/lib/analytics/waitlist-conversion'

const PLAN_LABELS: Record<string, string> = { BUILDER: 'Pro', TEAM: 'Team and Agency' }

export default async function AdminWaitlistAnalyticsPage() {
  await requireAdminPage()
  const data = await getWaitlistConversionData()
  const dateStamp = new Date().toISOString().slice(0, 10)

  return (
    <Container variant="wide" className="space-y-8 py-8">
      <PageHeader
        title="Waitlist conversion"
        description="Account signups and payments by launch tier. Email-only reservations count toward capacity."
      >
        <Link
          href="/admin/analytics"
          className="text-xs text-muted-foreground underline hover:text-foreground"
        >
          &larr; Funnel analytics
        </Link>
        <Link
          href="/admin/waitlist"
          className="text-xs text-muted-foreground underline hover:text-foreground"
        >
          Open waitlist admin &rarr;
        </Link>
        <CsvDownloadButton
          label="CSV: conversion rows"
          filename={`waitlist-conversion-${dateStamp}.csv`}
          csv={conversionRowsToCsv(data.conversionRows)}
        />
        <CsvDownloadButton
          label="CSV: cap fill"
          filename={`waitlist-cap-fill-${dateStamp}.csv`}
          csv={capRowsToCsv(data.capRows)}
        />
        <CsvDownloadButton
          label="CSV: waitlist entries"
          filename={`waitlist-conversion-entries-${dateStamp}.csv`}
          csv={waitlistEntryStatsToCsv(data.entries)}
        />
      </PageHeader>

      <section className="space-y-4">
        <SectionTitle>Account activity (all time)</SectionTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {data.funnel.map((stage) => (
            <MetricCard
              key={stage.key}
              label={stage.label}
              value={stage.count.toLocaleString()}
              variant="subtle"
            />
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle>Discount reservations</SectionTitle>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Positions include guest and account signups. A claim keeps the guest’s position.
          Removed accounts do not reopen slots. Team and Agency share one allocation.
        </p>
        <AdminTable emptyMessage="No waitlist entries yet." isEmpty={data.capRows.length === 0}>
          <AdminTableHead>
            <AdminTableHeaderCell>Plan</AdminTableHeaderCell>
            <AdminTableHeaderCell>Tier</AdminTableHeaderCell>
            <AdminTableHeaderCell>Cap</AdminTableHeaderCell>
            <AdminTableHeaderCell>Allocated</AdminTableHeaderCell>
            <AdminTableHeaderCell>Remaining</AdminTableHeaderCell>
            <AdminTableHeaderCell>Fill</AdminTableHeaderCell>
          </AdminTableHead>
          <tbody>
            {data.capRows.map((row, index) => (
              <AdminTableRow key={`${row.plan}-${row.tier}`} index={index}>
                <AdminTableCell>{PLAN_LABELS[row.plan] ?? row.plan}</AdminTableCell>
                <AdminTableCell>{row.tierLabel}</AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.cap?.toLocaleString() ?? '-'}
                </AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.claimed.toLocaleString()}
                </AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.remaining.toLocaleString()}
                </AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.fillPercent}%
                </AdminTableCell>
              </AdminTableRow>
            ))}
          </tbody>
        </AdminTable>
      </section>

      <section className="space-y-4">
        <SectionTitle>Conversion by discount tier</SectionTitle>
        <p className="max-w-3xl text-sm text-muted-foreground">
          A purchase requires a successful recurring payment for the selected plan after signup.
          This measures gross purchases, including customers who later cancelled or received a refund.
          Trials alone do not count. Invitations are optional.
        </p>
        <AdminTable
          emptyMessage="No waitlist entries yet."
          isEmpty={data.conversionRows.length === 0}
        >
          <AdminTableHead>
            <AdminTableHeaderCell>Plan</AdminTableHeaderCell>
            <AdminTableHeaderCell>Tier</AdminTableHeaderCell>
            <AdminTableHeaderCell>Signups</AdminTableHeaderCell>
            <AdminTableHeaderCell>Invited</AdminTableHeaderCell>
            <AdminTableHeaderCell>Purchased</AdminTableHeaderCell>
            <AdminTableHeaderCell>Conversion</AdminTableHeaderCell>
          </AdminTableHead>
          <tbody>
            {data.conversionRows.map((row, index) => (
              <AdminTableRow key={`${row.plan}-${row.tier}`} index={index}>
                <AdminTableCell>{PLAN_LABELS[row.plan] ?? row.plan}</AdminTableCell>
                <AdminTableCell>{row.tierLabel}</AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.signups.toLocaleString()}
                </AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.invited.toLocaleString()}
                </AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.purchased.toLocaleString()}
                </AdminTableCell>
                <AdminTableCell className="font-mono text-xs tabular-nums">
                  {row.signups > 0 ? `${row.conversionRate}%` : '-'}
                </AdminTableCell>
              </AdminTableRow>
            ))}
          </tbody>
        </AdminTable>
      </section>
    </Container>
  )
}
