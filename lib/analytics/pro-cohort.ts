import { prisma } from '@/lib/db'
import { ACCOUNT_OFFER_VERSION } from '@/lib/billing/beta-policy'

/** First eligible owner exposures. A later invoice is not proof of renewal. */
export async function proCohort(now = new Date()) {
  const [result] = await prisma.$queryRaw<Array<{
    exposed: number; mature: number; purchased: number; activated: number; refunded: number; repeatPayment: number
  }>>`
    WITH exposure AS (
      SELECT "userId", MIN("createdAt") AS first_seen
      FROM site_lifecycle_events
      WHERE name = 'pro_offer_viewed' AND properties->>'offer' = ${ACCOUNT_OFFER_VERSION}
        AND "userId" IS NOT NULL AND "createdAt" <= ${now}
      GROUP BY "userId" ORDER BY first_seen, "userId" LIMIT 50
    ), buyers AS (
      SELECT e.*, first_payment."subscriptionId", first_payment."occurredAt" AS paid_at,
        first_payment."paymentReference", e.first_seen + interval '14 days' <= ${now} AS mature
      FROM exposure e LEFT JOIN LATERAL (
        SELECT * FROM billing_ledger_entries b WHERE b."userId" = e."userId" AND b.kind = 'INVOICE_PAYMENT'
          AND b."planAtPayment" = 'BUILDER' AND b.status = 'SUCCEEDED' AND b."amountMinor" > 0
          AND b.recurring AND b."subscriptionId" IS NOT NULL AND lower(b.currency) = 'usd'
          AND b."occurredAt" >= date_trunc('second', e.first_seen)
          AND b."occurredAt" < e.first_seen + interval '14 days' AND b."occurredAt" <= ${now}
        ORDER BY b."occurredAt", b.id LIMIT 1
      ) first_payment ON true
    )
    SELECT COUNT(*)::int AS exposed, COUNT(*) FILTER (WHERE mature)::int AS mature,
      COUNT(*) FILTER (WHERE mature AND paid_at IS NOT NULL)::int AS purchased,
      COUNT(*) FILTER (WHERE mature AND EXISTS (SELECT 1 FROM site_lifecycle_events a
        WHERE a."userId" = buyers."userId" AND a.name = 'watch_enabled' AND a."createdAt" BETWEEN paid_at AND ${now}))::int AS activated,
      COUNT(*) FILTER (WHERE mature AND EXISTS (SELECT 1 FROM billing_ledger_entries r
        WHERE r."userId" = buyers."userId" AND r.kind = 'REFUND' AND r.status = 'SUCCEEDED'
        AND r."paymentReference" = buyers."paymentReference" AND r."occurredAt" <= ${now}))::int AS refunded,
      COUNT(*) FILTER (WHERE mature AND EXISTS (SELECT 1 FROM billing_ledger_entries b
        WHERE b."userId" = buyers."userId" AND b."subscriptionId" = buyers."subscriptionId"
        AND b.kind = 'INVOICE_PAYMENT' AND b.status = 'SUCCEEDED' AND b."amountMinor" > 0
        AND b.recurring AND b."planAtPayment" = 'BUILDER' AND lower(b.currency) = 'usd'
        AND b."paymentReference" IS NOT NULL AND b."paymentReference" <> buyers."paymentReference"
        AND b."occurredAt" > paid_at AND b."occurredAt" <= ${now}))::int AS "repeatPayment"
    FROM buyers`
  return result
}
