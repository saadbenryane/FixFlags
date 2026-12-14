---
status: supporting
authority: product
reviewed_at: 2026-12-14
supersedes: []
---

# FixFlags improvement plan

See the [current completion review](incident-and-release-review.md) for implementation evidence and outstanding decisions.

## 01 / The product decision

> Give a website owner an answer they can act on in one email. Show what failed, when we observed it, what the evidence explains, how to fix it and whether the fix worked.

Start with owners who publish frequently, depend on signups or enquiries and have no one assigned to check the live site. An owner who edits with a coding agent is a good first customer to recruit. The buying hypothesis is that the time saved diagnosing a real failure and the confidence of independent verification justify a monthly fee. We have yet to prove that.

### What to build first

1. Make one incident useful with a URL alone. Start with a working homepage whose main enquiry link now leads to a missing page. Also support the common case where the whole site is unavailable.
2. Connect that incident to a known production release. Add optional GitHub evidence to identify the specific change when the evidence supports it.
3. Close the loop automatically after publication. Repeat the original check, deliver recovery and keep the evidence available if the problem returns.

### What to preserve

Keep the free manual check, private results, saved website, Flags, fixes and independent rechecks. Keep recurring work paid and explicitly enabled. Continue checking on a schedule even when a customer never connects a repository. A CMS edit, expired certificate or hosting failure can happen without a commit.

### The investment decision

Prioritize one trustworthy incident, a small paid pilot and proof of renewal over more dashboards, audit categories or integrations. Retain the $29 offer for the experiment. Keep automated code changes, pull requests, production rollbacks and broad repository scanning outside this release.

[Execution checklist](incident-and-release-checklist.csv) tracks prerequisites, code entry points and acceptance evidence for each work item.

**Implementation**   See the [evidence register](incident-and-release-progress.md) and the updated [checklist](incident-and-release-checklist.csv) for implementation and remaining acceptance work.

**Review status**   Proposed on 14 December 2026 against revision `1e9ad98a1`. This document changes no product behavior, access or public promise. The current [vision](../../knowledge/vision.md) and [evidence rules](../../knowledge/evidence-rules.md) remain in force.

## 02 / The experience to prove

> A visitor can open the homepage but cannot reach the quote form. The owner can understand and fix the problem without opening a monitoring dashboard.

### Illustrative incident on a controlled website

- **14:20**   The homepage's Get a quote link opens /contact and the expected form appears. Save the observation, scope and deployed version.
- **14:26**   The host reports a production release containing three commits. Confirm that version is serving the chosen domain before attributing a check to it.
- **14:28**   FixFlags follows the same link. It now opens /request-quote and receives a 404. A repeat check reproduces it. The homepage itself still opens.
- **14:29**   Send one alert. The check last passed at 14:20 and first failed at 14:28. Link to the changed destination and, with permission, the matching change in the release. The exact start time is unknown.
- **14:37**   A new release restores the link. Run the same check again. Confirm that the expected form is visible before closing this incident. Form submission and inbox delivery remain untested.

### What the owner receives

**The quote link on your homepage opens a missing page.** The button now points to /request-quote. It previously opened /contact. Restore the previous destination if it is still correct, or publish the new page. Then verify the link.

Give the owner one primary action for the current state. Offer a secondary action to copy a repair brief. Put screenshots, HTTP details, timestamps and code references behind the evidence link. Recovery states exactly which action passed.

### Required variations

Replay without GitHub, without a recent release, with two releases between checks, with an inaccessible site and with an intentional redesign. When evidence is ambiguous, say what remains unknown. A blocked browser must never be presented as a customer outage.

**Proof**   One stable incident identity joins the alert, Flag, repair brief, history and recovery. Every claim can be traced to a recorded observation or explicitly labeled inference. Times above illustrate the sequence, not a service guarantee.

## 03 / What exists and what is missing

> Reuse the existing website, check and evidence systems. The largest gap is connecting them into a dependable explanation across the whole customer journey.

### Product and monitoring

