---
status: supporting
authority: product
reviewed_at: 2026-12-13
supersedes: []
---

# Fixflags relaunch plan

> **December 13 implementation update.** The owner subsequently restricted recurring checks and uptime to paid-plan access, including during beta. The original proposal below is preserved for review. See the [implementation and evidence ledger](relaunch-progress.md) for current behavior, transition requirements and outstanding gates.

Review draft • 13 December 2026 • Repository baseline 233d027b0

## 01 The decision

> Build website monitoring for owners who publish a site and rarely check it. One URL should be enough to discover useful checks. A paid customer should be able to close the dashboard and still get the value.

### What a customer buys

**A free check answers “What is broken today?”** Show one useful result, its evidence and a practical fix before asking for an account. When the checks pass, show exactly what worked and what remains untested.

**A subscription answers “What changed while I was away?”** Watch public pages, confirm important failures, email the owner, help them repair the issue in their existing tools and independently recheck it. Keep watching a verified fix when the check can be repeated safely.

### Who to start with

Start with owners of live commercial websites and public web apps that already depend on signups, inquiries or purchases. Include people who build with AI. A new prototype with no visitors has less reason to pay. The single customer story supports the job. It leaves the price and retention open.

### Decisions for founder review

- **Positioning.** Lead with website monitoring and the cost of broken customer paths. Use Fixflags in proposed public copy. Preserve existing technical identifiers and the folded F.
- **Offer.** Test one site at $19/month. Publish only measured limits. Preserve existing beta access through a communicated transition. Hold multi-site pricing for evidence.
- **Investment.** Fund phases A and B first, then review one working customer journey and measured delivery cost. Make the next investment conditional on the evidence in section 20.
- **Boundary.** Owners publish changes in their own tools. Public checks never need the customer to write tests. Authenticated actions and automatic code changes stay outside the first paid offer.

**Status.** This proposal changes no policy, public claim, prices, billing, monitoring or production settings. Existing authorities remain in effect pending approval.

## 02 Delivery order

> Build one complete journey before redesigning every surface. A founder should be able to review a real result, a real email and a verified recovery before funding a larger rollout.

### A   Establish the baseline  /  Sections 03, 04, 15, 19

Capture current costs, access rules, funnel counts, failure cases and a reproducible example. Set a pilot budget, approved coverage and release boundaries. **Exit** with a cost sheet, entitlement matrix and acceptance fixture. No public change.

### B   Prove the product  /  Sections 05, 07, 09 to 14

Use a controlled public site. Enter its URL, show a useful finding, claim it, enable monitoring, detect a broken signup link, send one alert, repair it, verify it, then break it again. Include a healthy site and an unavailable check. **Exit** with an evidence packet and a cost per watched site. Pause here for review.

### C   Make the service dependable  /  Sections 06 to 17

Complete the dashboard, first-run experience, email, coverage limits, failure handling, settings and support. Rehearse data migration, monitor interruption, restoration and capacity. **Exit** when a small invited cohort can complete the flow without intervention.

### D   Prove purchase and renewal  /  Sections 04, 16 to 21

Rehearse checkout and reversals in test mode. Once authorized and reliable, open the single offer to a limited eligible cohort. Observe first renewals, realized cost, support and alert usefulness. **Exit** with paid, renewed and cancelled counts and a decision.

### E   Expand what works  /  Sections 06, 19 to 23

Open enrollment gradually, finish secondary content and expand distribution only where retention and costs support it. Defer Studio, Agency and advanced integrations until their separate conditions are met.

**Planning unit.** Each numbered section can be split into independent changes at its subheadings. Use the phase exits as boundaries. A production release is a separate decision. Section 23 maps the later dependencies. Estimate effort after B exposes the actual gaps.

## 03 What to keep and what to change

> The repository already contains most of the hard parts. The first task is to connect them into a dependable service and remove duplicate decisions.

### What the code already gives us

- **Entry and ownership.** Public URL analysis, private preview, anonymous claim, account handoff and website capacity checks. The latest changes protect explicit confirmation and the free website slot.
- **Website experience.** Websites dashboard, persistent Site, categories, pages, activity, Flag evidence, private repair instructions and targeted verification.
- **Recurring work.** A saved monitoring intent, HTTP availability probes, scheduled analysis, retained coverage, incident and regression history, preferences and delivery records.
- **Operations.** Existing queues, browser lifecycle, provider accounting, entitlements, launch readiness, billing ledger, admin views and value analytics.

### First audit after approval

1. Record the deployed web and worker revisions, migration state, dependency health and enabled capabilities. Compare with the checkout. Record configuration names and outcomes only.
2. Save redacted examples of anonymous, beta, paid legacy, paused, full-capacity and removed-site journeys. Capture mobile, email and interrupted states. Inventory all public promises against actual checks.
3. Trace one check through request, queue, browser, evidence, UI, email, cost and recovery. Find duplicate work, stale results and gaps. Record elapsed time and time to the first usable finding separately.
4. Compare each proposed change with existing tests and production evidence. Mark it keep, adapt, build, hide or retire. Remove unused paths only after usage, redirects, permissions and historical access are proved.

### Scope of this review

The route register inventories 91 page files and 149 route handlers at this commit. It assigns review work by responsibility. Individual runtime paths and deployed configuration still need evidence. Dynamic pages may serve many URLs.

**Start here** · `PRODUCT.md`, `CANONICAL-SOURCES.md`, `SECURITY.md`, `docs/product/next-evolution.md`, `docs/product/relaunch-routes.csv`.

