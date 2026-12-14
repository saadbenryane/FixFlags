import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { historicalMonitoringOffer, monitoringMargin, monitoringOffer } from '../lib/analytics/monitoring-offer'

const cents = z.number().int().nonnegative()
const input = z.object({
  offer: z.enum([monitoringOffer.id, historicalMonitoringOffer.id]),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  reconciled: z.literal(true),
  sites: z.array(z.object({
    siteKey: z.string().min(1), netRevenueCents: cents, executionCents: cents,
    infrastructureCents: cents, evidenceCents: cents, emailCents: cents, paymentsCents: cents, supportCents: cents,
  }).strict()).min(1),
}).strict()
try {
  const data = input.parse(JSON.parse(readFileSync(0, 'utf8')))
  if (new Set(data.sites.map(site => site.siteKey)).size !== data.sites.length) throw new Error()
  const summary = monitoringMargin(data.sites)
  if (!summary) throw new Error()
  console.log(JSON.stringify({ offer: data.offer, historical: data.offer === historicalMonitoringOffer.id, month: data.month, currencyUnit: 'USD cents', ...summary }, null, 2))
  if (!summary.withinTarget) process.exitCode = 1
} catch {
  console.error('Expected a reconciled month with unique site keys, positive total revenue and complete direct costs in cents.')
  process.exitCode = 2
}
