---
status: supporting
authority: product
reviewed_at: 2026-12-13
supersedes: []
---

# FixFlags relaunch implementation and evidence

December 13, 2026. This record separates the local candidate from the deployed service. The [review plan](relaunch-review.md) describes the experiment. The [route register](relaunch-routes.csv) tracks 91 pages and 149 handlers. Each partial result names the evidence collected. Pending entries remain unverified individually.

## December 13 follow-up review

The [completion plan](completion-plan.md) maps the remaining work, updated research, interface decisions and evidence required to close each package. The follow-up changes prioritize results before monitoring, reserve zero counts for verified clear coverage, distinguish suspended schedules, route owners to the correct settings section and clarify free versus paid entry. The cost view now compares weekly and daily assumptions. Route references have been indexed again using handler imports and more specific journey paths. The earlier PDF and browser observations predate these changes. The local review includes an [interactive plan and route index](../../output/relaunch/FixFlags-Completion-Plan.html) and a [sortable CSV export](../../output/relaunch/FixFlags-Review-Index.csv). These generated files are local to the review workspace.

The rolling readiness window requires 100 scheduled requests in 14 days. Ten sites running weekly cannot meet it alone. Keep real trial activity, test traffic and collected subscription revenue distinct.

## Decision and release impact

Keep one saved website, manual checks and independent verification free during beta. Reserve recurring work for a paid plan. Joining the waitlist never starts monitoring or collects payment. A paid owner must opt in. The pilot price is an internal hypothesis.

| Active Site owner | May start or resume | Previously enabled schedule |
| --- | --- | --- |
| Free, including open beta and staff | No | Suspended |
| BUILDER or TEAM with ACTIVE subscription | Yes | Eligible |
| BUILDER or TEAM with TRIALING subscription | Yes | Eligible during trial |
| Current unrevoked grant of BUILDER or TEAM | Yes | Eligible until expiry or revocation |
| Expired, cancelled, unpaid or past due without another qualifying right | No | Suspended |
| Cadence grant alone | No | Suspended |
| Inactive account or removed website | No | Ineligible |

Use the owner's rights when someone else is operating a website. A pause survives changes of plan. Losing access retains the previous intent and history. Returning to a qualifying plan can restart an enabled schedule. A run already executing can finish. The new rules stop admission of fresh automatic work, including previously queued work checked before execution. Manual work has its own admission rules.

**Before deploying** count affected schedules, notify existing owners of the change and resumption behavior, and document their pause option. Deploy compatible web and worker builds together. Check that Free stays off across scheduling, queued execution, uptime and notifications. Check an eligible control, cancellation, expiry, restoration and pause. Stop rollout on unauthorized work or missing alerts. A rollback to legacy workers can restart free jobs. Quiesce recurring dispatch before reverting and verify access before restarting. This change introduces no schema migration, mass schedule rewrite, automatic charge or price remapping.

## A. Baseline and costs

At the December 13 inspection, Railway web and worker reported revision `233d027b0`. Free launch readiness passed. Commercial readiness remained blocked, including disabled `automaticAccounts`. These observations predate this working tree.

| Evidence | Amount | Use |
| --- | ---: | --- |
| Railway project usage, Nov 2 to Dec 2 | $50.88 | Previous infrastructure period |
| Railway project usage, Dec 2 to Dec 13 | $14.12 | Partial period |
| Proposed single-site monthly revenue | $19.00 | Scenario only |
| Maximum direct spend at 80% margin on $19 realized revenue | $3.80 | Scenario only |
| Reconciled production cost per monitored site | Unknown | Blocks pricing decision |

Project spend includes shared workloads and excludes separately billed model usage. Do not divide by account count. Retain failures, retries, storage, uptime and idle infrastructure when allocating direct costs. Keep compute already priced per execution out of the shared allocation. Free manual work can still consume browser capacity and model credits. No new global AI spend cap has been imposed.

The admin analytics view separates sites by subscriptions, trials, temporary grants, suspended schedules and pauses. An active schedule count cannot establish collections. The weekly model budgets up to five reviews per 30 days. The daily sensitivity check models 30. Both report 4,320 normal uptime slots separately from review cost and the older readiness benchmark. Incomplete measurements leave the result unknown.

Run `npm run --silent monitoring:margin < reconciled-month.json` with a reconciled USD month, unique pseudonymous site keys and integer cents. Use recognized revenue after adjustments and avoid subtracting payment fees twice. The following synthetic input exercises the calculation.