## 04 Define the offer before redesigning pricing

> Test one comprehensible subscription. Customers should know what gets checked, how often it runs and what happens if they stop paying.

### Proposed pilot limits to cost and verify

- **Free entry.** One public URL per check. Inspect the page and a small sample of linked destinations. Include the most useful supported fix and a bounded recheck. Apply abuse controls and disclose retry limits.
- **Pro at $19/month.** One owned website. Aim for ten-minute HTTP availability, a daily lightweight check of up to five important public pages, one automatically selected public customer path checked daily, confirmed alerts, weekly summaries and repeat checks of qualifying fixes within that coverage.
- **Scope.** Start with the homepage and linked pricing, signup or contact destinations. Explain the selected pages in plain language. Permit correction. Cost a trial limit of five active repair checks and ten manual verifications per month. Publish tested limits before taking money. No unlimited AI or arbitrary browser journeys.
- **Future offers.** $59 for five sites and $149 for twenty remain untested scenarios. Hide extra website and check packs from new customers until enforced. Preserve existing purchases.

### Entitlements and transition

The current policy offers optional weekly beta analysis. Active monitoring also enables basic uptime. Proposed access for new free accounts differs. Keep existing owners on their recorded rights through notice and an explicit migration decision. Never convert beta users into paying customers automatically.

Build a table covering anonymous, new free, existing beta, paid, grants, legacy buyers, past due, cancelled, paused and deleted states. Map save, manual check, uptime, analysis, Verify, alerts, history and export separately. Distinguish closing enrollment from changing service to existing owners.

**Accept when** the same account sees matching actions, cadence, price, limits and next step across pricing, dashboard, API, scheduler, email and billing. Include a beta account that declines the offer and an existing subscription that renews.

**Code** · `lib/billing/beta-policy.ts`, `effective-entitlements.ts`, `product-capacity.ts`, `lib/uptime/eligibility.ts`, `lib/marketing/copy/public-offer.ts`.

## 05 Homepage and product demonstration

> A visitor should understand what Fixflags does, recognize a costly problem and see one obvious next action on the first screen.

### Proposed first screen

**Website monitoring**

**Catch website issues before they cost you customers.**

Fixflags checks for downtime, broken links and SEO problems. Get an alert when something breaks, a clear fix and confirmation when it works again.

**Enter your website URL**    •    **Check my website free**

Use this draft only once the described service is available. Until then, identify the free check, opt-in beta schedule and actual notification limits beside the action.

### The rest of the page, in order

1. **Show the product.** Display an illustrative Site with “Website online” and “Signup link broken” together. Expand the Flag to show the source, failed destination, fix and verified recovery. Label sample data. Reuse real components and avoid fabricated activity.
2. **Show how ongoing monitoring works.** A short sequence of the first check, an email alert and the fixed result. Give frequency and coverage. A visitor can understand it without watching a video.
3. **Make the purchase concrete.** Free check versus ongoing service, one price when available, supported builders, scope limits, privacy and cancellation. Keep the same URL action at the bottom.
4. **Reduce navigation.** Product, Pricing, Resources, Sign in and the URL action. Move secondary solutions, tools, integrations, support and policies into relevant menus or the footer. Retain link discovery.

**Accept when** a first-time visitor can identify the service, name a failure it catches and start a check on a phone. Test with five unfamiliar owners. Proposed target is four succeeding unaided. Load the form before deferred previews.

**Code** · `app/(marketing)/page.tsx`, `components/marketing/homepage/`, `lib/marketing/copy/product-story.ts`, `brand.ts`, `care-homepage.ts`, `board-preview.ts`.

## 06 Every public entry point

> A person arriving from a search result, a shared link or an AI builder should see the same offer and keep the context that brought them in.

### Before the paid pilot

- **Pricing, onboarding plans and waitlist.** Render the same available offer. Explain frequency, limits, support, billing date, renewal, cancellation and current eligibility. Handle closed, invite-only, already subscribed and unavailable states. Preserve prior waitlist intent.
- **Product, how it works, coverage and comparison.** Publish what each supported check observes, a real sanitized example, exclusions, requirements, frequency and repair options. Distinguish public URL checks, optional connections and unsupported actions.
- **Tools, campaigns and issue pages.** Keep the broken-link, metadata and placeholder utilities useful on their own. Hand the tested URL, relevant result and safe attribution into the main flow. Avoid a second identical scan. Audit old aliases and ad destinations.
- **Legal and support.** Align privacy, security, terms, Help, contact, docs and transactional messages with data use, retention, ownership, provider processing, cancellation and beta transition. Review final terms before selling.

### Before broad distribution

Rework solutions, agency, AI builder, integration, resource, guide, blog, FAQ, demo and changelog templates in traffic order. Give each page a relevant example and one next action. Keep live setup instructions accurate. Label historical announcements and retire duplicate pages with mapped redirects.

Regenerate titles, descriptions, canonical URLs, structured data, social images and alt text, sitemap, robots rules, machine-readable summaries and internal search. Preserve valuable URLs. Keep account, private results, token links, demo fixtures and development pages out of public indexes.

**Accept when** a crawl of approved public URLs finds no broken destinations, stale purchasable offers or misleading capability claims. Check shared cards, empty search, 404s, redirects, consent choices and mobile navigation.

**Code** · `app/(marketing)/`, `app/(docs)/`, `content/docs/`, `lib/marketing/`, `lib/help/`, `lib/docs/`, `app/robots.ts`, `app/sitemap.xml/`.