- **Entry**   A private public-page check and signup claim already exist. Demonstrate the distinction between a single observation, a saved site and active paid monitoring at every entry point.
- **Checks**   Pro defines weekly website reviews, ten-minute HTTP availability and five combined deploy or integration checks per billing month. These schedules do not establish that a button works every ten minutes.
- **Incidents**   Uptime has probes, confirmation, incidents and notifications. Outcomes have assessments, attempts, regression and recovery evidence. Flags carry repair and verification information. Unify how these are read and presented without discarding their different proof requirements.
- **Connections**   GitHub currently stores an account authorization with broad repo scope. It does not inspect commits in the website beta. The authenticated deployment hook accepts a URL and optional deployment ID. That ID alone provides no proof of what is serving traffic.

### Commercial and operational evidence

The 13 December payment record documents a deployed waitlist and a local Stripe sandbox exercise. Payment, a schedule save, a failed renewal, payment recovery, cancellation and refunds were exercised across test accounts. The worker stopped while full checks were processing. One uninterrupted paid incident journey, live inbox delivery and measured recurring costs remain to be established.

A $19 analytical scenario still exists alongside the $29 offer. The daily execution budget in Watch readiness answers a different question from margin on weekly Pro. Reconcile these before making a release decision.

### First working session

Recheck revision, deployed web and worker, enrollment mode and current receipts. Refresh the [route inventory](relaunch-routes.csv) against the source tree. Its 91 pages and 149 handlers require individual dispositions. Record owner, change, proof, environment, revision and date for every affected route. Leave unrelated compatibility surfaces intact.

**Basis**   [Implementation inventory](../../PRODUCT.md), [Pro policy](../../lib/billing/beta-policy.ts), [deployment hook](../../app/api/webhooks/deploy/route.ts), [GitHub behavior](../../content/docs/github.md) and the dated local payment record in `output/relaunch/payment-verification.md`. No live environment was retested for this proposal.

## 04 / Delivery order and ownership

> Ship improvements in complete customer journeys. Each stage has an exit test and can be disabled independently if the new behavior fails.

### A. Establish the baseline and start collecting evidence

**Product, engineering and operations.** Freeze the offer and claims inventory. Instrument cost, delivery, failures, coverage and billing attribution first. Start legitimate scheduled observation as soon as the measured candidate qualifies. Requalify any changed execution path. Establish the controlled site from section 02 and a reproducible failure and repair script.

### B. Prove the URL-only product

**Monitoring and product design.** Complete the first result, claim, site overview, link and availability checks, incident detail, one email, repair brief, exact verification and recurrence. Include a clean site and an inconclusive site. Exit when all three states make sense without help and a worker restart loses no alert or evidence.

### C. Connect releases and code

**Integrations and security.** First use the existing deployment hook. Next add a verified host event, then selected-repository GitHub access. Prove rollback, overlapping deploys, disconnect and irrelevant commits. Release the GitHub feature separately once it improves diagnosis over the URL-only result. Keep the base product usable throughout.

### D. Prove the paid service

**Billing, support and operations.** Run alongside B and C. Reconcile costs, complete sandbox gaps, confirm delivery and reliability, test unfamiliar owners and prepare support. Open a limited paid cohort only after the applicable gates pass. A delayed GitHub feature does not need to hold back an independently proven URL-only offer.

### E. Expand from observed demand

**Founder and product.** Review paid use, first renewal and incident quality. Prioritize the next integration by repeated unresolved customer incidents. Extend deeper transactions only where final-state proof and safe cleanup are available.

**Execution rule**   Each package includes data changes, server enforcement, UI, email, analytics, documentation, tests, rollout and rollback. Keep one evidence register with passed, failed, collecting and unavailable states. No calendar estimate substitutes for a completed observation period.

## 05 / Discovery and the first result

> The visitor should see how FixFlags handles a problem before being asked for a repository, payment method or monitoring configuration.

### Public website and acquisition

