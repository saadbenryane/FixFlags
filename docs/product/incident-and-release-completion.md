# FixFlags completion review, 14 December 2026

The [35 decisions](incident-and-release-checklist.csv) remain the acceptance list. This update follows the [design review](incident-and-release-review.md) and the [original plan](incident-and-release-plan.md). Each proof below is limited to the environment used.

The [owner journey review](owner-journey-review.md) maps the next checks to these decisions and describes how the alert, Flag and schedule fit together.

## The experience to protect

1. **Check a website.** Show the address and what the free check covered. Keep private findings behind ownership. During signup, identify the website before adding it. An expired or deleted claim must never open another owner's report.
2. **Decide whether to pay.** Billing owns the amount, discount duration, renewal price and subscription. Site settings own monitoring. Saving the site and paying both leave recurring work off. Choosing weekly monitoring explains the full review and the separate ten-minute availability check. Pausing monitoring leaves billing unchanged.
3. **Understand a problem.** Overview points to the priority action. The Flag owns what failed, the last observed success, the first failure, confirmation where available, supporting evidence and the next step. Show uncertainty when a cause or exact onset is unknown. A commit alone proves neither deployment nor cause.
4. **Verify the repair.** A repeat of the same failure keeps the original Flag open even if the new finding has a different ID. Scope, failed check and the worker's explicit link must match. A different finding, partial review or unrelated release cannot establish recovery.
5. **See the history.** Timeline owns release comparisons and check history. One alert should link back to private evidence. A recovery should say what was checked again. Keep both usable without connecting a repository.

## What changed after research

- [Stripe discount duration](https://docs.stripe.com/billing/subscriptions/coupons?locale=en-GB) and the redemption deadline are separate. Verify both before offering a discounted checkout. Use [sandbox clocks](https://docs.stripe.com/billing/testing/test-clocks) to see what the next invoice collects.
- [GitHub deployment statuses](https://docs.github.com/en/rest/deployments/statuses) can change over time. Keep repository access optional, record the deployment status and verify the serving version. Suppress a comparison if the evidence cannot identify the running revision.
- [Checkly's retry analysis](https://www.checklyhq.com/blog/using-retry-insights-to-identify-flaky-checks/) illustrates how a successful retry can conceal instability. Retain attempts, distinguish an inconclusive observation from an outage, and track cost and timing across retries.

## Evidence and remaining decisions

**A01, B06, B07, B08, B09, B11.** The inventory covers 91 pages and 154 handlers. The first activation action names the consequence and requires a frequency. The browser flow explicitly accepts the named site, checks that the free account is denied, and checks for zero schedules before consent. Complete the independent review with five unfamiliar owners. At least four should reach the correct diagnosis and verify recovery unaided. Record where they hesitate, including on a phone. Automated checks cannot supply those observations.

**A05, B01 to B05, B10, B12, D04.** A disposable database and the real uptime state machine processed controlled HTTP 200, 403, 503, confirmed 503 and 200 observations. The unknown result and first failure sent no alert. Replaying the confirmation and requesting each delivery twice resulted in one attempt per receipt. The controlled FixFlags inbox received one outage and one recovery, both naming the site and the original 503. These were synthetic observations and local destinations. Keep the separate link redesign, redirect, mobile-only and ambiguous recovery matrix, restart and rollback checks, and cross-account private access checks in the release review.

**D01, D02, D03, D05.** A local app and signed Stripe sandbox events exercised a declined card, a successful $29 subscription, repeated checkout, billing portal, activation, pause and resume. Two test clocks covered late purchases at $21.75 and $24.65 and subsequent $29 invoices. A failed renewal removed access. Settling the invoice restored it. A full refund produced its own ledger entry and did not cancel the subscription. Scheduled cancellation removed access at period end. These are separate controlled scenarios. No live customer was charged.

**A02, A03, A04, D06.** Measure a complete 14-day window with at least 100 qualifying scheduled executions. Require at least 99% terminal completion, review 99% on-time and comparable coverage separately, then check alert delivery and actual spend. At weekly cadence ten sites generate roughly 20 reviews in two weeks. Exclude pings, retries and manual scans from that denominator. Keep collecting eligible volume until the threshold is met. Use a read-only production report. Reconcile execution, infrastructure excluding counted compute, evidence, email, payment and support costs once per site-month. At the 20% direct cost target, the monthly ceilings are $5.80, $4.35 and $4.93 before adjustments to realized revenue. The historical $50.88 infrastructure bill alone cannot establish unit costs.

**C01 to C07.** Before enabling GitHub, use a real selected repository to verify consent, failed and preview deployments, success followed by a rollback, out-of-order events, competing revisions, revoked access during queued work, redaction and deletion. Compare the exact served revisions and verify that duplicate deliveries consume one allowance. Leave this optional feature disabled until that proof exists.

**D07, D08.** Validate the live account, tax, terms, portal, price, signed events and applicable promotions against the [billing runbook](../stripe-setup.md). The broader commercial profile also checks the optional ability to create, verify, use and remove a test account on a monitored site. That capability is disabled. Ordinary FixFlags signup and the monitoring readiness profile are independent of it. Keep enrollment closed until the reliability, commercial and owner review conditions hold. Obtain founder approval for up to ten invitations. Reconcile the first real settlement and entitlement before widening.

**A06, E01, E02.** Exclude internal accounts, fixtures and grants. Review 50 mature eligible exposures, 14-day purchase and activation, incident usefulness, refunds, churn and the first ten renewals. Select the next integration from unresolved incidents and measurable improvement in resolution time relative to cost.

## Integrated browser run

A seven-minute Chromium run on the local production build passed with a single paid sandbox buyer. It used a disposable database, Redis, the real worker, Stripe-hosted checkout and a signed local Stripe listener. The website, signup mail, storage and worker email transport were controlled. The first weekly check succeeded with the owner signed out. A broken checkout produced a Flag. After a controlled delivery rejection the app waited five minutes and delivered one alert. Another account could not open the private evidence. A separate copy of that alert reached the real QA inbox, where its link returned a signed-out browser to sign-in with the Flag destination intact.

The owner copied the instructions, rechecked an unchanged failure, got an inconclusive result on insufficient evidence, and verified the repair. The same problem returned, opened a distinct Flag, and was verified again. The weekly digest linked to the second recovery. Turning off monitoring stopped both schedules. The mobile accessibility scan reported zero violations for the tested rules on the Flag screen. Screenshot review identified generic checkout copy and a partially clipped copy confirmation during viewport changes. These are covered by follow-up checks.

This exercise did not process a shopper payment, use a live subscription or prove production delivery. Renewal, cancellation and the external uptime inbox exercise ran separately. Keep D05 open for one uninterrupted provider-backed run covering the full lifecycle. Use the same owner record through verified recovery and cancellation, including externally delivered messages. Keep test accounts out of conversion and revenue reports.

## Final verification

The full paid browser journey passed again on `644244d4` with an additional assertion for the exact checkout explanation and the entire mobile copy confirmation inside the viewport. The mobile Flag scan returned no violations for the selected WCAG 2.0 and 2.1 A and AA rules. During this run the test buyer scheduled cancellation in Stripe's hosted portal. The signed local snapshot retained active access and matched the portal's January 14, 2027 end date. Cleanup removed the matching disposable Stripe customer. The separate clock test above proved revocation at period end.

The expanded local checks passed 958 tests across 65 files, including native checkout probes, migrations on a disposable database, billing, webhook handling, ownership and recovery. A subsequent copy review changed the receipt labels to distinguish the observed failure and time until verification from the unknown moment a developer actually repaired the site. The receipt has its own component tests.