## 07 First check, account and ownership

> Let the visitor see useful evidence early. Saving the result, paying and enabling monitoring are three distinct decisions even when they appear in one short flow.

### The happy path

1. **Enter a URL.** Normalize it, show the exact public destination and explain redirects. Give a precise entry error for inaccessible, invalid or unsupported targets. Deduplicate repeated submission.
2. **Show progress.** Use real milestones. Surface a usable finding while slower checks finish. Refresh or sign-in should resume the same check. Allow a safe retry after interruption.
3. **Deliver value.** Show the affected page, problem, evidence, likely consequence, fix and what was checked. For healthy pages, show named checks passed. For partial checks, distinguish coverage gaps. Avoid a manufactured problem to drive signup.
4. **Offer monitoring.** Preview the selected pages, next check and alert email. Explain the price and whether the account is eligible. Keep a secondary option to save or leave with the result.
5. **Confirm ownership and intent.** Resume via verified login. Confirm the exact website and available slot. Reuse existing claims and require appropriate authorization for connected actions. Obtain explicit monitoring consent. After purchase, show activation status and the first observation separately.

### Recovery cases

Preserve safe intent across sign-up, sign-in, password reset, two-factor authentication, invitation, checkout cancellation and a different device where authorized. Expired preview, wrong account, already claimed, site limit, duplicate domain and two open tabs each need a clear next step. Never evict another site to make space.

**Accept when** refresh and repeated confirmation create one owned site and at most one requested schedule. A private anonymous report remains private. Claiming alone starts no schedule. A payment callback cannot claim someone else's result.

**Code** · `lib/audit/claim-anonymous.ts`, `public-preview-scope.ts`, `app/(auth)/`, `app/api/me/claim/`, `app/(app)/dashboard/`, `components/sites/SiteResultsGate.tsx`.

## 08 Dashboard and site navigation

> The website owner should be able to answer three questions at a glance. Is monitoring running? What needs attention? When was it last checked successfully?

### Websites dashboard

- **No websites.** One URL field and a short explanation. Restore a pending result instead of asking for the URL again. Show a clear way to get help.
- **One website.** Open the site directly when there is no unfinished handoff, invitation or billing return. Keep Websites available in navigation. Respect existing deep links.
- **Several websites.** Put new serious issues and monitoring failures first. Show domain, monitoring state, strongest finding and last reliable observation once per site. Preserve sorting, search, pagination, role and capacity limits where relevant.

### Inside a website

**Overview** opens with the monitoring state and one highest-priority action. Follow with grouped Flags, a compact list of checks and recent verified repairs. Move the eight existing category cards and detailed evidence below the priority area. Avoid a composite score that hides an untested path.

**Flags** provides a searchable history of open, checking, fixed, returned and dismissed issues. Preserve exact links, filters and the existing resolved-history redirect. **Activity** shows scheduled observations, deployments, alerts, gaps and recovery in time order. **Settings** groups coverage, schedule, connections, recipients and removal.

Keep pages, individual checks, customer actions and technical evidence accessible from their parent item. Reuse existing panel routes and browser history. Keep assistant chat optional and unobtrusive. Preserve the difference between a paused monitor, a failed job and a broken website.

**Accept when** overview, list, Flag, history and email agree on scope and state. Returning from detail restores scroll and context. A partial check cannot turn the entire site green. A customer can find a serious Flag and the last successful check on a phone.

**Code** · `components/dashboard/WebsitesDashboard.tsx`, `components/sites/SiteOverviewWorkspace.tsx`, `SiteBoard.tsx`, `lib/sites/board-view.ts`, `navigation-continuity.ts`, `app/sites/[siteId]/`.

## 09 Coverage and priorities

> Make coverage a shared product contract. A page that loads, a working signup link and a completed signup are three different observations.

### Pilot coverage by existing area

- **Uptime.** Record HTTP availability, final destination, timing and supported certificate evidence. Confirm outages before alerting. Keep domain expiry claims out until a reliable source exists.
- **Pages.** Start with the submitted page, prioritize public navigation and visible customer actions, normalize redirects and duplicates, and cap depth. Report pages and destinations actually visited.
- **Conversion.** Follow one safe link to signup, contact, booking or checkout. Check destination and expected content. A successful link test says nothing about delivery of a form or payment.
- **Search.** Detect newly blocked indexing, accidental noindex, canonical changes and absent essential metadata. Describe technical eligibility separately from actual indexing, ranking or traffic.
- **Performance.** Compare like device and network measurements. Recheck abrupt changes against a stable baseline. Show unavailable measurements and their date.
- **Security.** Retain supported public HTTPS and configuration observations. Explain exactly what was checked. Avoid broad assurances.
- **Tracking.** Identify observed tags and changes under comparable consent conditions. Require separate evidence for successful receipt or attribution.
- **Accessibility.** Surface reproducible automated findings with affected element and fix. State what still requires human review.

### Shared catalog and severity

For each check record stable ID and revision, inputs, execution cost, permission, frequency, confidence, evidence, expiration, repair and repeatability. Map to existing card areas and check definitions. Use confirmed impact, reach and freshness for ordering. Keep improvements and uncertain suggestions separate from urgent incidents.

**Accept when** the coverage page, free result, paid plan, worker and email derive from the same capability decisions. Every claim maps to a passing case, failing case and unavailable case.

