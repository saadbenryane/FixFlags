---
status: supporting
authority: product
reviewed_at: 2026-12-13
supersedes: []
---

# FixFlags business model

The accepted direction is one Site product. [Business and plan strategy](../knowledge/strategy.md) owns the rationale, [the product masterplan](product-masterplan.md) owns the launch gate, and [monitoring access](../lib/billing/monitoring-access.ts) determines eligibility for recurring work. [Plan code](../lib/billing/plans.ts) owns existing plan behavior. The [commercial validation plan](product/commercial-plan.md) proposes a separate pilot pricing hypothesis.

## Public packaging

Free beta includes one saved website, manual checks and verification. Paid monitoring adds scheduled checks, HTTP uptime and change emails. New enrollment is waitlist-only. Existing paid subscriptions, paid-plan trials and time-limited paid-plan grants require explicit monitoring opt-in. Count grants and trials separately from paying customers.

The proposed $19 one-site subscription is an internal experiment. Require a reconciled cost baseline and test-mode checkout and reversal evidence before selling. Earlier tier and add-on figures remain compatibility data. Preserve waitlist source and plan intent.

Internal plan identifiers remain `FREE`, `BUILDER`, and `TEAM`. Internal 3/30/90 review pools and legacy deep-review fields are compatibility and enforcement details, not customer packaging. Existing subscribers and price-bound allowances must be migrated explicitly, never silently repriced or downgraded.

## What the customer buys

FixFlags looks after a website and the journeys the business depends on:

- broad live analysis that produces evidence-backed Flags;
- a clear Fix handoff without pretending work is complete;
- fresh, relevant verification after a change is published;
- ongoing Watch at the plan's honest cadence;
- connections that enrich the same Site instead of creating another product.

Plans change the monthly website-check allowance and available triggers, not evidence standards. The allowance counts website runs, not individual technical checks. Do not promise unrestricted page counts, unlimited Sites, continuous detection, an SLA, or unshipped integrations as available features.

## Economics gate

The October $12 ceiling reflected a single $49 Site. Account-level bundles have different realized per-Site prices at capacity. Recalculate the ceiling by bundle using reconciled direct service, support and payment costs. Measure the whole execution cohort and allocate actual infrastructure. Keep the evidence standard fixed when adjusting cadence, scope or price.

## Parked products

Repository scanning, deployment hooks, and the old Product Review / Finish Plan product model are not customer offers. MCP, API keys, and the CLI bridge are now Site/Outcome access paths included with the account, not paid review-credit products. They must not be marketed as production-proven until the exact-client canary gate passes. Paid checkout remains closed.
