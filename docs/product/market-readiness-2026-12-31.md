---
status: supporting
authority: product
reviewed_at: 2026-12-31
supersedes: []
---

# FixFlags market decision, 31 December 2026

**Keep the free beta open for a measured trial with website owners. Keep Pro in early access.** The highest-value question is whether someone who has just published a change can find a real problem and prove a repair without help. The [shipping plan](shipping-plan-2026-12-29.md) defines the exit criteria.

## What we know

Production observations below are aggregates from read-only checks on 31 December UTC, before the preview save change. They cannot be attributed to that change.

| Evidence | Finding | Decision |
| --- | --- | --- |
| Free service at revision `ec7bad727` | The free-launch profile passed. The worker was on standby. | Confirm active worker and browser readiness separately on the new revision. |
| [Acquisition cohort](../../lib/analytics/acquisition-value-query.ts) as of 23:19 UTC, trailing 28 days | 13 initial anonymous starts, one still inside the seven-day follow-up. Of 12 mature starts, six had a completion receipt, one had a claim and one had a recorded issue cycle. No fix attempts or verification results were recorded. Six source audits were missing. | No conversion rate. The missing histories are unknown. The remaining observations cannot establish customer identity, usefulness or the reason someone left. |
| Production enrollment and waitlist, 23:24 UTC | Public and server enrollment closed. No allocated positions, email leads or account entries in the three waitlist tables. | No evidence of paid demand from these records. Keep the existing offer terms. |
| [Monitoring readiness](../../lib/analytics/watch-launch-readiness.ts), trailing 14 days | Zero qualifying schedules out of 100 required. No evidence of provider acceptance, deduplication or cost per completed schedule. | Collect a real sample. Never count manual checks, uptime pings, retries or fixtures toward the threshold. |
| Controlled PostgreSQL and component checks | The preview distinguishes a full account and missing save permission. Claim and archive tests exercised ownership, restoration, refusal and replay. Signed Stripe fixtures covered event ordering. | Browser continuity, mailbox delivery and a real purchase remain open. |

## Follow-up checks, 31 December UTC

At 23:33, Railway reported revision `ba3a548da` successful for web, worker and recovery. The production health response matched the commit. Free readiness, migration status, the active worker and browser, and operational health passed. The public discovery inspection passed 1,352 checks across 89 HTML pages and 90 sitemap URLs. Search indexing and acquisition remain unverified.

Four unclaimed private initial checks from the preceding 14 days had a recorded preview within two to three seconds of creation and completed in 35 to 60 seconds. This was a small, selected sample. Event timestamps do not measure when a visitor saw the result or establish whether the worker was cold.

At 23:37, a read-only Stripe sandbox inspection confirmed the Pro price, active tax configuration and default portal controls. The account had zero active test promotion codes. The hosted validation environment lacked a release date and both applicable promotions. Public enrollment remained closed. No payment or customer record was created by the inspection.

A signed fixture against disposable PostgreSQL confirmed that a hosted test webhook acknowledgement can leave the account and event ledger unchanged. The same test event applied once on loopback. Use the [local billing rehearsal](../stripe-setup.md#local-buyer-rehearsal) for the real provider sequence. Record the paid invoice, resulting entitlement, monitoring opt-in and recovery independently. Neither the fixture nor a configuration pass proves provider delivery.

## Five owner sessions

Recruit five unfamiliar people responsible for a live commercial website, including phone users. Use a controlled site and test account per person. Start from a fresh browser session on the same deployed revision. Keep private URLs, account details, tokens and message contents out of the notes.

**Give the owner this task.** You published a pricing page this morning. A customer says they couldn’t get started. Use FixFlags to find out what happened. Tell your builder what to change. Once the builder publishes, decide whether the problem is fixed and what FixFlags will do tomorrow.

For each session run `node scripts/release-fixture/owner-trial.mjs` in a fresh terminal. It prints a loopback pricing address and starts in `missing`. Use a separate approved HTTPS test hostname per session, routed to that process with caching disabled. Give the owner only the HTTPS pricing address. Production checks refuse loopback addresses. The trial site accepts only GET and HEAD. It collects no signup details and exposes no remote controls.

Type `restored` in the terminal after the owner hands off a fix. Record the printed time and verify the destination independently before asking the owner to continue. Type `missing` again for recurrence. Use separate control runs for `soft404` (a missing page served with HTTP 200), `redirect` (the original link redirects to a working page), `removed`, `changed` and `interrupted`. Confirm the HTTPS proxy preserves the intended response, particularly for a dropped connection that a proxy might turn into a 502. Close the terminal input and remove the test routing after the session.

The moderator starts with a working pricing page whose Get started link reaches a missing signup page. Let the owner decide what to do before giving hints. Record any intervention. Change only the destination after receiving the owner's repair instructions. Do not replace the original link. Ask what a successful recheck proves and whether monitoring is on. Opening a signup page does not establish that someone could submit the form.

| Owner | Device and input | First useful result / completion | Explained scope and found issue | Saved and handed off fix | Verified same link unaided | Understood monitoring | Hesitation or intervention |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Pending | | | | | | |
| 2 | Pending | | | | | | |
| 3 | Pending | | | | | | |
| 4 | Pending | | | | | | |
| 5 | Pending | | | | | | |

Require at least four of five to explain scope, identify the issue and verify the repair unaided. Separately exercise the keyboard, narrow layout, zoom, reduced motion, healthy destination, redirects, failed collection, removed link, changed target, account switch and interrupted save. Retain a redacted chronology of the same check through save, fix instructions, deployment and independent verification. Record recurrence separately. A page response alone cannot verify a changed or removed link.

## Before selling Pro

1. Observe at least 100 qualifying schedules over 14 days with at least 99% terminal completion. Verify a real controlled inbox receives one alert, a recovery and a new alert on recurrence. Confirm private links, pause and no duplicate alerts during the outage.
2. Reconcile guest and account positions. Exercise sandbox purchase, explicit monitoring opt-in, a deployment check with one debit, cancellation, renewal, refund and discount expiry. Keep the live pilot subject to founder approval.
3. Compare actual receipts with all direct costs using `npm run monitoring:margin`. At the [20% cost target](../../lib/analytics/monitoring-offer.ts), the $29 monthly price allows $5.80 in costs. The first 500 positions at 25% off allow $4.35 and the next 500 at 15% off allow $4.93. These are ceilings before refunds. Both discount windows end 12 months after launch. Include infrastructure, execution, evidence storage, email, payments and support.
4. Reconcile one authorized live purchase with activation, alert delivery, recovery and retained payment before expanding. A waitlist entry alone proves interest.