**Code** · `lib/audit/check-registry.ts`, `lib/audit/checks/`, `lib/sites/card-areas.ts`, `assessment.ts`, `coverage.ts`, `evidence-freshness.ts`.

## 10 Flags and repair

> A Flag should save the owner the work of diagnosing a problem. It should also contain enough evidence for a developer to act without asking for another report.

### One incident, one explanation

Group repeated findings from the same failing destination and shared source. Keep all affected pages and the exact check behind the group. Separate unrelated failures even when their wording is similar. Display first observed, latest confirmation, evidence confidence and current impact.

**Illustrative Flag**    “The signup link on Pricing opens a missing page.”

**Evidence**    “Get started on /pricing opened /signup and returned 404 twice. The homepage still responds.”

**Suggested repair**    “Point Get started to the current signup page or restore /signup. Check that the registration form appears.” Do not invent an intended destination or estimate lost revenue.

### Repair interaction

- **Owner.** Show the simplest verified next step and a copy action. Keep screenshots, affected locations and technical observations behind Details. Provide an accessible alternative when a screenshot is absent.
- **Builder or developer.** Generate one scoped repair brief from the same incident. Include reproduction steps, constraints, expected result and how to verify. Copy plain text where direct integration is unavailable. Never imply that copying changed the site.
- **Lifecycle.** Make Verify the next action. Support dismiss, snooze, reopen and report incorrect finding. A dismissed issue remains distinct from a verified recovery. Restore an expired action safely and prevent stale prompts from targeting a new incident.
- **Sharing.** Give a recipient only the intended redacted scope. Keep private material behind permission checks. Support revocation. Preserve existing report and share links.

**Accept when** one issue affecting many pages produces one actionable incident with complete evidence. Owner, shared reader and outsider receive the correct different views. Copy failure, stale evidence, no fix available and still-broken results have clear next steps.

**Code** · `lib/sites/repair-brief.ts`, `repair-delivery.ts`, `repair-scope.ts`, `components/sites/SiteFlagPanel.tsx`, `lib/improvements/`, `lib/security/share-grant.ts`.

## 11 Verify fixes and watch for recurrence

> After a supported repair, repeat the smallest reliable test that would catch the same failure again. The owner never has to author a test.

### Extend the existing evidence model

1. **Capture the original failure.** Retain site, environment, page, affected action or resource, detector version, comparable execution conditions and evidence reference. Use existing incident and attempt identities.
2. **Verify independently.** On request, supported deployment event or the next scheduled observation, recheck the same target. Coalesce duplicate requests. “Fixed” requires fresh comparable positive evidence. A lost page, excluded scope, different account or failed browser leaves verification open.
3. **Decide whether to repeat.** A deterministic public check inside active paid coverage qualifies. Reuse an existing binding or recorded responsibility first. Create a new versioned association only if required. Show “Watched”, “Verified once” or a reason the check cannot repeat.
4. **Control growth.** Deduplicate related checks. Set a measured cap per site. Reuse current observations only when comparable. When full, retain existing coverage, explain the limit and let the owner replace a check. Never silently drop protection.
5. **Handle change.** Confirm repeat failure, link it to prior recovery and alert once. A redesign, rule revision, target change, revoked access or pause must invalidate incompatible proof. Keep history and request fresh evidence before resuming claims.

### First proof case

On a controlled site, break the Pricing signup link, confirm the Flag, repair it and verify the form destination. Break it again. Expect one new alert linked to the original incident. Repeat with a missing button, delayed job, failed fetch, unrelated page fix and paused monitor. None should incorrectly certify the repair.

**Accept when** evidence survives restarts and replay, the owner writes no tests, the recurring work stays inside budget and every claim of ongoing coverage has an active schedule.

**Code** · `lib/sites/application/flag-verification.ts`, `monitoring-responsibility.ts`, `outcome-incidents.ts`, `lib/sites/domain/outcome-incident.ts`, `lib/audit/verify-flags.ts`.

## 12 Monitoring, scheduling and execution

> Separate cheap availability checks from expensive analysis. A slow browser or an exhausted AI budget must never disguise an interruption in monitoring.

### Three kinds of work

- **Reachability.** Keep the shared ten-minute HTTP scheduler and existing bounded public requests. Verify setup, target changes, confirmation, recovery and paused behavior. Track dispatch lag and unobserved slots independently of website failures.
- **Public quality checks.** Schedule a bounded page sample. Reuse compatible fresh observations. Recheck changed content and prior responsibilities, including previously failing destinations. Periodically refresh even apparently unchanged pages. HTML equality cannot prove scripts, external links or browser behavior still work.
- **Browser and AI work.** Use a browser for supported interactions and rendered evidence. Escalate ambiguous new findings to a model only within budget. Reserve broad scans for scoped discovery or explicit review. Give deterministic fixes without a provider call wherever possible.

### Refactor the existing scheduler

Keep one owner command for manual, scheduled, deployment and integration requests. Carry intent, permissions, target revision, cost reservation and a unique run key through admission and completion. Keep HTTP probes on their separate path. Coalesce bursts, spread due times, limit concurrency per tenant and origin, and prioritize verification over optional analysis.

Reconcile work after restart. Use bounded retries, expiry, cancellation and operator-visible dead ends. An older attempt must never overwrite newer evidence. Recheck authorization before work and publication. Pause stops both clocks. Payment, saving and activation remain independently observable.

**Accept when** simulated duplicated jobs produce one result and one charge at most. A stale lease, interrupted worker, provider outage or changed target leads to a safe retry or visible gap. Queue age stays within the advertised schedule under the approved pilot load.

