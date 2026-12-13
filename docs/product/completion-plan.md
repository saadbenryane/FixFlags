---
status: supporting
authority: product
reviewed_at: 2026-12-13
supersedes: []
---

# FixFlags completion plan

**Decision for December 13, 2026. Keep enrollment closed. Prove the repair loop before selling monitoring.** Preserve the current Site, evidence, billing and worker infrastructure. Start with owners of live commercial websites who would otherwise discover a broken customer link from a complaint.

A useful first visit ends with a specific finding and a way to verify the repair, or a precise account of what worked. A useful subscription means the owner can leave, receive a meaningful alert, fix the problem and know if it returns. One owner's account of passive monitoring supports that job. Demand at a specific price remains unproven.

This is the execution companion to the [masterplan](../product-masterplan.md) and [23-section review](relaunch-review.md). Use the [evidence ledger](relaunch-progress.md) for historical observations, the [route register](relaunch-routes.csv) for individual surfaces, and the [interface contract](../workspace-interface.md) for UI behavior. The review covers the local changes on top of `233d027b0`. A passing local check does not confer production acceptance.

## 01. What would convince us

The homepage responds. The pricing page still loads. Its **Get started** link opens a missing signup page. That is the first case to prove across the product.

1. An unfamiliar owner pastes the URL. The public preview identifies the button, source, destination, observed response and time. A screenshot helps when available. A failed capture cannot create a successful observation.
2. The owner signs in, explicitly saves that exact check and sees its evidence without paying for another run. They can copy a fix immediately. Leaving without saving creates no monitor.
3. A Free owner can manually recheck. A paid owner opts in to a named target, sees the frequency, understands what will be checked and can pause in one place. The first scheduled result must arrive from an actual worker.
4. Break the link after a healthy baseline. Confirm the failure with the appropriate check. Send one useful message. Its private link returns the authorized recipient to that incident. A still-open outage creates no repeated first alert.
5. The owner publishes a repair externally. Rechecking the same path independently proves that the destination opens. Removing the button, losing access, changing the target or failing to collect evidence cannot verify the repair. Opening the page proves nothing about completing signup.
6. Break it again. A new observation reopens the issue with its history and one new alert. A quiet week summarizes actual coverage, verified changes, gaps and the next scheduled check. No successful observation means no all-clear.

**Acceptance artifact.** One redacted chronology joins the original check, owner claim, project, target revision, scheduled request, execution, source observation, Flag, email acceptance and delivery, repair, verification and recurrence. Include timestamps, attempt counts, billable work and screenshots. Repeat with a healthy control, an unreachable target and an interrupted worker. Keep provider simulation, controlled real inbox and production evidence separately labelled.

## 02. Research that changes the product

