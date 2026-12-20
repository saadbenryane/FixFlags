import type { Prisma } from '@prisma/client'

/** Aggregate consent records for an operator review. No recipient addresses
 * or invite tokens leave the database. A count never authorizes sending. */
export async function proInterest(db: Prisma.TransactionClient) {
  const [counts] = await db.$queryRaw<{
    accounts: number, guests: number, excluded: number, duplicates: number
  }[]>`
    WITH requests AS (
      SELECT lower(trim(coalesce(e.email, u.email))) AS address, true AS linked,
        e."convertedAt" IS NOT NULL OR u."lifecycleStatus" <> 'ACTIVE'
          OR u.plan <> 'FREE' OR u."stripeSubscriptionId" IS NOT NULL AS excluded
      FROM paid_plan_waitlist_entries e JOIN users u ON u.id = e."userId"
      WHERE e.plan = 'BUILDER'
      UNION ALL
      SELECT lower(trim(email)), false, false FROM waitlist_leads
      WHERE plan = 'BUILDER' AND status = 'PENDING' AND "claimedUserId" IS NULL
    ), contacts AS (
      SELECT address, bool_or(linked) AS linked, bool_or(excluded) AS excluded, count(*) - 1 AS extras
      FROM requests GROUP BY address
    ), review AS (
      SELECT c.linked, c.extras, c.excluded OR c.address = '' OR s."recipientHash" IS NOT NULL OR
        EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = c.address
          AND (u."lifecycleStatus" <> 'ACTIVE' OR u.plan <> 'FREE' OR u."stripeSubscriptionId" IS NOT NULL)) AS excluded
      FROM contacts c LEFT JOIN email_suppressions s
        ON s."recipientHash" = encode(sha256(convert_to(c.address, 'UTF8')), 'hex')
    )
    SELECT count(*) FILTER (WHERE linked AND NOT excluded)::int AS accounts,
      count(*) FILTER (WHERE NOT linked AND NOT excluded)::int AS guests,
      count(*) FILTER (WHERE excluded)::int AS excluded,
      coalesce(sum(extras), 0)::int AS duplicates FROM review`
  return counts
}
