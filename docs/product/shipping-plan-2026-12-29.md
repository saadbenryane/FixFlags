---
status: supporting
authority: product
reviewed_at: 2026-12-30
supersedes: []
---

# FixFlags shipping plan, 29 December 2026

**Ship the free repair journey first. Keep Pro in early access.** The customer to win is the person responsible for a live website who has just published a change. Their homepage loads, yet the button from Pricing to Signup opens a missing page. They need to identify the broken step, hand off a precise repair and come back to prove it worked.

The most important gap is the distance between the [homepage promise](../../lib/marketing/copy/product-story.ts) and the [public preview](../../lib/sites/results-gate-contract.ts). The preview proves facts about the submitted page. A successful response, title, description and viewport cannot establish that an outbound signup link works. The full report must make that distinction obvious and give the owner a reason to return.

## Implementation and release decision, 30 December

**Local candidate only.** Keep the current free service running and paid enrollment closed. The readiness of an earlier deployment cannot qualify these changes.

| Area | Implemented and checked locally | Evidence still needed |
| --- | --- | --- |
| Free repair | Preview v4 can show one recognized link action when two existing GETs agree on the failure. A page failure takes priority. Saving explains where to see the destination and verify the original link. Older clients receive the page checks they understand. | Cold check through save, change and Verify on one deployed revision. Include phone and keyboard use and the five owner sessions below. |
| Repair history | The saved report excludes advisory and failed observations from link timing. Migrated PostgreSQL checks covered scoped repair evidence, guest claims, compaction and restoration. | Independent recurrence, access revocation, clipboard success and visible history after a real change. |
| Operation | Archive storage preserves the private evidence and the small public result separately. A stale scheduling attempt can no longer lock a site already claimed by another worker. All 42 scheduling cases passed, including concurrent claims. | Candidate startup, queue and latency measurements, physical deletion, interruption and rollback. |
| Monitoring | Readiness counts distinct due times per site with settled executions in the window. Retries and reused audits cannot grow the sample. Release evidence must reconcile terminal counts and provider acceptance. | 100 qualifying schedules over 14 days, at least 99% terminal completion, a controlled inbox sequence and a selected production deployment with one debit. |
| Commercial | Capacity uses allocated positions, including guests. First payment requires a successful positive recurring USD invoice for the selected plan. Use requires a subsequent completed check. Four signed Stripe fixture cases passed against migrated PostgreSQL. | Reconcile invitation eligibility, sandbox purchase through recovery, actual provider costs and refunds. A live pilot requires separate approval. |

**Deployment order.** Apply `20261230111500_preview_link_failure` before any new runtime reads the archive. It adds a nullable column and leaves existing arrays intact. Deploy web, worker and recovery from the same revision. Match their deployment IDs and migration state to the release receipts. If rollback is needed, keep the additive column and restore compatible application images together. Preserve queued requests and verify archived claims before resuming admission.

**Production baseline.** Railway reported revision `1d7a4fdf5` for all three services. The worker was sleeping. PostgreSQL used 906.87 MB of 5,000 MB at 11:15 UTC. The prior seven full UTC days of metered project resources were estimated at $1.06. This excludes proof of customer-level margin, provider invoices or cold-start performance.

The local environment lacked a release URL, fresh database, fixture manifest, Watch read database, controlled mailbox and Stripe and GitHub configuration for the corresponding provider exercises. Browser acceptance was outside this run. Keep all [required release stages](../../scripts/release-profiles.mjs) intact.

## Baseline evidence, 29 December