**Code** · `lib/uptime/`, `lib/sites/application/monitoring-activation.ts`, `scheduled-runs.ts`, `scheduled-scope.ts`, `run-requests.ts`, `lib/queue/`, `worker/index.ts`.

## 13 Alerts, email and the quiet week

> The inbox is part of the product. A customer who never returns to the dashboard should still see that monitoring is running and know what to do when it finds a problem.

### Message inventory

- **Activation.** Confirm the site, monitored scope, expected cadence and recipient after setup. Distinguish waiting for the first observation from a successful check. Offer a test notification.
- **Serious new problem.** Confirm it using the detector's retry rule. Give the affected action, observation time, short evidence and one private link to the fix. Group duplicates. Consolidate failures caused by a single outage.
- **Recovery and recurrence.** Send one recovery for the same incident after comparable proof. Explain a returned issue with its prior fix date. A stale observation cannot close a newer incident.
- **Weekly summary.** Name what ran, relevant changes, verified repairs, unanswered checks and next scheduled work. A quiet week still shows actual coverage. Let the owner choose digest preferences and timezone.
- **Monitoring interrupted.** Distinguish an outage of our checks from an outage of their site. Explain the gap and what is being retried. Alert operations independently if the delivery system itself fails.
- **Lifecycle.** Coordinate sign-in, claim, billing, cancellation, inactivity, support and beta notices. Separate service notices from optional product or marketing email. Remove conflicting nurture and waitlist messages.

### Delivery integrity

Recheck recipient, ownership, current consent, suppression, incident and link scope at send time. Dedupe across retries and channels. Record queued, accepted, delivered, bounced and suppressed separately. Handle delayed events, complaints, unavailable recipients and a provider outage. Show delivery problems in settings.

**Accept when** an authorized test inbox receives the intended branded mobile and plain-text messages, private links resume after login and a bounce or revoked recipient cannot keep receiving alerts. Check a healthy week and an incomplete week.

**Code** · `lib/notifications/`, `lib/email/`, `lib/uptime/alerts.ts`, `lib/audit/watch-notification.ts`, `app/api/webhooks/resend/`, `lib/marketing/copy/notification-emails.ts`.

## 14 Settings, integrations and shared design

> Simple defaults remove setup work. Every consequential choice still needs a clear owner, a visible state and an easy way to reverse it.

### Website and account controls

Group site name, canonical address, monitored pages, check frequency, alert recipients, history and optional connections in Site settings. Preview the effect of changing a domain, pausing, resuming and removing. Revalidate new targets. Display the last successful observation separately from the next scheduled attempt.

Keep profile, sign-in methods, two-factor recovery, sessions, account notifications, billing, data controls and deletion at account level. Explain member and owner rights. Preserve invitations and team access without advertising new plans. Show pending external cleanup and provide a retry path. Never imply site removal cancelled a separate subscription.

### Connections and older experiences

Keep Google Search Console, Shopify, GitHub and deployment connections optional. Show scope, last successful sync, disconnected and revoked states. A failed integration affects only dependent evidence. Require separate permission for side effects. Keep account checks, form submissions, purchasing, repository writes, agents, MCP and CLI outside the default public journey.

Preserve existing API keys, compatibility endpoints, report history, scoped sharing, OAuth and app callback behavior. Test old bookmarks. Hide unproven setup paths from discovery. Keep prototypes and internal demo controls isolated.

### Shared interaction design

Reuse the mark, Inter type, semantic colors, spacing and existing controls. Define shared status, evidence time, action, incident and empty-state components. Use surface tone and spacing for groups. Give each fact one primary location. Cover keyboard navigation, focus return, screen readers, reduced motion, contrast, zoom, small phones and long URLs. Include loading, offline, error, retry, forbidden and expired states.

**Accept when** an owner can pause, reconnect, change alerts and remove a site without support. A member cannot gain owner controls through a direct link. Every important action remains available at mobile width.

**Code** · `DESIGN.md`, `components/ui/`, `lib/design/`, `app/(app)/settings/`, `lib/sites/application/settings-commands.ts`, `lib/integrations/`, `lib/teams/`.

## 15 Economics and infrastructure

> At $19 a month, an 80% gross margin allows $3.80 of direct monthly cost per fully paying site. Discounts, refunds and unreconciled usage reduce our room for error.

### Measure before committing to a schedule

The November sample in `docs/product/next-evolution.md` estimates one anonymous check at $0.043 and one deep review at $1.78. Each estimate represents one run. Thirty similar deep reviews would cost about $53 before other costs. The existing Watch readiness check allows $12 for 30 median executions. Passing that test alone cannot establish the proposed $3.80 total cost ceiling. Add a separate offer-level margin check.

1. **Instrument each run.** Record plan, purpose, tenant, outcome, retries, browser seconds, compute, bytes, provider, model, tokens, cache use, email and evidence storage. Record missing rates as unknown. Include failed and abandoned work.
2. **Separate costs.** Reconcile worker, web, database, cache, backups and storage with actual infrastructure bills. Split idle floor from incremental work. Include direct support and payment costs in the decision model. Track free acquisition costs separately.
3. **Bound work.** Verify provider versus application budget mode. Reserve before spending, settle actual usage once, limit concurrent work and handle uncertain receipts. Cap site, account and platform exposure. Disable optional AI first. Surface missing premium coverage immediately.
4. **Reduce waste.** Profile warm memory, idle browser processes, repeated captures, query volume, log retention and oversized receipts. Benchmark worker sizing against queue delay. Preserve the scheduler and recovery service. Prove historical evidence and restoration before compaction.