- [UptimeRobot pricing](https://uptimerobot.com/pricing/) advertises 50 monitors with five-minute checks on Free. A ten-minute HTTP probe by itself is a weak reason to subscribe. Lead with the failure a green uptime indicator can miss.
- [Oh Dear pricing](https://ohdear.app/pricing) lists two sites at €15 per month. Its [schedule documentation](https://ohdear.app/docs/faq/how-often-are-checks-performed) separates frequent uptime checks from daily link checks. Its [link checker](https://ohdear.app/docs/features/broken-links-detection) distinguishes a timeout from a confirmed error. Display separate clocks for availability and website review, and demonstrate evidence beyond reachability before asking for $19 per site.
- [Checkly alerting](https://www.checklyhq.com/product/alerting/) describes retries, thresholds and recovery messages. Owners should see what failed, how it was confirmed and what to do. Test flapping failures and internal capacity issues. Avoid importing an operator console into onboarding.
- [WP Umbrella’s 2025 review](https://wp-umbrella.com/blog/2025-yearly-review/) reports $110,000 MRR in a WordPress maintenance business. It supports a market for ongoing care. Its customers, scope and pricing do not predict FixFlags conversion. Measure single-site renewal before expanding into agency features.
- [W3C text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) and [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) provide measurable design checks. Test the rendered controls and assistive output as well as the design tokens.

## 03. Current findings and decisions

| Observation | Consequence | Action |
| --- | --- | --- |
| Earlier phone and desktop fixtures led with a monitoring offer, then zero Flags without a complete result | The owner had to interpret silence before seeing value | Changed locally. Results and urgent work lead. Only a current clear result can display zero. Checking stays in the header. |
| Saving and opting in were blurred across entry copy. An alert link opened the schedule section | Customers could expect unattended work for free or miss their preferences | Changed locally. Shared manual and setup wording, direct notification link, distinct saved-schedule management. |
| The admin model priced 30 runs while quick setup selects weekly | A daily estimate could be mistaken for the actual offer | Changed locally. Separate scenarios, HTTP volume, missing evidence and full-cost reconciliation. |
| Earlier browser proof used seeded owners. The activation spec still creates a default account and expects an older monitoring dialog | No current proof of the complete purchase-independent onboarding loop | Repair the fixture and exercise both real authorization decisions in work package 2. |
| The shared registry accepted a broad URL prefix as a test reference | One Site journey could look like coverage of unrelated endpoints | Changed locally. Index real handler imports and more specific URL references. Treat references as leads only. |
| The approved orange token with white text measures approximately 3.13 to 1 | Normal-sized brand text fails the 4.5 to 1 minimum on that solid fill. Static design guards miss this. | Resolve the shared design rule in work package 4. No blanket brand change has been made. |
| The local CLI requests version 1.0.5. The registry returned 1.0.4 as latest and no manifest for 1.0.5 | A published installation promise would be premature | Keep public CLI acquisition closed. Recheck the exact release artifact and provenance before promoting it. |
| Free checks can still consume browser and model capacity. Provider mode alone supplies no measured application ceiling | Paid-only monitoring cannot by itself establish margin | Measure and bound every execution class before increasing traffic. |

## 04. Information architecture

**One persistent website.** Overview is the home. Pages organizes evidence by location. Timeline explains change. Settings owns configuration. A Flag is a deep link into this website. Existing report and shared links keep their original authorization. Account controls own identity, billing and switching. A customer never has to choose among Site, Project and Product.

| Place | First question answered | Primary action and secondary detail |
| --- | --- | --- |
| Home, free tools and campaign pages | What could be broken on my website? | Enter one URL. One labelled example shows the same problem, evidence and fix. Keep coverage limits and privacy nearby. |
| Private preview | What did you see? | Read the first useful result, then save it. Show queue, progress, partial, failed, no evidence and expired access distinctly. |
| Sign-in and claim | Will I keep this result? | Confirm the exact website. Preserve return target through authentication and recovery. Resolve duplicates and a full free slot without deleting or rechecking anything silently. |
| Websites | Which one needs me? | Empty account starts a check. A normal single-site login opens Overview. Many sites prioritize confirmed impact and stale coverage. Explicit destinations take precedence. |
| Overview | What should I do first? | One priority finding, evidence and repair action. Then affected categories, verified repair, monitoring action, trend and other checks. Keep one authoritative count and timestamp per observation. |
| Flag detail | Why does it matter and how do I fix it? | Show affected page, observed behavior and expected outcome. Copy instructions. Verify after publishing. Keep raw technical evidence and additional pages one level deeper. |
| Pages and Timeline | Where did this happen and what changed? | Use the same Flag identity. Show affected pages, target changes, retained results, recurrence and gaps. Back restores context, filters, scroll and focus. |
| Settings and notifications | What will be checked and who hears about it? | Show actual target, frequency, next check, alert level, recipient readiness and pause. Put restricted access, connections and account checks in disclosure panels. |
| Pricing, waitlist and Billing | What is included and am I being charged? | One free action and one waitlist. Existing customers manage their subscription. A restored plan may resume a saved schedule unless paused. |
| Help, support and admin | Can I recover without losing my work? | Link directly to the affected setting or evidence. Support receives a safe reference. Admin separates access, service health, actual delivery and collections. |

**Copy review.** Always name the object, observation and next action. For a missing signup destination use the observed status and source. For a blocked check explain that no result was collected. For a verified repair say exactly which link opened. Keep product text in `lib/marketing/copy/`. The same state must mean the same thing in navigation, settings, email, the website list, samples and search previews.

## 05. Execution order

Each package has a technical owner and an exit condition. Start the engineering and design work now. Collect live evidence only in a configured, authorized environment. A missing commercial receipt must remain visible through every local milestone.

### 1. Stop unfunded work and establish the baseline

**Owners** · Billing, scheduler, uptime and operations. **Depends on** · Current account and deployment snapshots.

- Reconcile `lib/billing/monitoring-access.ts`, `monitoring-query.ts`, effective entitlements and all Site projections against one fixture matrix. Check anonymous, Free, admin, active, trial, current grant, revoked grant, expiry at the exact boundary, past due, cancelled, paused, removed, transferred and team-member access. Test the same time against TypeScript, Prisma and SQL. A viewer’s plan never funds the owner.
- Trace every automatic trigger through admission, queue, worker, observation publication and notification. Include old project endpoints, deployment hooks, Shopify, Google, retries, replays and summaries. Prove no new paid execution after access loss. Keep manual owner requests independently available and account for previously started work.
- Inventory saved free schedules and the affected cohort read-only. Rehearse notice, access loss, pause, restoration and rollback. Quiesce dispatch before reverting to workers that could restart free jobs. Preserve purchased rights, evidence and explicit pauses.
- Price a public check, manual verification, weekly review, uptime slot, retry and notification independently. Verify provider/application budgets on web and worker. Simulate exhaustion before any external call and settlement after failed or missing receipts. Preserve deterministic findings when optional model judgment is unavailable. Never turn an unavailable check into a pass.

**Exit** · Matching policy matrix, deployment and dependency receipts, counts of affected owners and schedules, attributable execution samples, explicit maximum pilot spend and a rehearsed rollback. Stop on any unauthorized work or unknown spending authority.

### 2. Establish one reproducible journey

**Owners** · Entry, identity, Site, queue and test infrastructure. **Depends on** · Access matrix and controlled target.

- Replace the stale assumptions in `e2e/monitoring-activation.spec.ts`. Use a controlled, resettable website instead of a third-party page. Keep local database, provider and network isolation. Route through ordinary sign-in and confirmation. Assert identical audit identity and no duplicate submission after refresh, back, double click, interrupted login and full-slot recovery.
- Verify that Free cannot enable uptime or scheduled work through the interface, API or a stale queue. Use a separately eligible fixture for paid setup. Confirm the actual URL persisted, including changed targets, stale tabs, concurrent saves and a failed first enqueue. No clock edits or bypassing the scheduler as proof of scheduled work.
- Time URL submission, first usable observation, save, monitor activation, first worker observation, incident confirmation, alert receipt and verification separately. Keep failed and abandoned starts in denominators. Test an owner with no technical vocabulary.

**Exit** · A reproducible local packet for section 01. Four of five unfamiliar commercial website owners can describe the result, name the scope, activate an eligible test monitor and find pause unaided. Record confusion and abandonment, including those who never activate.

### 3. Make the evidence and alert lifecycle reliable

**Owners** · Audit, Flag verification, notifications and email. **Depends on** · Repeatable fixtures from package 2.

- Retain one issue identity across Pages, Overview, detail and Timeline. Keep the originating page, affected URL, rule version, environment and target revision. A page response, rendered action and completed transaction have different proof requirements. Never infer a current result from a previous environment or a disappearing finding.
- Exercise the first issue, persistent issue, escalation, recovery, recurrence, removed link, blocked response, slow response, temporary worker loss and failed screenshot. Show the last supported observation with its age and the reason new evidence is missing. Require explicit authorization for any side-effecting flow.
- Test weekly activation, confirmed problem, downtime, recovery, recurring problem and quiet summaries with an isolated provider and a controlled inbox. Verify frozen bodies, stable delivery keys, replay windows, suppressions, unverified recipients, new addresses, muted alerts, removed websites and ownership changes. A successful provider request and a delivered email are separate facts.
- Test worker death between persistence and acknowledgement. Reconcile late receipts without duplicate sends. Surface unavailable delivery in the product with a path to recovery. Include the observed URL without private query material. Never expose an owner-only screenshot through a public notification link.

**Exit** · No false recoveries, duplicate first alerts or cross-owner disclosures in controlled cases. A suppressed or failed message is visible to the right owner. The evidence packet names every skipped or inconclusive case.

### 4. Consolidate interface, language and design

**Owners** · Design system, customer copy and Site UI. **Depends on** · Stable state meanings from packages 1 to 3. Work on tokens and content can begin immediately.

- Keep `lib/sites/presentation.ts` and `board-view.ts` responsible for result meaning. The renderer selects layout and focus. Keep the display of monitoring separate from its server authorization. Remove duplicate decisions from the list, shell, board, Flag detail, settings and email only after parity tests. Test unconfigured, waiting, partial, failed, stale, clear, actionable, verified, recurring, paused, blocked and unavailable states.
- Keep `SiteCheckSections` as the order shared by example and real experience. Avoid empty screenshot panels when capture is inapplicable. Retain a visible reason and recovery when evidence was promised and collection failed. Keep useful history when a subscription lapses. Avoid three simultaneous messages that monitoring is off.
- Reconcile the shared button treatment in [DESIGN.md](../../DESIGN.md), `lib/design/tokens.css`, `components/ui/button.tsx` and email styles. Preserve the folded F and original mark. Recommended decision for small text is an ink label on brand orange or a tested ink control with an orange accent. Compare default, hover, disabled, error and focus states in both themes. Resolve the current white-label rule explicitly before switching the shared variant. Add a token contrast test so the issue cannot return silently.
- Verify widths 320, 390, 768, 1024 and 1440, zoom to 200% plus reflow at 320 CSS pixels, long domains, local dates, large numbers, reduced motion, high contrast, keyboard-only operation and screen reader announcements. Controls should normally offer 44-pixel hit areas. Meet the 24 by 24 CSS pixel target criterion or a documented exception. Avoid obscured focus from mobile navigation, account rail, overlays or chat. Confirm Escape, Back and focus restoration on real interactions.
- Review the full rendered text path from search listing to email. Remove contradictory automatic, pricing, AI, security and commerce promises. Keep old price definitions and deep links only where required by actual buyers and compatibility. Ensure an inaccessible check retains its reason. Use one clear primary action. Remove redirects, orphaned screens and duplicate copy only after confirming callers and existing links.

**Exit** · Annotated current desktop and phone examples for each significant result, settings, weekly summary and incident. No unrelated waiting state above the user’s next action, no hidden keyboard actions, no clipped text and no unsupported result. Accessibility findings have an owner and a tested resolution. Earlier screenshots are a baseline.

### 5. Simplify the code and finish the service

**Owners** · Application, platform and support. **Depends on** · Existing contracts captured before replacement.

| Responsibility | Keep as the authority | Work to remove |
| --- | --- | --- |
| Owner and billing | `lib/billing/monitoring-access.ts`, database predicates and effective entitlements | Independent policy decisions in clients, session-only exceptions, ambiguous manual versus scheduled capability names |
| Activation and schedule | `monitoring-activation.ts`, `monitoring-settings.ts` and Site commands | Separate authorization interpretations across Project, Site, Settings, retries and stale quick starts |
| Observation | Audit execution, outcome bindings, evidence rules and target revisions | Duplicate scans for the same scope, success inferred from an enqueue, noisy flags from unavailable evidence |
| Presentation | Site query contract, presentation, board projection and shared components | Calculating health from counters in JSX, parallel mock-only layouts and mismatched empty states |
| Email | Delivery ledger, recipient checks, provider receipts and current permission | Per-template retries and success inferred from message creation. Keep transactional mail and promotional consent distinct. |
| Economics | Provider reservation and settlement, execution cost receipts, monitoring model and subscription ledger | Pricing the same compute twice, treating grants as revenue, using a single median as the monthly bill |
| Content and compatibility | Copy modules, help catalog and explicit link contracts | Unused beta cadence promises, forks of the same CTA, visible parked tools and stale claims in metadata |

Use the existing modules. First add characterization checks at their callers. Move a single decision, compare outputs for the same inputs, switch the callers and remove the old branch in that change. Preserve historical reads. Do not add a replacement dashboard, a second scheduler, a second lifetime for an incident or a permanent dual-write path.

Rehearse queue interruption, scheduler downtime, database and Redis loss, browser capacity limits, provider delay and restoration. Measure oldest due job, actual start delay, last accepted observation, gaps, duplicate work and send failures. Keep unrelated sites progressing when one target times out. Confirm data retention, account removal, screenshot access, session expiry, owner transfer, support permissions, deletion cleanup and restoration against current records. Review data schema, query plans, deployment compatibility and rollback before any necessary migration.

**Exit** · No orphaned work after pause or removal, no duplicate chargeable retries and no successful result during a dependency gap. Reproduce restart and recovery on one integrated candidate. Support can diagnose a missed check by reference without revealing another customer’s evidence.

### 6. Measure the actual offer and prove billing

**Owners** · Analytics, billing, product and operations. **Depends on** · Real cost and reliability receipts. Prepare the test cases immediately. Keep live sales closed until accepted.

- The local setup offers **weekly review plus ten-minute availability**. Daily coverage of five pages or an automatically executed customer journey remains an experiment. Publish the checks, limits and targets a purchased plan will actually execute. Frequency and coverage must match the UI, worker configuration, billing record and alerts.
- On a rolling 30-day window, a continuously active weekly site can have four or five scheduled reviews and 4,320 normal HTTP slots, before confirmations or extra runs. Track fee-bearing execution, uptime, storage, model usage, email, payments, support, shared idle compute and free acquisition costs separately. Allocate once. Include retries, abandoned checks, zero-revenue sites, refunds and missing provider receipts. Report mean, p95, maximum and missing share.
- Under the internal $19 scenario, the total direct allowance at 80% margin is $3.80 per full-price site-month. Five reviews could consume at most $0.76 each if every other cost were zero. Real limits must be lower. The older $12 daily-care readiness threshold cannot validate the new price. Use `npm run --silent monitoring:margin` with [reconciled input](relaunch-progress.md). Report operating contribution after free traffic separately.
- Close the gap between test-mode sale and access. Rehearse checkout, abandonment, browser return before webhook, duplicate and out-of-order events, failed renewal, plan restoration, cancellation, refund and dispute. Reconcile payment records with server-side entitlements, historical price IDs and website limits. A successful redirect never authorizes work. No silent conversion of existing beta owners.
- Reuse `site-first-value-funnel.ts`, `site-value-cohort.ts` and `watch-launch-readiness.ts`. Measure unique eligible owners and websites separately. Report first useful preview, explicit save, verified repair, comparable repeat observation, first actionable alert, offer shown, payment collected, refund and renewal. Exclude internal activity and controlled fixtures from demand. Keep unknown sources and immature renewal cohorts visible.

**Exit** · Reconciled monthly cost and payments, bounded cost tail, verified test-mode reversals and a measured reason to pay. The price remains private until those conditions and the service evidence pass.

## 06. Review all entry points

The [route register](relaunch-routes.csv) matches all 240 current files by path, with 91 pages and 149 handlers. Eight entries have partial local review notes. The remaining 232 entries have no individual acceptance note. This is an inventory count, not a failure count. Dynamic templates still require representative URLs and state permutations.

The API registry covers 142 handlers and 185 HTTP method declarations. Seven additional handlers serve discovery, OAuth metadata and sitemap content. Static inspection found 86 API handlers referenced by a handler test, five more with only a journey reference beyond the generic probe, and 51 with the generic boundary probe alone. Ten of those 51 are parked. Search for indirect service tests before adding a missing case. These figures describe source references and cannot establish runtime success.

| Work package | Workstreams in the register | What closes review |
| --- | --- | --- |
| 1 | Offer and eligibility, Website record, Recurring checks, System health | Correct owner and plan, pause and remove, safety under replay and live dependency failure |
| 2 | Entry and preview, Identity, Website list, Site experience | Same website across sign-in, return, reload, full slot, failed claim and multiple websites |
| 3 | Flag and repair, Messaging, Restricted checks | Comparable results, controlled actions, scoped links, privacy, deduplication and recovery |
| 4 | Acquisition, Product education, Help and content, Demonstrations, Public discovery, Policy, Settings | Truthful rendered offer, responsive states, accessible controls, indexability and accurate examples |
| 5 | Operations and support, Connections, Existing extensions, Optional assistance, Report compatibility, Old navigation | Correct permissions, honest disabled states, valid legacy links, recoverable failures and no orphaned data |
| 6 | Commercial reporting, Payment lifecycle | Cash and entitlement reconciliation, verified reversals, no accidental enrollment |

For every entry record the revision, route and method, owner role, success and refusal cases, evidence link, environment, test result and remaining limitation. For pages add viewport, keyboard and copy review. For writes add double submit and interrupted retry. For parked paths prove deliberate unavailability. Prioritize active routes with only generic probes, especially operator actions, team access, authorized fixtures, support, connection callbacks and evidence exports. Never force a real customer action merely to fill a coverage cell.

## 07. Release decision and stop conditions

| Decision | Minimum evidence | Stop or corrective action |
| --- | --- | --- |
| Candidate is ready for a controlled trial | Single revision, complete chronology, paid matrix, accessibility review, private evidence, human task results and rehearsed recovery | Hold on wrong owner, unfunded work, missed confirmation, false repair or inaccessible primary action |
| Service is dependable | Existing Watch checks, 14 full days, at least 100 scheduled requests, 99% comparable completion and separately 99% on time. Record overdue slots even when no request was created. | Investigate gaps, duplicate alerts and stalled jobs before expanding |
| First paid cohort | Explicitly authorized release, notice to affected owners, reconciled cost and test-mode billing. Limit initial enrollment to ten paid accounts. | Stop on any billing or data-integrity discrepancy. Pause sales if costs cannot be bounded. |
| Demand | Track the first 50 eligible owners actually shown the purchasable offer, each with 14 days to decide | Zero purchases calls for diagnosis. Fewer than 50 mature exposures leaves reach unresolved. Waitlist interest is separate. |
| Expansion | First ten paid subscriptions due, at least eight renewals, realized blended margin of at least 80%, acceptable cost tail | Investigate churn and expensive sites. Repeat with a larger cohort before increasing acquisition spend. |

Do not manufacture the volume needed for the reliability gate. Ten weekly sites alone produce roughly twenty regular reviews in fourteen days. The code uses a rolling 14-day window. Waiting longer with the same ten sites cannot close this gap. At a weekly cadence, roughly 50 continuously monitored sites would be needed. Use legitimate existing subscriptions or a budgeted, explicitly authorized paid-plan trial cohort. Report trials separately and leave readiness collecting if volume is insufficient. Keep synthetic load evidence separate. Never fund unbounded scans to hit a sample size.

## 08. Verification record

The current local pass exercised 370 tests across 22 files and nine route registry tests. TypeScript, ESLint, whitespace and fourteen product, UI, route, copy, module, SEO and documentation checks passed. The separate CLI registry check failed on version 1.0.5. The component environment does not implement navigation and scrolling fully. Previous local browser screenshots predate these changes. No revised browser journey, production rollout, provider transaction, live notification, human session or customer payment was performed during this review.

**Next decisive result** · A single, ordinary customer can discover a real broken link, repair it and trust FixFlags to tell them if it breaks again. Preserve the evidence and actual delivery cost even when the result contradicts the business hypothesis.