- Lead with website monitoring, diagnosis and verified recovery. Show a labeled example that can switch between failure, fix and recovery. Use the same components and evidence rules as the signed-in experience. Keep URL entry the dominant action.
- Give monitoring, pricing, coverage, GitHub and the sample incident distinct purposes. Show eligible checks, depth, cadence, permissions and limitations beside each claim. Keep SEO and performance findings discoverable in their relevant sections.
- Reconcile navigation, mobile menus, footer, comparison pages, help, docs, integrations, metadata, search previews, structured data, social previews and machine-readable summaries. Redirect obsolete entry points without breaking saved links. Never index private incidents.
- Start acquisition with concrete examples of failures after a release and silent broken links. Measure qualified owners reaching a meaningful result by source. Avoid implying universal root cause detection or proven revenue saved.

### Check and save

Accept a public URL, normalize it visibly and explain redirects. Show actual progress as observations arrive. Offer a safe retry for an interrupted check and useful guidance for an unsupported, blocked, invalid or inaccessible target. Never show a simulated count or a healthy verdict while checks are incomplete.

Present the first useful fact, what it means, what was checked and the next action. A first check with no history cannot establish a regression. After a clean check, explain what could change and what was outside scope. Keep sensitive evidence behind ownership.

Carry the same private result through sign-in, account creation, verification, retries and return navigation. Handle an existing saved site, expired claim and a different signed-in account without losing work or disclosing another owner's data.

**Proof**   On a phone and desktop, a new visitor can explain the result, save it once and return to it. Saving never starts monitoring. An anonymous report link cannot reveal repository data, private evidence or actions.

## 06 / Activation and the workspace

> The owner should always know whether FixFlags is watching, what it can see and what needs attention.

### Onboarding with minimal setup

Suggest one useful action from the actual site, such as opening the quote form. Explain its destination, what a pass means and what is excluded. Ask for confirmation when the choice is ambiguous or changes monitoring. Never require a test script for a public link. Keep account creation and form submission separate from passive observation.

After payment, return to the same site and show the proposed schedule, included checks, destination email and allowance. Confirm consent once. Validate delivery settings, capture a baseline, show the next due check and send a setup receipt. A baseline that fails still requires attention. A delayed start must state why.

### Information architecture

- **Websites**   Order sites by actionable failures, coverage gaps and recent changes. Show identity, monitoring state and one priority per site. A single-site owner should reach the relevant issue directly.
- **Overview**   Lead with an active incident, incomplete coverage or the last comparable result. Show monitored actions and pages, cadence and a path to pause or change them. Group lower-priority opportunities separately.
- **Flag detail**   Present impact, observation window, likely explanation, evidence, remedy and verification in that order. Preserve direct links, back navigation, focus and scroll position.
- **Timeline**   Align deployments, checks, incidents, attempted fixes and verified recoveries. Group routine passes. Filter by incident, action or release. Distinguish a missing observation from a quiet period.
- **Integrations and Settings**   Show connected account, bound site, permissions, event health, last success and disconnect. Place monitoring and notifications at site level. Keep subscription, invoices, team access and account security at account level.

**Proof**   Exercise new, loading, empty, clean, failed, stale, blocked, paused, allowance exhausted, past due, deleted and disconnected states. Show each fact once in its primary location with one obvious next action.

## 07 / Reliable detection and coverage

> Check the cheapest thing that can establish the promised fact. Increase the depth only when it changes the customer's answer.

### Define a check contract for each promise

- **Availability**   Keep the ten-minute HTTP path and existing confirmation policy. Distinguish timeout, DNS, TLS, redirect, access refusal and server errors from internal worker or network failures. Record the final destination and scope.
- **Website review**   Keep the weekly review. Separate broken destinations, missing assets and functional failures from technical SEO and optional improvements. Save actual coverage, limits and interruptions.
- **Important link**   Identify the source page, meaningful control, intended destination and expected visible result. Follow the actual control when necessary. Detect error pages that return HTTP 200. A changed URL alone is not a failure. Start with one confirmed link on a controlled site.
- **Deeper actions**   Distinguish form visible, submission accepted, message delivered, account created, checkout reached and payment completed. Each needs its own final evidence. Never infer later steps. Keep unsafe steps unavailable until authorized fixtures, isolation and cleanup pass.

### Scheduling and quality

Trigger eligible checks on schedule, admitted deployments and explicit verification. Document the cadence for every action. Initially run the new link check within the costed weekly or eligible deploy review. Test a faster targeted cadence separately before selling it.

