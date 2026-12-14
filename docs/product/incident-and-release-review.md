# FixFlags product review and completion plan

See the [latest acceptance evidence](incident-and-release-completion.md) for checkout, worker and inbox results since this review.

14 December 2026. This review updates the [original plan](incident-and-release-plan.md), [35-item checklist](incident-and-release-checklist.csv) and [verification record](incident-and-release-progress.md). The [route inventory](relaunch-routes.csv) matches all 91 page and 154 handler source paths. A route entry describes a check to perform. It cannot certify the screen.

## The decision

Keep one paid promise. When an important part of a website breaks, the owner gets the affected page, what a visitor experienced, when FixFlags saw it, what to do first and a way to verify the repair. Uptime, page reviews and release checks have different schedules. An online homepage can coexist with a broken signup link.

The first experience is a free URL check. The owner can inspect the evidence and copy the repair before connecting anything. Paid monitoring requires explicit setup on an eligible website. A push provides context at zero scan cost. A successful production deployment can use one automatic check. GitHub stays optional. The baseline journey must pass without it.

## What the research changes

- [Oh Dear describes broken-link detection](https://ohdear.app/docs/features/broken-links-detection). The useful unit for a repair is the source page and the failed destination. Lead with the visitor action when the scanner can identify it.
- [Checkly shows the individual attempts behind a retry](https://www.checklyhq.com/blog/using-retry-insights-to-identify-flaky-checks/). Keep conflicting observations inconclusive. Preserve the request ceiling and measure the coverage lost to repeat attempts.
- [Sentry exposes files changed in release commits](https://docs.sentry.io/api/releases/retrieve-files-changed-in-a-releases-commits/). A website check has less evidence than a stack trace. Show a matching file as a place to inspect. Never assign blame to the last author or assume that the latest push reached production.
- [GitHub documents comparison limits](https://docs.github.com/en/rest/commits/commits#compare-two-commits). Treat a response at the file limit, an unavailable relevant patch or a non-forward comparison as incomplete. An empty search result should mean the search ran.
- [W3C guidance on status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) informs progress and failure feedback. Keep status changes available to assistive technology. Return focus to the initiating control when an owner cancels.

These sources inform product behavior. They provide no FixFlags conversion, revenue or retention evidence.

## Where each decision belongs

| Surface | Owner question | Primary action and evidence |
| --- | --- | --- |
| Homepage | What do I get now? | Enter a URL. The labeled example separates availability from a broken link. Expand to see a repair and observed recovery. |
| Overview | Does anything need me? | Prioritize confirmed problems. Distinguish a completed manual check from the first scheduled check. |
| Alert and Flag | What broke, when and why? | Show the response, affected action and next step. Use the same source observation in mail and detail. Display a previous pass only for a comparable destination. |
| Repair | What can I do? | Copy or preview the fix, publish, then recheck. Keep verification criteria near the action. A successful HTTP response can still contain a missing page. |
| Timeline | What changed? | Keep release history here. A matching deployment check can link here from an open Flag. Show deployment times and serving evidence separately. |
| Integrations | What access am I granting? | Connect one selected repository, review scope, open history or disconnect. Account sign-in authorization stays separate. |
| Settings and billing | What runs and what does it cost? | Show the selected site, cadence, allowance, activation, pause and access state. Never charge for a push or replay an accepted run as a second check. |

## Implementation and remaining work

Read the rows in order within each dependency chain. Work on the release integration can proceed independently of the URL-only pilot. Each checklist ID appears once.

| Priority and checklist IDs | Evidence in this checkout | Completion condition |
| --- | --- | --- |
| 1. Scope and price, A01 A02 A03 | Route inventory reconciled. Current offer reporting distinguishes the historical price. The retry sweep now targets eligible Watch alerts. | Reconcile infrastructure, provider attempts, storage, email, payment fees, support and refunds to one paid site-month. Report missing allocations explicitly. |
| 1. Failure and recovery, A05 B01 B02 B03 B04 B05 | Comparable public-link receipts feed Flag and email. Exact HTTP 404, 410 and detected missing pages with HTTP 200 have specific copy. Uptime retains separate confirmation and recovery evidence. | Run one controlled site through a healthy homepage, bad link, conflicting retry, renamed action, recovery and recurrence. Replay older evidence. A different path or an untested submission must stay unverified. |
| 1. First visit and navigation, B06 B07 B08 B09 | Homepage, setup vocabulary, documentation anchors and Flag layout updated. A verified deployment association gives the owner a Timeline link. Saving and paying remain separate from activation. | Check anonymous return, wrong-account claim, payment return, paused schedule and verification on the staged build. Inspect public metadata and published links. |
| 1. Delivery and support, B10 B11 B12 | Keyboard and layout checks cover the five states below. Lost admission responses recover the recorded run. A disposable backup was restored into a separate database. | Observe one alert and one recovery in a controlled inbox. Rehearse restart and rollback with the candidate images. Run the five-owner protocol, including phone, zoom and assistive technology. Require four unaided completions. |
| 1. Entitlement and access, D01 D02 D03 D04 | Paid admission and dispatch checks, replay keys, allowance limits and owner-scoped reads have local coverage. Disconnect targets the binding the owner actually reviewed. | Reconcile subscription creation, renewals, both discounts, expiry, failures, refunds and cancellations against signed provider records. Repeat downgrade and access removal while work is queued. |
| 2. Optional releases, C01 C02 C03 C04 C05 C06 C07 | Timeline owns comparisons. The server checks both deployment IDs, run context, order and revisions. Redacted query-dependent paths cannot match a literal destination. Stale results are discarded. Private source stays out of the result. | Use a selected-repository GitHub App on an owned host. Exercise signed duplicate and missed events, suspension, revocation, rollback and conflicting page markers. Confirm actual receipt retention and permissions. Measure useful matches and added cost before enabling more broadly. |
| 2. Purchase and release, A04 D05 D06 D07 D08 | Release switches remain closed here. The local fixture starts with a synthetic entitlement. | Complete one Stripe sandbox journey from checkout to verified recovery, renewal and cancellation. Obtain a qualifying Watch report, operational sign-off and actual cost reconciliation. Confirm live price, tax, legal terms, webhook, portal and rollback. Obtain approval before the limited live pilot. |
| 3. Business decision, A06 E01 E02 | Cohort code distinguishes exposure, payment, activation, refunds and later invoices. | Exclude fixtures and grants. Reconcile the first 50 eligible exposures and mature renewals. Interview owners about real alerts. Expand only where an integration improves resolution at an acceptable cost. |

## Economics and rollout

Retain the proposed $29 monthly pilot for one site. The weekly review, ten-minute availability checks and five combined deployment and integration checks per billing period remain bounded. This pass adds no new model calls, polling jobs or scheduled site scans. A file comparison is requested by the owner.

The previously reported $50.88 Railway cycle is shared infrastructure evidence. It cannot establish the marginal cost per monitored site. An 80% contribution target leaves $5.80 per full-price account, $4.35 with 25% off and $4.93 with 15% off. The existing $5.50 reserve already exceeds both discounted budgets. Do not promise those margins or expand discount distribution before reconciling actual costs. Preserve existing customer terms.

Apply through the concurrent ready-alert index before using the optimized sweep. Run the migration status and schema drift checks. Record candidate web and worker revisions together. Use the [release and rollback sequence](incident-and-release-progress.md#deployment-sequence). Keep the optional GitHub switch and live checkout independent.

## Repeatable evidence

Use a disposable PostgreSQL database and Redis, configured only for the local app and tests. The browser test requires a loopback URL and a database named with the execution verifier prefix and random 32-character hex suffix. Run the web server with local GitHub fixture settings, no delivery credentials and no external worker. Set the same isolated database for the test process.

```sh
FIXFLAGS_LOCAL_INCIDENT_REVIEW=1 E2E_BASE_URL=http://127.0.0.1:49348 \
  npx playwright test e2e/incident-and-release.spec.ts --project chromium --workers 1
```

The test signs in locally, opens a seeded alert, previews and copies the fix, checks the Timeline destination, cancels a disconnect, validates a folder, sends a stale comparison to the server, exercises a simulated comparison result, refreshes, disconnects the fixture and checks retained audits. It records homepage, open Flag, connected Integrations, Timeline and disconnected setup at 360 and 1280 pixels. It checks horizontal overflow and runs the selected axe WCAG A and AA rules. The browser blocks off-origin requests. The separate comparison integration test uses real database receipts and a simulated GitHub response.

The local PostgreSQL query plan initially visited 110 audit records in an empty notification sweep. The new index reduced this to one in the measured fixture, including 10,000 manual checks and 100 additional failed scheduled checks. The existing limit remains fewer than 50. The small database restore matched the source counts for migrations, audit rows and public indexes. Neither measurement predicts production latency or restore time.

The remaining provider and economic evidence needs Stripe test credentials and a controlled inbox, selected-repository GitHub credentials for that optional feature, the read-only Watch connection and reconciled costs. Production traffic, owner interviews, renewals and real revenue cannot be inferred from fixtures.