- At base `1d7a4fdf5`, the [route inventory](relaunch-routes.csv) matches the source paths of all 91 pages and 154 handlers. This is a file comparison. Keep individual acceptance in the [35 existing decisions](incident-and-release-checklist.csv). Their recorded statuses include 15 partial and 11 with local evidence. Preserve the original evidence dates.
- The [live pricing page](https://fixflags.com/pricing) offers one free site and Pro early access at $29 per month. The [readiness response](https://fixflags.com/api/health/ready) at 23:20 UTC reported free-launch healthy, with worker, browser and uptime on standby, automatic accounts disabled and billing outside the profile. A cold run, paid fulfillment and the currently serving commit remain unverified here.
- Local changes limit the success message to page basics, put page repair above incidental metadata, retain a recheck observation without a comparable HTTP fact, and align the saved site's Pro inclusions with Pricing. The preview and offer checks exercise controlled inputs. The [December 20 review](customer-journey-review-2026-12-20.md) remains the baseline for claims, retention and provider work.
- [Google's HTTP guidance](https://developers.google.com/search/docs/crawling-indexing/http-network-errors) explains why metadata on error responses can mislead and why a 200 can still represent missing content. [W3C status guidance](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) supports announcing meaningful transitions without moving focus. [Ahrefs](https://ahrefs.com/broken-link-checker) already offers broken-link discovery. Compete on the quality of the repair and comparable proof. A competitor's offer supplies no evidence of willingness to pay.

## Where each decision belongs

| Customer question | Primary place | Action and limit |
| --- | --- | --- |
| What will you check? | Home, tools and relevant landing page | One URL input. Say which page the preview covers and which checks require a saved report. Label samples. |
| Is anything happening? | Private preview | Separate waiting, running and interrupted. Show the first trustworthy observation immediately. Keep progress secondary once evidence arrives. |
| What broke? | Preview, then the owner's Flag | Lead with the affected action, source, destination, observation and check time where available. Never expose private addresses in the anonymous projection. |
| What should I do? | Flag | One practical instruction first. Put the copyable brief, captures and technical detail beneath it. If the observer failed, offer evidence recovery. |
| Did it work? | Recheck or Verify | Compare the original target and revision. Give both times once. Distinguish response recovery, verified action, repeated failure and inconclusive evidence. |
| What needs me today? | Websites and Overview | Website list selects the site. Overview owns priority and current coverage. Keep counts in one place. Put monitoring after current work. |
| What changed? | Timeline | Show observations, recurrence, deployments and gaps in order. Link to the Flag. Keep cause unknown without direct evidence. |
| Who is watching? | Site Settings | Own scope, frequency, next run, alert destination, pause, access loss and resumption. Integrations owns connection health and revocation. |
| What am I buying? | Pricing and Billing | Show the same inclusions, renewal, discount and access state. Distinguish joining, subscribing and switching monitoring on. |
| How do I recover or leave? | Contextual Help and account controls | Return to the affected site after support or sign-in. Explain deletion, remaining external accounts, subscription and data consequences before confirmation. |

Use one heading per view, direct verbs, visible labels and captions that add evidence. Use the existing BoardCard, Button, typography, status colors and spacing. Reserve strong emphasis for the next decision. Verify narrow reflow at 320 px, enlarged text, both themes, reduced motion, focus after disappearing controls, touch access and screen-reader announcements on the actual release. A long host, a long path and a failed capture belong in this review.

## Delivery order and exit evidence

Work from the existing decision IDs below. Record revision, environment, timestamp, result and redacted evidence there. A missing observation stays open. Work on the free release and operational measurement can proceed together.

### 1. Deliver useful evidence before asking for commitment

**Product and web, A01, A05, B06 to B08, B11.** Keep the preview bounded. For the Pricing example, establish whether the existing audit recorded a completed, same-page, same-run link failure. If so, design a versioned minimal public fact with a safe label, bounded outcome and time. Review redaction and access before exposing it. Keep raw links, query strings, screenshots and repair prompts private. If that evidence is unavailable, explicitly describe the preview scope and identify what saving opens. Never infer link health from page basics.

Use the existing receipt reader, archive, versioned contract and results gate. Keep authorization and evidence qualification on the server. Keep prioritization and copy in the view. Avoid a second scanner, stored UI state or extra run during signup. Verify that a fresh visitor can save the named site, return to the same evidence after sign-in and refresh, and recover from an expired claim or wrong account without disclosure. No schedule, payment or second chargeable run may result.

**Exit** requires a redacted sequence from cold request through first evidence, save, Flag, copied brief, real change and independent Verify. Include healthy, missing, redirected and interrupted controls. Record time to first useful result and completion separately. Have five unfamiliar owners try it, including phone users. At least four should explain the scope, identify the issue and verify the repair unaided. Record hesitations and incorrect conclusions.

### 2. Make every repair claim reproducible

**Audit and web, B01 to B05, B08, D04.** Use the existing incident, repair brief and verification projections for Overview, detail, Timeline and email. Match the original action and target before closing a Flag. Keep deploy context distinct from causal evidence. Preserve history across changed finding IDs. A removed button, lost authorization, challenge, wrong environment, blocked capture or unrelated success cannot close the original issue. Show the smallest next action for each.

**Exit** requires a failure, repeat, recovery and recurrence with ordered receipts. Include a soft 404 and a healthy homepage with a broken destination. Confirm a teammate sees only authorized evidence and a revoked user loses access. Verify copy success separately from recording it. Measure actual repair outcomes per eligible site.

### 3. Protect the free release in operation

**Operations and data, A02 to A04, B12, D04, D06.** Join the admitted request to worker execution, artifact persistence, archive and claim. Measure cold wake, queue age, p50 and p95 first result, finish, failed work, retries, idle spend and storage growth. Use the [release runbook](../release-evidence-runbook.md) for controlled interruption, restore and the 5 GB budget. Preserve claim renewal, saved evidence and deletion boundaries. Verify physical object removal. Compare real invoices with attributed CPU, memory, storage, traffic and provider usage.

**Exit** requires one identified web, worker and recovery revision, compatible migrations, a working cold check and a demonstrated rollback. Stop rollout on cross-account exposure, false verification, lost saved work or sustained queue growth. Restore the last compatible revision, preserve queued work and reconcile outstanding requests before reopening. Keep public PageSpeed measurements separate from signed-in field measurements.

### 4. Prove the reason to subscribe

**Monitoring and integrations, B09, B10, C01 to C07, D01, D02.** Confirm the one-site scope, weekly website checks, ten-minute uptime, five deploy or integration checks per billing month and problem and recovery email. Exercise first opt-in, pause, entitlement loss, renewed access and removal at dispatch and execution. Require exactly one allowance debit per accepted eligible deployment. Check selected repository, serving revision, failed deployment, preview, rollback, competing pushes and disconnect. Keep optional integrations out of first use.

**Exit** requires one controlled real inbox to receive one confirmed problem and one recovery, with private links to the right incident, then a fresh alert on recurrence. A timeout or observer outage must stay distinguishable from a site failure. Use [scheduled readiness](../../lib/analytics/watch-launch-readiness.ts) for 100 qualifying scheduled executions over 14 days and at least 99% terminal completion. Review timeliness, comparable coverage and delivery separately. Ten weekly sites supply roughly 20 runs. Exclude pings, manual checks and retries from the denominator. Keep test and customer cohorts separate.

### 5. Open paid access only on evidence

**Billing and founder, A06, D03, D05 to D08, E01, E02.** Reconcile email leads against verified accounts and historical positions before releasing invitations. Honor the first 500 at 25% and next 500 at 15% for 12 months from launch under the [existing terms](../../lib/billing/launch-terms.ts). Check actual eligibility, shared cohorts and the expiry date. Never issue a fresh twelve months by accident. Preserve alternate contacts and explicit acceptance.

Follow the [billing runbook](../stripe-setup.md). Verify merchant setup, price IDs, tax, signed duplicate and out-of-order events, portal, cancellation, refund, renewal and discount expiry. Reconcile full and discounted receipts with actual delivery costs. The daily 30-run execution estimate and the [weekly offer model](../../lib/analytics/monitoring-offer.ts) answer different questions. Neither alone establishes margin.

**Exit** requires a complete sandbox purchase through opt-in, alert and recovery, founder authorization for the live pilot, then one reconciled live purchase. Expand only with evidence of activation, useful alerts, retained payment and acceptable support cost. Keep automatic accounts, new agency workflows, MCP and CLI outside public claims until their own lifecycle or client acceptance is recorded.

## How to judge progress

Use distinct non-staff owners and sites. Track eligible checks that yield useful evidence, saves per eligible preview, verified repairs per actionable Flag, time to verification, paid activation per subscriber and renewal per eligible subscription. Report unknown coverage, false positives, inconclusive rechecks, bounced alerts and refunds alongside successes. Count a waitlist entry as interest and a copied prompt as a handoff. Review every disputed verification against the underlying receipt.

For this UI change, focused preview, projection, pricing and offer checks plus changed-file lint are sufficient local evidence. Reserve broader checks for shared data or release changes. Run browser journeys only when explicitly requested. Keep provider receipts, usability observations and deployment evidence separate.