Confirm transient failures with a bounded retry. Preserve attempts and distinguish a site defect from a blocked runner, consent wall, localization, bot protection or flaky dependency. Match device, locale, authentication scope and test version when comparing evidence. Rebaseline deliberately when an owner changes the expected action.

**Proof**   Test redirects, a renamed button, a client-rendered page, intentional removal, a partial outage, a failed dependency, delayed content, a blocked runner and mobile-only breakage. The system must catch a broken link on a working homepage and must never claim a successful enquiry from a visible form.

## 08 / Incident history and diagnosis

> Store the observations once. Derive the explanation, timestamps and next action consistently wherever the customer sees the issue.

### Data and lifecycle

Retain Site, Outcome, RunRequest, binding attempts, Flag, uptime incident and verification records as the owners of their respective facts. Build one versioned incident view with stable source IDs. Add durable links or records only for missing relationships such as deployment, comparison evidence, explanation version and notification deduplication.

Key incidents by tenant, site, environment, responsibility and comparable failure. Keep last known pass, first failure, confirmation, most recent failure, attempted repair and recovery distinct. Store observed, provider and received times separately in UTC. Show local dates with an explicit time zone. Display an onset window when possible and first detection alone otherwise.

Keep repeated failures together. Associate related symptoms without hiding independently recoverable problems. An inconclusive retry leaves the incident unresolved. Close only the scope proved healthy. Link a later recurrence to the previous incident and verified repair.

### Explain the evidence

1. **Observed**   Report exactly what happened, on which page and at which step. Compare to the last equivalent observation, including redacted before and after evidence.
2. **Likely cause**   Rank matching changes by direct relevance and timing. Require a supporting observation and explain competing possibilities. Temporal proximity alone earns a timeline entry.
3. **Unknown cause**   Name the missing evidence and provide the best safe diagnostic action. A 500 response alone cannot identify the faulty code.
4. **Verified recovery**   Repeat the failed action. A deployment, a copied prompt, a passing unrelated check or a missing finding cannot close the incident.

**Proof**   Replay duplicate and out-of-order observations, two unrelated failures, mixed coverage, partial recovery and recurrence. The timeline, API, email and repair instructions agree. Retained historical evidence never gains stronger certainty during migration.

## 09 / Production releases and GitHub

> Record relevant pushes cheaply. Spend a check when the intended version reaches production and the site is eligible.

### Build in three steps

1. **Existing deployment hook**   Preserve API-key authentication, scope and existing clients. Introduce a versioned release record with source, tenant, site, environment, host project, provider release ID, revision, event times and verification status. Label caller-supplied context. A generic deployment ID cannot establish the serving revision.
2. **First host**   Reuse the Railway handler and its existing commit reference. Reconcile its enabled-Outcome scope with the generic hook’s full-site scope without silently broadening either. Bind one project and production domain. Accept a successful production event, confirm the serving revision where available and record the check against it. Keep the generic hook for other hosts. Add Vercel or Netlify according to demand.
3. **GitHub App**   Let an owner select a repository, production mapping and optional monorepo directory. Request the minimum read access for each enabled feature. Explain private code access before installation. Migrate by explicit reconnection. Never silently expand the existing grant.

### Event rules

Use authenticated provider events, unique delivery receipts, durable queueing, retries and periodic reconciliation of missed events. Collapse host and GitHub events for the same logical release. Preserve distinct redeployments of the same commit. Ignore previews and failed builds for production health. Record intentional rollbacks in release order.

Recheck access, consent, quota, target and currently serving version before work. Coalesce superseded queued releases and show which were skipped. If production changes mid-check, retain the observation and withhold unsupported attribution. Keep scheduled checks running when a provider is delayed or disconnected.

**Proof**   Cover a push with no deploy, three commits in one release, missing revision, branch switch, rollback, duplicate delivery, stale event, renamed repo, revoked installation and two sites sharing a repository. One eligible release consumes at most one combined allowance slot. A push alone consumes none.

