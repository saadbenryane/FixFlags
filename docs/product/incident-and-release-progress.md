# FixFlags incident and release evidence

See the [latest acceptance evidence](incident-and-release-completion.md) for checkout, worker and inbox results since this review.

14 December 2026. Local implementation on the working tree based on `1e9ad98a1`. The [plan](incident-and-release-plan.md) remains a record of the proposal. The [checklist](incident-and-release-checklist.csv) records all 35 decisions and outstanding evidence. The [route inventory](relaunch-routes.csv) covers 91 pages and 154 handlers. Source coverage alone does not establish visual acceptance.

The [completion review](incident-and-release-review.md) records the follow-up research, browser findings and acceptance conditions for every checklist item.

## What the owner can learn

1. **A page stopped responding.** The uptime alert and history distinguish the last known successful response, initial failed check, confirmation and observed recovery. A previous success must come from the same target and monitor generation. Old incidents retain unknown dates. A server error prompts a log review. TLS, DNS, missing pages and redirects have different remedies.
2. **The website opens but a link fails.** Website reviews prioritize recognized public actions within the existing request limit. A retained failed destination has priority. Where budget permits, one important action reserves a repeat GET. Conflicting responses stay inconclusive. An owner can see which link failed and how to repair it. A single same-origin 404 or 410 can lead the alert with its path, response and remedy. The previous pass is shown only with matching parent and current HTTP evidence, including the source page, destination context and detector version.
3. **A release may explain a change.** A GitHub push adds context without a scan. A successful production deployment for the connected origin can request a check. A page can corroborate a revision via its response header. A requested comparison highlights files that added the observed missing destination. It never writes code or asserts blame.
4. **The owner published a fix.** An eligible deployment can run a check. A manual recheck stays available. Existing recovery rules require fresh, comparable observations. A removed link, unrelated successful request, deploy receipt or missing evidence cannot verify a repair. Opening a route does not verify that a quote was sent.

## Decisions and limits

- Keep the manual check free. Saving or purchasing alone does not start a new schedule. Current Pro terms are $29 per month for one website, weekly reviews, ten-minute HTTP checks and five combined deploy and integration checks per account billing period. Existing paid terms, eligible trials and active monitoring grants continue under their own policy. An explicit pause stops automation. A queued automatic request retired before starting because access ended releases its allowance slot.
- The 20% direct-cost targets are $5.80 at full price, $4.35 after 25% off and $4.93 after 15% off. The 30-day scenario includes 4,320 HTTP slots, up to five weekly reviews and five automatic checks. It does not price a probe as a full review. Reconcile overages, retries, provider attempts, infrastructure, evidence storage, mail, payment fees, support, discounts and refunds against actual receipts. Do not count a cost allocated to a run twice. Missing data cannot establish margin.
- Admin reporting separates eligible live offer exposure, a 14-day decision period, paid invoices, subsequent activation, linked refunds and later invoices. A second invoice requires renewal verification. Missing or blocked client events can undercount exposure. Check internal traffic, identity links and invoice attribution before treating the cohort as market evidence.
- The existing Watch gate remains intact. The additional schedule report uses the existing five-minute overdue tolerance for the first attempt. Missing schedule receipts are separate and never qualify as on time. Full coverage requires a completed full report and conclusive evidence for all selected Outcomes. These measures cover recorded requests. A missed schedule with no request requires the operational gap check.
- A different URL is a different responsibility until its meaning is proven independently. The current version cannot automatically prove that a replaced button opens the intended form. A desktop HTTP result cannot verify a mobile interaction. The availability and Outcome histories retain their existing separate identities.
- Use one deployment trigger per logical release. Generic and Railway receipts replay the same stable ID within a website. A GitHub deployment uses its own provider ID. Where providers supply unrelated identifiers, a common commit alone cannot distinguish a duplicate from an intentional redeploy. Do not enable overlapping triggers for that website without an explicit ID mapping. Railway requires an owned matching host and enabled Outcomes. Its caller-supplied metadata is insufficient to verify the serving revision.

