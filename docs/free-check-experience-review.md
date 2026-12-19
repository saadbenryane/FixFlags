# FixFlags customer experience and release plan

December 19, 2026. Local review. The [product contract](product-prd.md), [design system](../DESIGN.md) and [storage runbook](release-evidence-runbook.md) own behavior and release procedures. This review records decisions and acceptance criteria.

A visitor should be able to answer four questions in order. What did the check find? When was it recorded? What should I do? How will I know it worked?

## Customer journey and acceptance criteria

| Step | What the customer needs | Acceptance check |
| --- | --- | --- |
| Homepage and use cases | A concrete example with a short explanation and one URL field in the hero | Open the example’s working link, deployment, failure, fix and verified destination. Distinguish checking the link from testing signup. Carry the same promise into search, pricing and help. |
| Submit | One request, even after a slow response | The initial cookie handoff admits one check. A queued request never claims an observation. Avoid additional browser slots, invented progress and model calls. |
| Wait | Evidence as soon as it is safe to show | Prioritize first-page response and metadata in the existing evaluation queue. Age older work into the same priority. Announce stage changes without moving focus. Pause polling in hidden tabs. |
| Read the preview | The visitor problem first, its evidence, then the next action | A broken page precedes secondary metadata findings. Preserve the actual check start, distinguish HTTP failures from missing pages and redirects, and identify unconfirmed coverage. A partial pass never implies a healthy site. |
| Recheck | Same site and a clear result after fixing a page | Preserve keyboard focus through the transition, recheck a recorded page failure once and reconcile lost responses. Verify both a narrow phone and desktop. |
| Save and sign in | Keep the same report and retain privacy | Explicit confirmation after verification. Return to the same Site. Preserve original captures, attribution, cost receipts and findings. A failed evidence read must leave the claim retryable and distinct from a plan refusal. |
| Review a Flag | See the timing alongside repair guidance | On both the panel and the full page, display the recorded Flag time if known. Prefer a more specific failure timeline when available. Never infer onset from the Flag’s creation or blame the nearest release. |
| Repair | Hand the right task to the person or tool doing the work | Test clipboard and file handoff, run an independent verification, and mark a recovery only with matching proof. Preserve incomplete and stale states. |
| Monitor | Understand scope before opting in | Keep manual checks available to free owners. Show the target, weekly review and ten-minute availability cadence before activation. Check authorization, alert preferences, pause, resume and failed delivery recovery independently. |
| Return and renew | Open a saved result or repeat a check without a surprise charge | Preserve signed access and renewed retry pairs. Verify private storage before removing database evidence. Rehearse expiry, detached-object cleanup and owner restoration. |

## Local evidence and priorities

**Before rollout, protect the report.** A check can show its final findings while the worker commits its last progress event. Keep the preview available throughout. Archive only after the task settles and the worker verifies its private copy. The [archive tests](../lib/audit/__tests__/preview-archive.integration.test.ts) cover active tasks, interrupted claims, corrupt reads and changes during transfer. The [signup journey](../e2e/anonymous-claim.spec.ts) also exercises a storage outage. The visitor can try again from the same account without submitting the URL again.

**Keep the first result useful.** In the [six-visitor rehearsal](../e2e/anonymous-capacity.spec.ts), each visitor got a distinct check, saw evidence before completion and retained an identical settled preview after compaction. The first result arrived in 6.5 to 16.0 seconds. Full completion took 74.6 to 94.0 seconds. All six cost receipts recorded zero model tokens and two PageSpeed attempts each. The service refused those attempts by design in this local test. This burst used controlled pages and shared local hardware. It establishes neither a latency guarantee nor a sustained daily throughput measurement.

**Close the loop visually.** The [homepage checks](../e2e/homepage-refinement.spec.ts) cover the example before hydration, light and dark themes, narrow layouts, 200% text, focus, contrast, reduced motion and the sample email. The [incident journey](../e2e/incident-and-release.spec.ts) follows an alert into the recorded finding, repair handoff and release history. The [mobile recheck](../e2e/anonymous-preview.spec.ts) uses a failing page, a private archive, reload and a keyboard retry on the same Site. Human comprehension and real notification delivery still need separate evidence.

**Keep storage proportional to active use.** The [expiry test](../lib/audit/__tests__/preview-retention.integration.test.ts) exercises 1,000 overdue originals. After each full batch, the worker can continue under the current lease for up to three batches total. It stops when work runs out or the lease ends. This preserves the five-minute schedule and 12-original transaction limit. Track the age of due work as well as the count. Claim renewals, saved reports and delayed object uploads change the space budget.

## Verification record

The local review covered 603 focused tests, 169 database and worker tests and 37 browser scenarios, counting the normal and interrupted signup paths separately. The browser scenarios included 31 homepage checks. [Monitoring and recovery](../e2e/customer-reliability.spec.ts) exercised a controlled checkout failure, a failed notification, the scheduled retry, a verified recovery, recurrence, a second recovery, the summary email link and disabling monitoring. The paid account used a local entitlement. Website, object storage, release and mail transports were controlled.

The 1,000-report expiry test needed 28 passes, equivalent to 140 scheduled minutes at full batches. The test invoked the passes consecutively. A transaction exceeded five seconds during a loaded run. The affected suites passed on a new database after isolating cleanup by test, with the same timeout. Production latency under load remains unverified.

The web build passed before the final worker retention and test changes. The worker bundle, type checks and affected suites passed separately. Generate a fresh integrated verification candidate before release.

## Release decisions

1. **Validate the same build locally.** Run the component, route, queue, PostgreSQL and browser checks against isolated data. Check narrow layouts, keyboard recovery, light and dark themes, and reduced motion. Review the rendered result alongside the tests.
2. **Validate the actual infrastructure before enabling writes.** On an authorized rollout, measure the whole database volume, transaction logs, archive backlog and worker wake time. Verify private object upload, read, denial and deletion. Apply additive migrations, deploy compatible readers, then enable the new writer. Preserve compatible readers during rollback.
3. **Keep commercial proof separate.** A local paid entitlement tests access. A signed provider payment, actual alert arrival and production release correlation require their own receipts. Keep public claims within those boundaries.
4. **Measure the promise in service.** Track admission to first evidence and completion separately for single visitors and bursts. Review missing observations, retry success, claims, monitoring activation, alert delivery and independently verified repairs. Use aggregate timings and counts. Keep report URLs, private evidence and identities out of analytics.
5. **Watch sustained capacity.** Compare live volume use with the 70% investigation and 85% urgent thresholds. Include claimed reports and independent records. Check that the oldest overdue archive clears after a burst. The [local rehearsal](release-evidence-runbook.md#private-preview-storage) models 1,000 daily anonymous previews. It cannot establish unlimited growth or latency on arbitrary sites.

## Research applied

[Better Stack’s incident workflow](https://betterstack.com/docs/uptime/working-with-incidents/) shows why evidence and history belong next to the action. FixFlags distinguishes detection from causation and repair from verification. [W3C status guidance](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) informs progress announcements. [Focus visibility](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) and [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) guide the narrow-screen and keyboard checks. [PostgreSQL vacuum behavior](https://www.postgresql.org/docs/16/routine-vacuuming.html) informs the decision to measure peak storage and reuse separately.