**Reference**   [GitHub deployments](https://docs.github.com/en/rest/deployments/deployments) and [GitHub App access](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps).

## 10 / From changed code to a verified fix

> Use the difference between the last working release and the affected release to narrow the investigation. The latest commit may be unrelated.

### Investigate only what matters

Compare the deployed revisions, including merged work. Select candidates by the observed route, error signature, form action, changed destination and relevant paths. Bound large diffs. Treat missing history, rewritten branches or multiple plausible releases as incomplete attribution. Show why a change is relevant and link to the precise revision with permission.

Start with deterministic findings and reusable repair instructions. If an opted-in analysis could add value, send only bounded, redacted evidence under the configured spend policy. Keep routine passes free of model calls. Never run repository code. Require every file, line, URL and claim to trace to evidence. Drop unsupported suggestions.

### Make the fix transferable

Offer a concise owner action plus a technical brief for a developer or coding agent. Include expected and actual behavior, reproducible steps, affected URL, time window, relevant change, suggested correction and an acceptance check. Explain when hosting support is the right destination. Keep code and sensitive details out of default email and clipboard content.

Reuse existing repair, clipboard, CLI and MCP paths where released. A handoff records an attempt. After publication, perform an admitted check on the same live action. Show pending, still failing, could not verify, partially recovered or verified. Preserve manual verification when the automatic allowance is exhausted.

### Earn useful memory

Link recurring failures to earlier equivalent observations and verified remedies. Separate a previously suggested fix from a repair the owner confirmed applying. Let owners mark a suggestion wrong or a change intentional. Never recycle a previous diagnosis without fresh evidence.

**Proof**   Include a misleading nearby commit, a direct link change, an infrastructure outage and a case with no source access. Compare diagnosis accuracy and time to a correct next action with and without GitHub. Omit code attribution when evidence adds no value.

## 11 / Alerts, recovery and quiet weeks

> The customer should be able to act from the first message and trust the next one. Never make an owner monitor the monitor through a dashboard.

### A single notification policy

- **Activation**   Confirm the site, selected scope, frequency, delivery destination, next expected check and pause action. Show failed setup separately from an active schedule.
- **Confirmed failure**   Lead with the affected action and plain-language consequence. State last pass and first failure when known. Give one practical action and a private link. Send promptly without waiting for a slower code investigation.
- **Ongoing issue**   Group duplicates across uptime and website reviews where evidence supports the same underlying event. Escalate a materially wider failure or changed remedy. Keep minor findings for the summary.
- **Recovery**   Say what was verified and when. Distinguish the observed interval from exact downtime. If another step still fails, keep that visible.
- **Quiet week**   Summarize what was checked, important changes and coverage gaps. Make the summary optional. Avoid empty reassurance, invented savings and repeated sales prompts.
- **Monitoring impaired**   Tell an eligible owner when expected checks cannot run or email has bounced. Show a persistent in-product notice if the inbox cannot be reached.

### Delivery engineering

Use a durable delivery record keyed by recipient, incident and transition. Recheck access, current state, address, preferences and pause state before dispatch. Handle late provider events, bounces, resends and out-of-order recovery. Consolidate a short incident if both messages are still queued. Distinguish queued, provider accepted, delivered and confirmed inbox receipt.

**Proof**   Check HTML and plain text, mobile clients, dark mode, long domains, expired links, signed-out return, recipient changes and duplicate worker retries. Verify a real controlled inbox. No customer receives another tenant's details or a stale failure after a recovery.

## 12 / Pricing, limits and unit economics

> Keep Pro at $29 per month plus applicable tax for the pilot. Measure what the service costs before increasing check frequency or offering more sites.

### Reconcile the offer

Use the versioned billing offer for price and allowances. Migrate the $19 analytical scenario to a clearly historical comparison and add current Pro reporting. Keep the existing Watch execution gate separate. Match pricing, checkout, invoices, settings, emails, terms, admin reporting and the worker. Preserve historical subscriptions and credits.

Keep one site, weekly checks, ten-minute uptime and five combined deploy or integration checks per billing month. Show used, remaining and reset date. Count admitted work once across concurrent triggers. Exclude duplicates and provider retries. Define and test restoration for work never executed. Surface skipped checks. Never charge an unapproved overage or imply every deploy was checked.

### Budget the actual service

A 30-day month has 4,320 routine availability slots. Allow for five weekly reviews plus five combined triggers and extra confirmations. The recorded $50.88 infrastructure cycle is a project baseline. The $5.50 monthly reserve is an assumption. Neither establishes marginal cost.

At an 80% contribution target, direct costs can total $5.80 on $29, $4.35 after 25% off and $4.93 after 15% off. The $5.50 reserve alone exceeds both discounted budgets. At full price it leaves $0.30 for every other direct cost if fully spent. Honor promised discounts and measure the gap before expansion.

### Cost controls

Record actual browser time, probes, retries, AI, email, storage, provider fees, support and allocated infrastructure once. Separate shared idle cost, manual beta traffic and paid usage. Report median, high-cost tail and missing receipts by site-month. Enforce concurrency, provider and run budgets. Preserve core checks if optional diagnosis is unavailable.

**Proof**   Reconcile [pricing assumptions](../stripe-setup.md) with [margin analysis](../../lib/analytics/monitoring-offer.ts) and collected revenue net of discounts and refunds. Missing cost is unknown. No expansion on unreconciled economics.

## 13 / Billing and service continuity

> A customer should be able to buy once, understand when monitoring starts and see exactly what happens if payment or access changes.

### Before accepting live payments

- Reconcile waitlist, invite and public modes on server and client. Verify the live account, payouts, currency, monthly price, applicable tax configuration, customer portal, signed webhook destination, release date and promotion configuration. Keep test events isolated from live entitlements.
- Rehearse both 25% and 15% discounts, ineligible accounts, late redemption and expiration relative to the promised release deadline. Check actual invoice amounts through renewal. State standard price, discount end, renewal terms, tax and cancellation before payment.
- Preserve the intended site and destination across sign-up, verification, interrupted checkout and a second device. Handle decline, authentication challenge, duplicate clicks, delayed confirmation and an already active subscription. Never grant access from the return URL alone.

### During the subscription

Use the same server-side access decision for schedules, uptime, deploy checks, retries and delivery. Retain the existing handling of valid subscriptions, eligible trials and authorized grants. A staff role, saved site or waitlist entry gives no recurring access. Separate grants from paying customers in reporting.

Show invoices, allowance, next renewal, payment recovery, pause, cancellation date, removal and resumption. Explain the difference between pausing checks and ending billing. Preserve saved intent during suspension. Honor an explicit pause after restoration. Stop ineligible work before execution and retain only permitted history. Reconcile delayed, repeated and reordered provider events.

### Complete the missing rehearsal

Run a single isolated buyer from acquisition through sandbox purchase, first completed baseline, scheduled check, real controlled failure email, fix, verified recovery, renewal failure, restored access, cancellation and refund. Also cover a returning subscriber and an owner who pays but never activates.

**Proof**   Match signed events, ledger totals, displayed terms, licensed site and worker activity at each step. Review refunds and disputes separately. Local sandbox evidence cannot establish live settlement, real tax handling, production scheduling or customer retention.

## 14 / Security, privacy and control

> A website owner can benefit without granting code access. Connecting a repository must have a clear purpose, visible scope and a reliable way to remove it.

### Permission boundaries

Authorize every private read and action by tenant, site, role, connection and environment. Separate repository installation, site binding, code inspection, sending evidence externally, monitoring controls and billing. Default sensitive setup to the owner. Verify membership removal, stale sessions, organization changes and shared-repository isolation. A website URL alone never proves repository ownership.

Keep public checks passive. Require appropriate site authority for deeper actions. Use approved test identities, exact origins, explicit scope, reversible fixtures and cleanup evidence. Never create real customer orders, charge cards, send unwanted enquiries or leave test accounts behind. Keep automatic accounts behind their independent safety gate.

### Evidence minimization

- Store revision IDs and minimal relevant metadata by default. Fetch selected code only for an authorized investigation. Avoid storing source snapshots. Treat page content, commit messages and diffs as untrusted data.
- Define retention and deletion by artifact before collection. Redact credentials, private query data, contact details, form values and sensitive screenshots. Restrict evidence URLs, exports, support access, logs, analytics and third-party model inputs.
- On disconnect, stop queued access, revoke credentials, remove derived private material under policy and show any provider action still required. Retain a neutral historical marker only when permitted. Test account deletion, backups and restoration.
- Update privacy disclosures, subprocessors, terms, notification controls and help for each new data flow. Keep historical public reports separate from private website history.

**Proof**   Exercise the [security boundaries](../../SECURITY.md) with controlled tenant, role, removal, redaction, replay and cleanup fixtures. Review permissions before enabling each integration. Unexpected disclosure, unapproved external action or failed cleanup stops that feature immediately.

## 15 / Engineering and operations

> Give every decision one owner in code. A worker, email template or dashboard must never make its own independent guess about what a check proved.

### Refactor in place

- **Execution**   Keep site admission, run requests, idempotency, quota reservation and worker leases together. Adapt provider events into those services. Preserve the lightweight uptime path. Never enqueue a full scan for a routine availability probe.
- **Evidence**   Extend existing Outcome and uptime records through typed adapters. Centralize comparable scope, freshness, incident transitions and recovery. Keep timestamps, provenance, missing evidence and source versions through serialization.
- **Presentation**   Share the incident view, repair brief, access filters, status vocabulary and link destinations across workspace, email, API, CLI and MCP. Keep private fields out of public projections. Use a single offer and capability resolver across all entry points.
- **Migration**   Add schema changes first. Run bounded, resumable backfills only for verifiable facts. Compare old and new reads on representative records. Switch by cohort, monitor differences, then remove superseded branches after compatibility and rollback checks.

### Operate it as a paid service

Track due versus actual check time, queue age, stuck leases, duplicate work, probe freshness, unknown outcomes, late deploy events, notification lag, allowance disputes and spend outliers. Distinguish a monitored site failure from a FixFlags failure. Add controlled external monitoring of FixFlags itself.

Prepare runbooks for database or queue interruption, failed migrations, provider outage, notification backlog, excessive spend, credential revocation, lost events and restoring a backup. Give support a redacted incident ID, check history, reason for skipped work and delivery state.

**Proof**   Stop and restart workers during each stage. Reconcile abandoned reservations, replay pending events and recover without duplicate charges or messages. Independently disable provider ingestion, code analysis, new check types or enrollment while preserving safe existing service and history.

## 16 / Design, language and accessibility

> A nontechnical owner should understand the incident in a few seconds. A developer should be able to inspect the exact evidence without asking the owner to translate it.

### One visual hierarchy

Use the existing folded mark, Inter and Inter Tight, semantic tokens, shared controls and board components. Use whitespace, typography and surface tone for grouping. Reserve technical typography for evidence. Give each overview fact one home. Keep brand color distinct from severity and pair every state with text.

On mobile, put the affected action and next step before metadata. Let long URLs, code references, timestamps and evidence wrap or expand safely. On desktop, keep explanation and evidence close. Preserve the same reading order across sizes. Support dark mode, reduced motion, keyboard navigation, focus return, accessible errors, zoom and screen readers.

### Writing and review

- Describe observable consequences. Distinguish last working, first detected and confirmed. Explain when there is no comparable check. Remove exact outage duration, lost sales and root cause claims that exceed the evidence.
- Show a practical next step even for inconclusive checks. Avoid a fabricated health score, empty green state or a technical error without guidance. Keep developer details available on demand.
- Maintain rendered copy in `lib/marketing/copy/` and shared transactional templates. Reconcile the homepage sample with product behavior, pricing, setup receipt, help, onboarding, error states and cancellation language.
- Create a review packet for public pages, dashboard, incident, verification, integrations, billing, emails and support. Include narrow phone, desktop, dark mode, long content, loading, failed and empty examples. Record visual and accessibility defects against the same route inventory.

**Proof**   Ask five unfamiliar owners to check a site, distinguish monitoring from saving, activate the test plan, explain one incident, choose the next action and verify recovery. At least four should succeed unaided. Capture confusion verbatim and retest corrected paths. These sessions measure comprehension, not willingness to pay.

## 17 / Acceptance and release

> Verify in layers. A passing local test, a provider receipt, a production observation and a paying customer answer different questions.

### Required evidence

1. **Deterministic contracts**   Exercise clock boundaries, comparison scope, incident transitions, redaction, entitlement changes, offer versions, reservations, billing months, deduplication and notification order. Keep fixtures for each known false alarm and missed recovery.
2. **Database and workers**   Run isolated integration checks for concurrent deliveries, retries, restart, schedule edits, account removal, allowance exhaustion and restoration. Reproduce the previously reported concurrent missing-spend-row failure before accepting cost evidence.
3. **Customer journeys**   During authorized browser validation, cover the complete paths in sections 02, 05, 06 and 13 on mobile and desktop. Include no repository, selected repository, unavailable host, quiet week, ambiguous evidence and a wrong suggestion. Save sanitized receipts.
4. **Providers**   Use controlled installations, a real production-domain deployment on an owned test site, a signed event, a confirmed inbox and the Stripe sandbox. Verify both provider disconnect and delivery failure. Keep fixture traffic out of sales results.
5. **Production**   Record the web and worker revision, migrations, scheduled activity, error rates, receipt completeness and actual costs. Confirm that old links, owners, checks and historical subscriptions still work after staged rollout.

### Reliability constraint

Preserve the [Watch readiness check](../../lib/analytics/watch-launch-readiness.ts) including 14 days, at least 100 qualifying scheduled executions, at least 99% terminal completion, delivery and cost gates. Separately review on-time and comparable completion against 99% targets. Record every exclusion. The daily-care cost threshold cannot validate the new offer.

Ten weekly sites yield roughly 20 scheduled reviews in 14 days. Use legitimate eligible monitoring volume and verify what the reader counts. Roughly 50 continuously covered weekly sites would be needed at that cadence. Uptime pings, retries and manual runs cannot fill the gap. Without enough evidence, report collecting or unavailable and keep enrollment gated.

**Release stop**   Wrong-account exposure, unauthorized work, false recovery, duplicate billing or lost incidents require containment, reconciliation, correction and a fresh passing rehearsal before resuming.

## 18 / Commercial proof and expansion

> The decision to scale depends on paid owners who keep the service, understand the alerts and receive fixes worth more than the service costs.

### Measure the complete funnel

Track unique eligible owners from meaningful first result to save, offer seen, payment collected, explicit activation, first comparable baseline, useful alert, attempted fix, verified recovery and renewal. Keep accounts and sites separate. Include quiet customers and buyers who never activate. Segment by acquisition source, release frequency, repository connection and discounted price.

Track time to first useful result, confirmation to inbox, detection to verified recovery, repeated alerts per incident, false alarms, missed failures, incorrect diagnoses and unsupported attributions. Review a sample of clean results and unknowns too. Support a one-click helpful or incorrect response. Never send raw URLs, code or customer evidence to funnel analytics.

### Pilot decision

- Invite at most ten paying accounts initially after release approval. Honor existing waitlist terms. Review the first 50 eligible owners shown a purchasable offer, allowing each 14 days to decide. Pause expansion if none pays. Insufficient exposure leaves demand unresolved.
- Review the first ten subscriptions due for renewal. Use eight renewals and 80% blended contribution as proposed expansion thresholds. Inspect refunds, support time and expensive outliers. Confirm the result with a larger cohort before adding plans.
- If people buy but fail to activate, fix setup. If they activate but distrust alerts, repair detection and evidence. If alerts help but margins fail, constrain expensive work and revisit future packaging. Do not silently reduce promises to existing buyers.

### Integration priorities after proof

First add the next requested hosting provider. Consider Sentry for otherwise unexplained application errors, analytics and Search Console for measured reach, and Shopify or payment events for narrowly authorized transaction evidence. Keep payments for FixFlags separate from a customer's commerce data. Evaluate each by additional incidents correctly explained, setup burden, permissions and incremental cost.

**First decision after this review**   Start A and the controlled URL-only journey. Keep GitHub optional, keep automated checks paid and preserve the existing offer while measuring its economics. Defer a wider launch until reliability, delivery and commercial evidence support it.