## Deployment sequence

1. Preserve a restorable backup and record the candidate commit, web image, worker image, migration head and current switches. Rehearse restoration in isolation. Apply the additive migrations in order with `npm run db:deploy`. They add the nullable uptime last pass, release bindings and checks, release synchronization and retention indexes, then the concurrent ready-alert index. Check `npm run db:check` and `npm run db:drift`. Deploy compatible workers and web together. Keep checkout and optional GitHub release ingestion closed during validation.
2. For a controlled GitHub test, create a separate GitHub App. Use the callback `/api/integrations/release/callback` and webhook `/api/webhooks/github` on the same HTTPS application origin. Enable read-only metadata, deployments and contents. Subscribe to push and deployment status, and verify installation and repository removal deliveries. Select a controlled repository only. Keep existing account OAuth credentials separate.
3. Set the server-only `RELEASE_APP_ID`, `RELEASE_APP_SLUG`, `RELEASE_APP_CLIENT_ID`, `RELEASE_APP_CLIENT_SECRET`, `RELEASE_APP_PRIVATE_KEY`, `RELEASE_APP_WEBHOOK_SECRET` and the existing encryption key. Use the same configuration on the web and workers. Enable `RELEASE_APP_ENABLED=true` only in the controlled environment. An authorized owner with monitoring on must connect explicitly from Integrations. A folder filter narrows the output of a comparison. It does not restrict GitHub's response to a subdirectory.
4. Configure the host to report a successful production deployment with a full commit SHA and the exact HTTPS website origin. If available, return the full SHA as `X-FixFlags-Revision` on public page responses. A missing header leaves that version unconfirmed. A conflicting header blocks suggestions. Client, provider and observation times remain distinct.
5. Replay a signed deployment twice. Confirm a single receipt, run, usage slot and notification. Test the missed-event path independently. Reconciliation polls up to three eligible bindings per minute, schedules each for another look after 30 minutes, inspects the latest 20 deployments and reads up to three recent production statuses. The one-hour freshness limit excludes old releases. A suspended installation, disconnect, pause, superseding release, expired grant or changed target must stop inappropriate work. Verify access again as a different owner. Confirm that revoking access still works after a downgrade.
6. Keep live Stripe enrollment closed until signed fulfillment, terms, promotions, tax, cancellation, delivery, recovery and reliability pass. Use the [Stripe guide](../stripe-setup.md). A live invite needs both ordinary eligibility and membership in the fixed `STRIPE_PILOT_OWNER_IDS` list of up to ten owners. A missing or oversized list denies new live invitations. Never rotate this list to expand enrollment without reviewing open checkout sessions, active accounts and settlement.

## Rollback and support

Turn off `RELEASE_APP_ENABLED` on web and workers to stop new GitHub intake, polling and comparisons. Retain the webhook secret to honor revocations. Disconnecting a site removes its GitHub binding and release history. Daily retention removes deployment receipts and latest push evidence older than 30 days. Existing audit, payment and delivery records keep their separate policies.

Close new checkout with `STRIPE_PAID_OPEN=false` and keep the public build aligned. Preserve portal access, webhook processing and existing subscriptions. For a worker regression, stop new admissions, allow current provider claims to settle, inspect outstanding delivery leases and usage receipts, then restore the previous compatible web and worker together. Leave additive columns in place. Avoid replaying messages with uncertain provider acceptance. Verify the correct target, time window, paid entitlement, remaining quota and delivery record before asking an owner to retry.

## Acceptance packet

Use an owned fixture and an isolated buyer. Keep source code, credentials, full URLs with parameters and recipient details out of review notes.