### Decision model

Compare quiet, high-change, large, broken and frequently redeployed sites. Report mean and 95th percentile cost by class and month, baseline spend and unpriced share. Compute break-even accounts from fixed monthly cost divided by positive contribution per account before that fixed cost. Avoid counting overhead twice.

**Accept when** measured, reconciled costs support the offer or a narrower alternative. Hold expansion when the average exceeds budget, outliers lack bounds or material costs remain unknown.

**Code** · `lib/billing/provider-budget.ts`, `lib/audit/provider-usage.ts`, `lib/analytics/check-cost.ts`, `lib/health/`, `prisma/schema.prisma`.

## 16 Billing, plans and commercial readiness

> Paid access is a policy and data migration. Flipping a checkout switch alone cannot safely launch this offer.

### Resolve the current conflicts

**Open beta.** The code fixes open beta on, and both paid-open helpers exclude it. Waitlist batches and access grants further govern admission. Introduce one server-side decision for closed, eligible pilot and open enrollment. Project it to clients. Preserve an immediate stop for new purchases.

**Pricing identity.** Current planned Pro, Team and Agency prices are $49, $149 and $399. Agency waitlist intent currently maps to Team. Reconcile stored plan, price ID, website quantity, grants, legacy credits and existing subscriber access. Version the pilot SKU. Never reinterpret an old transaction or treat waitlist membership as payment.

**Readiness.** The commercial profile requires automatic accounts. Either prove the existing full requirement or define and approve a narrower public-only commercial profile with account work explicitly disabled at all entry points. Retain every applicable billing, uptime, worker, delivery and reliability check. Never reuse free-launch success as paid approval.

### Complete the payment journey

Show the exact monthly amount and included website before checkout. Preserve the selected site and monitoring intent. Allow safe cancel, retry and return. Use verified server billing state for access. Show pending activation until scheduling succeeds. Recover paid-but-unmonitored accounts in operations. Provide receipts, portal, payment update, cancellation, effective date, grace policy and clear downgrade behavior.

**Accept when** test-mode purchase, duplicate and reordered events, failed renewal, recovery, refund, disputed or unknown price, cancellation, resubscription, portal return and a closed pilot all reconcile. Test old subscriptions, waitlist batches and concurrent purchases. Rehearse rollback with users already paying.

**Code** · `lib/billing/paid-open.ts`, `beta-policy.ts`, `stripe-webhook.ts`, `ledger.ts`, `app/api/stripe/`, `app/api/webhooks/stripe/`, `lib/health/readiness.ts`, `app/(app)/billing/`.

## 17 Admin, support and service reliability

> An operator should be able to explain what happened to a customer's website, which checks ran, what was sent and what it cost without reading raw production logs.

### Consolidate existing admin views

- **Operations.** Due versus completed checks, oldest job by class, scheduler drift, retries, active browsers, stale leases, worker heartbeat, model and mail availability, storage pressure and unknown spend. Show impacted sites and age.
- **Site and customer.** One chronological trace from acquisition and claim to entitlement, run, evidence, incident, notification, repair and billing. Show the least information needed. Keep sensitive evidence behind time-limited audited access.
- **Commercial.** Paid-but-inactive accounts, failed payments, mismatched access rights, unused purchases, pilot admission, first renewals and cost outliers. Reconcile actual sales separately from leads, grants, test users and forecasts.
- **Support.** Preserve existing feedback, contacts, draft messages and complaint handling. Add categories for false alert, missed issue, failed activation, unclear fix and excessive cost. Link privately to the relevant observation and support instructions.

### Operational recovery

Define service indicators for due-slot coverage, time to first observation, confirmation-to-notification delay, queue age, mailbox acceptance, stale checks and verification completion. Set thresholds from phase A and alert a responsible operator through a separate route. Detect a completely silent scheduler.

Document recovery for database pressure, unavailable Redis, stuck browser, bad deployment, notification backlog, model failure, missing price and failed purchase activation. Require confirmation, permissions and an audit trail for impactful operator actions. Allow scoped retry with duplicate protection. Preserve existing pauses and payment history.

**Accept when** a rehearsed missed run, bounced alert and paid activation failure are visible and recoverable. The operator can trace each incident through redacted identifiers. The affected customer sees a truthful state even during degraded service.

**Code** · `app/admin/`, `app/api/admin/`, `lib/admin/`, `lib/health/`, `lib/queue/recovery-scheduler.ts`, `lib/live-support/`, `lib/observability/`.

## 18 Data, privacy and migration

> Keep one customer record, one execution history and one set of permissions. Change how the product uses existing records before adding tables or retiring older flows.

### Data ownership

Reuse Project for owned websites, SiteOutcome and bindings for executable expectations, RunRequest for admitted analysis, Audit and verification receipts for evidence, Flag and Improvement for repair history, Uptime records for reachability and the billing ledger for purchased rights. Trace the separate Site and provisional data before changing any mapping.

Introduce only missing records after a schema gap review. Candidates include a versioned repeat-check reference, pilot entitlement snapshot and cost attribution. Preserve original incident, rule, environment, target revision, consent and expiration. Put typed decisions behind shared server readers and commands. Avoid duplicating eligibility logic inside React, email or background work.

### Protection and retention