```json
{
  "offer": "monitoring-one-v1",
  "month": "2026-12",
  "reconciled": true,
  "sites": [
    {
      "siteKey": "example",
      "netRevenueCents": 1900,
      "executionCents": 200,
      "infrastructureCents": 50,
      "evidenceCents": 10,
      "emailCents": 10,
      "paymentsCents": 70,
      "supportCents": 30
    }
  ]
}
```

The sample returns $3.70 direct spend and 80.53% margin. Exit code 0 meets the target, 1 exceeds the budget and 2 rejects incomplete or invalid inputs. All three paths were exercised locally. The tool trusts the reconciliation supplied by the operator. It cannot establish a paid cohort or verify invoices.

The production Watch read URL and Stripe secret were unavailable in the local launch environment. No production funnel, live recipients, pilot spend authorization or per-site invoice reconciliation were inferred. Obtain a read-only Watch snapshot using the designated release environment, reconcile provider and payment records, and set an external pilot budget before running paid traffic.

## B. Product proof

- The homepage shows a broken signup destination and a concrete repair. Pricing separates a free check from a single monitoring waitlist. Existing subscriptions, add-on identifiers and waitlist records remain intact.
- A normal login with one website opens its board. Explicit return destinations and multiple-site navigation keep their own routes. Saving a result leaves monitoring off.
- An eligible owner can start weekly monitoring for the displayed target. A stale target fails closed. The first check is a request, separate from its eventual result. The settings page supports changes, pause and resume. Uptime checks have a separate ten-minute clock.
- A broken destination, a healthy control, disappearance of a link and recurrence have focused evidence cases. A missing link alone cannot prove recovery. A reachable page cannot prove a successful signup or payment.
- The local review packet in `output/relaunch/FixFlags-Product-Review.pdf` contains desktop and phone screenshots and seven rendered email examples. The first weekly activation queues a receipt alongside the saved schedule for eligible, verified owners with alerts enabled. It shares the existing getting-started email worker. Each owner and target revision gets one setup receipt. Stale receipts expire after six hours. No live email was sent.

**Local results.** Type checking, ESLint on changed TypeScript and whitespace checks passed. The focused unit and component run passed 779 tests. A clean PostgreSQL run passed 365 tests covering scheduling, access changes, delivery, claim and recovery. Additional runs covered admin counts, provider budgets and queue admission. The uptime run passed 247 tests. Its 19 database-only cases passed separately in the database cohort. All 17 grouped recovery integration cases passed. A subsequent 151-test run covered scheduling and delivery, including competing weekly receipt workers, stable retry bodies and keys, cancellation, pause, target change, muting, removal and recipient change. Runs overlap.

The isolated browser exercise used disposable accounts, PostgreSQL, Redis and a local Next server without provider credentials. At 1440 and 390 pixels the reviewed pages fit horizontally. Free activation returned HTTP 400. A paid owner received HTTP 200 and a persisted weekly schedule. Pause and resume worked. Cancellation removed active access. This used seeded accounts. It does not establish independent customer onboarding or one uninterrupted live journey from URL entry through delivered email and recurrence.

**Remaining proof.** Confirm real activation email acceptance and inbox placement. Record a controlled complete journey including initial claim, the first useful result, timing, non-comparable observations, alert, repair, recheck, recurrence, delivery and cost. Have five unfamiliar website owners try it. At least four should activate the test monitor and understand their result unaided. Review the evidence and remaining effort before committing pilot funds.

## C. Reliability and operations

Complete the remaining route reviews, recovery rehearsals, support procedures and capacity tests. Confirm real inbox receipt, duplicate suppression and no false recovery. Observe a full 14 days with at least 100 scheduled requests, 99% comparable completion and 99% on-time checks. Preserve every existing Watch readiness check. Review late work, quiet weeks, alerts, losses and cost outliers individually. Local fixtures cannot satisfy this observation window.

## D. Purchase and first renewal

Keep checkout closed to new customers. After cost, reliability and usability acceptance, rehearse test-mode purchase, repeated webhooks, failed payment, cancellation, restoration and refund. Preserve legacy price IDs and entitlements. Obtain release authorization before enabling a limited cohort. Count unique eligible owners exposed, purchases within 14 days, actual collections, support, cancellations and first renewals separately. Start with at most ten paying accounts. Pause expansion if none of the first 50 eligible owners purchases within the window.

## E. Expansion

Review the first ten subscriptions due for renewal. Target at least eight renewals, 80% blended realized margin and a bounded high-cost tail. Repeat with a larger cohort before scaling distribution or adding multi-site offers. No customer conversion, retention, margin or revenue result is claimed here.