| Area | Scenario | Required evidence |
| --- | --- | --- |
| Discovery and claim | Free check, anonymous return, wrong account, interrupted signup, save and reopen | Same private observation available only to the authorized viewer. No schedule starts. |
| Purchase and setup | Decline, retry, both discounts, expiry, duplicate webhook, payment, opt-in, pause and resume | Reconciled ledger, receipt, schedule, first result and allowance. Include a buyer who never activates. |
| Availability | Confirm a 503, recover, then interrupt the observer | Last pass, first failure, confirmation, useful advice and one recovery email. A missing observation stays unknown. |
| Link | Keep the homepage online, fail a quote link, retry ambiguously, repair it, then recur | Alert, Flag, technical instructions, same-scope verification and history agree. A renamed link needs separate proof. |
| Releases | Push, preview, failed build, multi-commit release, overlapping releases, rollback, unrelated change, suspension and removal | No push consumption, correct scope, one admitted check, no invented cause and no stale private results. |
| Presentation | 360 px phone and desktop, dark mode, keyboard only, zoom, reduced motion, long paths, empty, loading and error states | Readable next action before detail, no duplicate facts, reachable controls and focus restored after dialogs. Check real email clients. |
| Continuity | Worker loss, failed delivery, period rollover, replacement site, failed renewal, payment recovery, refund and cancellation | No duplicate send or debit. No automatic work without access. Verify backups restore and old links survive. |

Ask five unfamiliar owners to check, save, activate, explain an incident, choose a repair and verify it. Record success and confusion verbatim. Require at least four unaided completions. Then review the candidate's 14-day Watch window, at least 100 qualifying requests, the existing gates and separate 99% timing and comparable coverage targets. Require actual cost receipts. The founder decides whether to open the fixed pilot. Use first settlement, mature exposures, actual renewals, incident accuracy and support burden for expansion.

## Verification in this workspace

The tests use disposable PostgreSQL and Redis, controlled site observations and simulated external responses. No production deployment, live payment, provider installation, real email or customer recruitment is represented here. The local browser test uses a seeded owner and a simulated GitHub comparison. The local environment lacked Stripe credentials, the GitHub App configuration and the read-only production Watch URL. Provider and customer acceptance remain open.

### Follow-up review

- The 646 focused checks across 38 files passed with disposable PostgreSQL and Redis. The worker checked a local demo store, then verified the repaired Flag with fresh evidence. An interrupted release recovered its admitted run without another debit.
- Local Chromium passed the keyboard journey with zero horizontal overflow and no violations in the axe rules checked on five screens at both 360 and 1280 pixels. Screenshots are available in the local output directory. The separate GitHub route test covered a provider response racing another deployment.
- The migration head is `20261214123000_ready_watch_alerts`. All 177 migrations are applied locally with no Prisma drift. The measured empty sweep inspected one audit. A local dump restored in another database with matching counts for migrations, audit rows and public indexes.
- TypeScript, focused ESLint, whitespace, UI and copy drift checks passed. The four billing checks also passed after aligning the allowance panel with the shared card radius. These runs overlap the earlier checks.

### Earlier local results

| Check | Result |
| --- | --- |
| Database | Three new migrations applied in two isolated databases. Migration status current through 176 migrations. Prisma reported no schema differences in either database. |
| Admission, deployments, mail, billing, monitoring, access and interface checks | 571 passed across 32 test files. Includes provider budget contention and the fifth combined release admission race. |
| Uptime workers, notification, marketing, activation and repair checks | 502 passed across 42 files. The 19 private uptime read tests require the separate execution database and were skipped in this run. |
| Private read authority and live offer eligibility with simulated Stripe configuration | 21 passed, including all 19 tests skipped in the uptime worker environment. |
| Route coverage | All 245 unique page and handler paths have a disposition and acceptance check. |
| Static checks | TypeScript, ESLint on changed TypeScript files and the Git whitespace check passed. |

These are overlapping focused suites. A simulated provider response establishes local application behavior only. The component environment does not implement browser scrolling. The follow-up browser journey covers selected screens. Human and physical-device acceptance remain open.
