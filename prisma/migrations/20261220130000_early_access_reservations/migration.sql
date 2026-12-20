BEGIN;

-- Keep previously assigned account discounts. A claimed lead and the account
-- it joined represent one signup. Only pending leads need new reservations.
LOCK TABLE "paid_plan_waitlist_entries", "waitlist_leads" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE "waitlist_leads" ADD COLUMN "launchPosition" INTEGER;

CREATE TABLE "waitlist_positions" (
  "plan" "Plan" NOT NULL PRIMARY KEY,
  "lastPosition" INTEGER NOT NULL
);

-- Existing account offers were assigned before guest reservations existed.
-- Start pending guests after those commitments, in their original join order.
-- A past deletion in tier one must never let us oversell tier two.
WITH committed AS (
  SELECT plan, greatest(count(*),
    CASE WHEN bool_or("discountTier" = 2) THEN 500 + count(*) FILTER (WHERE "discountTier" = 2) ELSE 0 END
  )::int AS taken
  FROM paid_plan_waitlist_entries GROUP BY plan
), ranked AS (
  SELECT l.id, l.plan, coalesce(c.taken, 0) +
    row_number() OVER (PARTITION BY l.plan ORDER BY l."joinedAt", l.id)::int AS position
  FROM waitlist_leads l LEFT JOIN committed c ON c.plan = l.plan
  WHERE l.status = 'PENDING'
), reserved AS (
  UPDATE waitlist_leads l SET "launchPosition" = r.position
  FROM ranked r WHERE r.id = l.id
  RETURNING l.plan, l."launchPosition" AS position
)
INSERT INTO waitlist_positions (plan, "lastPosition")
SELECT plan, max(position) FROM (
  SELECT plan, position FROM reserved UNION ALL SELECT plan, taken FROM committed
) allocations GROUP BY plan;
COMMIT;