Apply the current repository security requirements across direct links, APIs, jobs, exports, email, screenshots, integrations, support and shared reports. Check role, tenant and target at use time. Retain public fetch restrictions. Minimize captured content, strip sensitive query values, limit model inputs and exclude private pages, tokens and raw evidence from analytics.

Inventory retention periods and deletion dependencies for anonymous checks, screenshots, run logs, notification receipts, provider records and subscriptions. Define what is retained for evidence and billing. Test access revocation, export, account deletion, stale tasks and third-party cleanup. Preserve consent and suppression records where required.

### Migration sequence

Take a verified backup and restore it in isolation. Add compatible fields first. Backfill with resumable batches and no external effects. Compare old and new reads on representative accounts. Switch small cohorts only after discrepancies are explained. Keep old reads available during rollback. Delete obsolete data only under a later reviewed retention change.

**Accept when** before-and-after counts, ownership, rights, schedules, links, evidence and invoices reconcile. Rollback restores service without double sending, double charging or replaying user actions.

**Code** · `prisma/schema.prisma`, `lib/sites/`, `lib/security/`, `lib/storage/`, `SECURITY.md`, `docs/site-v2-migration.md`.

## 19 Measurement and distribution

> The primary measure is paying websites that renew with working monitoring. Dashboard visits tell us little about a product designed to work unattended.

### Measure one journey

Track eligible first visit, URL submitted, useful result viewed, claim confirmed, offer shown, checkout started, confirmed payment, monitoring enabled, first successful observation, first confirmed incident, delivered alert, repair handoff, verified recovery, recurrence, renewal and cancellation.

Join records using scoped pseudonymous identifiers and a versioned offer. Respect consent, filter staff, bots, grants and test transactions, and deduplicate retries. Distinguish account, site and incident counts. Never infer an actual payment from a return URL or a successful fix from a copied prompt.

### Weekly founder scorecard

- **Acquisition.** By source, show eligible visitors, submitted checks, usable results, median and slow-tail result times, free spend and cost per paid account.
- **Conversion.** Unique eligible owners paying within 14 days divided by owners shown the same offer. Report numerator and denominator. Track failed checkouts separately.
- **Activation.** Paid sites with consent and a successful scheduled observation within their first promised interval divided by paid sites due for that observation. List paid sites awaiting consent separately.
- **Trust.** Age of missed checks, confirmed incidents, false or duplicate alerts, delivery failures, verified fixes and median time to verification. Review a sample of apparently healthy sites for missed failures.
- **Retention.** Renewals divided by subscriptions due. Show cancellations, involuntary churn, recurring revenue, refunds, gross margin and support time by cohort. Compare quiet sites with sites that received incidents.

### Initial distribution

Start with existing qualified traffic, the free checker, issue pages, tools and opt-in beta audiences. Keep source context through sign-in and payment. Test search intent and builder-specific pages separately. Delay broad paid acquisition until conversion, retention and cost per retained site justify spend.

**Accept when** an example cohort reconciles from page events to server records, Stripe and known costs. Document missing observations. Never count a waitlist entry as revenue.

**Code** · `lib/analytics/`, `lib/growth/`, `app/admin/analytics/`, `lib/billing/ledger.ts`.

## 20 Pilot, rollout and stop conditions

> Spend in stages. If the owner cannot see the value or if delivering the service costs too much, resolve that before funding another redesign.

### Proposed decision thresholds

**After B.** Five unfamiliar commercial site owners try the experience. At least four should understand the result and activate a test monitor unaided. Run the complete failure, recovery and return sequence plus a healthy control. No duplicate alert or false recovery is acceptable in the controlled cases.

**After C.** Preserve the Watch readiness checks in lib/analytics/watch-launch-readiness.ts. Require a full 14-day window, at least 100 scheduled requests, 99% completion of comparable runs and the existing loss, alert, deduplication, quiet-success and cost checks. Separately target 99% of due checks within the promised interval. Review the weekly summary and every gap.

**During D.** Start with at most ten paying accounts. Assess the first 50 eligible owners shown the paid offer. Zero purchases after the conversion window calls for pausing expansion and diagnosing value, price or checkout. Fewer than 50 eligible exposures leave distribution unresolved.

**Before E.** Review the first ten subscriptions due for renewal. Aim for at least eight renewals and an 80% blended gross margin on recognized subscription revenue, with a bounded cost tail. A small sample guides the next experiment. It cannot substantiate a market forecast. Repeat with a larger cohort before scaling spend.

### When to stop

Immediately stop new enrollment for incorrect charges, cross-account exposure, silent monitoring gaps, repeated false recovery or runaway costs. Isolate the affected capability. Keep unaffected paid coverage running, identify impacted accounts, communicate verified impact under the release process and reconcile service or credit owed.

If customers use the check but decline monitoring, examine what they saw, perceived coverage, alert value and signup friction. If they pay and cancel, examine quiet weeks, signal quality and cost of acting on the advice. Change one material variable per cohort.

**Review packet** · Dated cohort counts, recorded objections, measured costs, unresolved defects, customer-impact summary and the specific next spending decision. New thresholds are proposals.

## 21 Verification and release

> Keep code tests, controlled execution, external delivery and customer adoption separate. Mark every result with the candidate revision, environment, scope and unresolved gaps.

### Focused checks by change

