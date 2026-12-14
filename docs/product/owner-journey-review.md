# FixFlags owner journey and release plan

Reviewed 14 December 2026. This is the next pass on the [35 acceptance decisions](incident-and-release-checklist.csv). The [previous verification record](incident-and-release-completion.md) distinguishes the controlled browser, inbox and billing exercises. Those results apply to the tested revisions.

## Product and information architecture

The buyer runs a website and rarely checks it after publishing. The first useful result is one problem they can see, understand and verify. The ongoing reason to pay is a credible warning when a later check finds a change.

1. **Homepage and free check** answer what FixFlags can find. Start with the address field and one illustrated failure. Keep the weekly review, ten-minute uptime interval, price and next action together in the monitoring section. Make examples safe to explore without leaving for a fictional website.
2. **Report and signup** answer which site was checked and which results are private. Preserve the intended destination after authentication. An expired claim needs a clear path to a fresh check.
3. **Overview and alert** point to one priority action. Attach the site, affected path and observed time to the issue. Keep grouped mail readable when some findings recover and others return.
4. **Flag** owns the response, supporting evidence, next repair step and recheck. Show the observation even on a first check. A prior comparable pass bounds the possible start. A reported deployment between checks is a lead only. Put code comparison and release history in Timeline. A push alone proves neither deployment nor cause.
5. **Settings** owns monitoring frequency, consent, notifications and pause. **Billing** owns price, renewal and cancellation. One paid website costs $29 USD monthly at launch. Weekly reviews and uptime checks every ten minutes start with explicit opt-in. Keeping the website or subscribing alone starts neither.
6. **Recovery** belongs to a successful check of the original problem. Keep partial, inaccessible and ambiguous results visible. Preserve the old incident when it recurs.

## What informed this pass

[Better Stack’s incident record](https://betterstack.com/docs/uptime/api/list-a-single-incident/) separates several event times and allows the cause to be absent. Keep evidence time independent from notification time. [Oh Dear’s broken link guide](https://ohdear.app/docs/features/broken-links-detection) describes ambiguous timeouts and crawler load. Keep incomplete observations out of timing claims and avoid extra requests merely to fill the interface. [W3C status message guidance](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) supports announcing updates without forcing focus changes. Return keyboard users to the control that opened the example.

## Changes in this revision

- **Monitoring and data, B01, B03, B08, B10.** Keep the observation time of a newly checked destination separate from older evidence reused on the same page. Use the matching audit, task, source page and destination. Inconsistent current evidence suppresses the time. Inconsistent previous evidence suppresses the previous pass. Older receipts only carry the precision originally recorded. No historical backfill or additional probe is implied.
- **Design and product, B05, B06, B09, B11, D01.** Reuse the timeline in the sample and private Flag. Display the specific remedy before copying it. Align the sample alert, history and details. Link directly to the currently available offer. Derive the demo schedule and Pro entitlement from the same policy. Preserve existing custom entitlements.
- **Quality.** Exercise the receipt, email, site panel, sample, keyboard return, narrow layouts and isolated signed-in journey. Check that removing the prior audit relationship retains a single observed time. Review the compiled public pages, product guardrails and both service versions on release.

## Work still required for acceptance, in order

### 1. Qualify the release and start observation

- **Product and quality, A01, A05, B06, B07, B11.** At each candidate, trace the real homepage through the offer, the address handoff, private claim, Flag and verification. Review the supported public links and indexed metadata separately. Run five unfamiliar owners through the flow including phone use. Ask them to name the problem, say when it was observed, explain any deployment uncertainty, find the repair and verify the fix. Four of five must do this without coaching. Record each hesitation and correct misleading copy at its source.
- **Operations, A02, A03, A04, D06.** Use the read-only production report and versioned offer. Require a full 14-day window with at least 100 qualifying scheduled reviews, 99% terminal completion and a separate review of punctuality, comparability and delivery. Keep collecting until eligible volume exists. Exclude pings, retries and manual checks from the denominator. Attribute compute including retries, remaining infrastructure, evidence storage, model use, delivery, fees and support once per site-month. Flag missing costs. Compare with 20% of realized revenue, $5.80 at full price before adjustments. The earlier infrastructure bill cannot establish this.
- **Monitoring, operations and security, B02, B04, B12, D04.** Replay controlled failures, observer errors, redirects, redesigns, mobile-only problems, mixed recovery and recurrence. Require one notification per qualifying event, no false recovery, and no cross-account access. Interrupt the queue, restore a disposable backup and rehearse rollback. Record the exact web and worker revisions and retained evidence.

### 2. Prove purchase and retention of access

- **Billing and quality, D01, D02, D03, D05.** Repeat the separate sandbox exercises as a single buyer journey with provider delivery. Prove declined and repeated checkout, signed activation, one account allowance, zero scheduled work before consent, pause, resumed monitoring, delivered failure, signed-out return, verified recovery, cancellation and revocation at period end. Reconcile renewal, discounts and refunds with the ledger. Keep fixtures out of customer reporting.
- **Billing and founder, D07, D08.** Follow the [Stripe runbook](../stripe-setup.md) for live price, portal, terms, tax, signed events and promotions. Inspect monitoring readiness separately from optional test-account automation. Keep public enrollment closed pending evidence and approval. Limit the first invitation group to ten and reconcile the first settlement and entitlement before expanding.

### 3. Prove optional deployment context independently

- **Integrations and security, C01, C02, C03, C04.** Use a selected, authorized repository and site. Check generic and Railway events, host and production binding, preview and failed deployments, duplicate and out-of-order events, rollback and competing versions. Revoke access while work is queued. Verify retention, redaction, disconnect and deletion.
- **Monitoring and product, C05, C06, C07.** Compare exact served revisions, charge one allowance for duplicate deliveries and recheck the original action after an eligible release. Hide unsupported cause claims. Publish integration controls only after provider proof. The core journey must work without a repository.

### 4. Decide whether to expand

- **Product and founder, A06, E01, E02.** Measure 14-day purchase and activation for 50 mature eligible exposures, excluding staff, fixtures and grants. Review incident usefulness, time to verified recovery, refunds, churn and the first ten renewals. Prioritize integrations by unresolved customer incidents and measurable repair time saved relative to cost.

## Verification record for this pass

- **Source and build.** The production build completed including TypeScript. The focused suite passed 479 tests across 29 files, spanning discovery, finding delivery, timing, entitlement policy, site controls, previews, the landing page, pricing and metadata. Changed TypeScript files passed lint. The UI, copy, product, route and plan checks passed.
- **Interaction.** The Chromium suites covered the public sample at seven widths in light and dark, 200% text in workspace views, native copy, and an isolated paid account with a simulated repository comparison. The signed-in review covered a Flag with a reported deployment, disconnect and a single observation without a prior pass. It checked the affected views at 360 and 1280 pixels against selected automated accessibility rules. The anonymous form test supplies a check response without a claim cookie and verifies the saved destination at sign-in.
- **Issues found by browser review.** A server and WebKit date mismatch could replace the initial content. The recovery checkbox shrank on phones, the address could collapse at larger text sizes, and loading a repair preview could lose keyboard focus on close. Use fixed sample month labels, the standard checkbox, a wrapping address form and explicit focus return to the preview trigger.
- **Limits.** The isolated run used a disposable database and local services. It did not deliver provider mail or exercise a live checkout or GitHub installation. No conclusion about conversion, commercial readiness or independent usability follows from these checks.