- **Public and workspace.** Extend CareHomepage, SiteResultsGate, WebsitesDashboard, SiteOverviewWorkspace, SiteBoard and SiteFlagPanel tests. Exercise empty, checking, stale, failed, partial, recovered and unauthorized states. Check shared copy, metadata and route destinations.
- **Identity and access.** Extend claim-anonymous, capacity, default-monitoring and monitoring-activation tests. Cross anonymous, owner, member, wrong tenant, revoked share and removed site with repeated requests and two tabs.
- **Execution.** Extend scheduled-admission, scheduled-completion, grouped-flag-verification, run-recovery and uptime tests. Cover timed retries, reordered responses, stale evidence, missed intervals, changed targets, incompatible proof and budget refusal.
- **Delivery and payment.** Extend notification delivery, eligibility, provider budget, checkout batch gate, subscription order, readiness, analytics and ledger tests. Use disposable data and provider test environments. Verify delivery in an authorized inbox separately.
- **Schema and runtime.** Follow repository checks for database changes, drift, worker lifecycle, webhooks and launch readiness. Match the deployed framework version. End-to-end and ad hoc browser runs require an explicit request under repository rules.

### Release procedure

Record the release manifest, privacy review, rollback owner, pilot size, tested backup, support process and current open issues. Deploy compatible readers before writers. Compare old and new results without duplicate work. Enable internal use, then invited accounts, then the approved paid cohort. Review delivery, drift and spend before each expansion.

Keep switches for new enrollment, optional analysis, repeat checks and presentation independent. Roll back readers and new admissions in reverse order. Preserve delivery receipts, subscriptions, verification history and queued ownership. Reconcile unfinished work before replay. Document any customer remedy.

**Accept when** the same release candidate meets its scoped checks, recovery rehearsal, provider evidence and commercial readiness. Explicitly list blocked tests and missing live proof. Hold claims that depend on those results.

## 22 Execution backlog and handoff

> Start with one measured vertical slice. Keep the rest of the plan visible so we can reject unnecessary work before committing to it.

### First six changes after approval

1. **A1  Product and design.** Confirm the category, proposed copy, scope, pilot cap and beta transition. Update the vision, strategy, PRD, roadmap and current plan in their canonical homes. Keep the implementation inventory factual.
2. **A2  Operations and data.** Produce the baseline, cost sheet, funnel definitions and eligibility matrix. Identify missing receipts, reconcile unknown pricing and document the maximum pilot spend before running external work.
3. **B1  Monitoring and evidence.** Establish the controlled healthy and broken site fixtures. Connect one public signup link to verification and recurrence. Measure cost and preserve existing monitoring intent.
4. **B2  Experience.** Build the first screen, preview, safe claim and simplified Site overview against the same evidence. Retain existing entry links and recovery paths. Present an activation preview without charging.
5. **B3  Communications.** Complete activation, new incident, confirmed fix, returned issue and quiet summary emails. Record inbox evidence and deduplication results.
6. **B4  Founder review.** Present the phone and desktop journeys, email set, measured cost, failure log, uncovered capabilities and estimate for phases C and D. Decide whether to fund the paid pilot.

### Later investment triggers

Prioritize multi-site work when owners actually reach a site limit and request another paid site. Add agency reports and team workflows when recurring buyers manage client portfolios. Expand authenticated forms and commerce only with permission, isolation, repeatable cleanup and proven costs. Consider builder integrations once copy and verification usage reveals which tools matter.

### How to use the register

The companion CSV (docs/product/relaunch-routes.csv) lists every tracked Next.js page and route handler by source path, workstream, first review phase, proposed disposition and acceptance check. It is an inventory of review obligations. Shared libraries, worker jobs, schemas, content and operational changes live in sections 03 to 21. Reconcile new or removed routes before execution.

**Completion** · Move approved decisions into the owning documents, attach acceptance evidence to the release record and retire conflicting copy, obsolete variants and unused code only after confirming compatibility.

## 23 Dependencies after the first review

> Authorize these work packages only when the preceding evidence supports them. Timing depends on the existing gaps, the observation window and actual renewal dates.

### C   Prepare a reliable pilot

- **C1  Coverage and cost.** After B4, freeze the check catalog, repeat-check limits and budget. Test quiet, broken and high-change sites. Hand the measured policy to design, operations and billing.
- **C2  Customer experience.** With C1, complete public promises, existing-account transitions, dashboard states, notifications, accessibility and support. Verify phone and desktop continuity against the route register.
- **C3  Reliability.** With C1, rehearse worker loss, queue delay, retention and restore. Implement the admin view and service alerts. Validate the approved commercial scope. C2 and C3 can progress independently.
- **C4  Observation.** After C2 and C3, collect the required reliability sample and review all launch checks. Track unobserved obligations separately from completed work. Allow more time if the sample is insufficient.

### D   Take payments safely

- **D1  Billing rehearsal.** After C1, test the versioned offer, checkout, entitlement migration, payment reversals and service restoration. This can overlap C2 and C3. Keep new sales closed.
- **D2  First sales.** After C4 and D1 pass, confirm the live offer, release authority, support owner and spend cap. Open the initial cohort. Reconcile payment, activation and first check for each account.
- **D3  Renewal review.** Wait for real renewal dates. Present paid, activated, retained and cancelled counts, direct margin and service failures. Use section 20 to choose expand, revise or stop.

### E   Expand selectively

Start with the best retained acquisition source. Check spend and service health before adding each cohort. Revisit secondary templates and multi-site demand. Schedule compatibility cleanup separately from product changes.

**Timing** · A full 14-day observation window and a first monthly renewal cycle are material calendar constraints. Existing qualifying evidence may count where it matches the candidate and scope. A simulated renewal proves billing behavior only.
