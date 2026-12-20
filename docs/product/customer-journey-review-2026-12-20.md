# FixFlags product review and completion plan

20 December 2026. Local changes based on `cc50da546`. A local pass establishes behavior for a controlled input. Production delivery, commercial viability and customer understanding each need separate evidence.

## What a customer should understand

A visitor can check one public page. FixFlags shows what it observed, when it checked and the next action. Saving preserves the evidence and opens the private report. Automatic checks and email alerts require a paid plan and a deliberate choice to start monitoring.

The main journey is **Check → Flag → Fix → Verify**. Auth, settings, integrations and payment should appear where they help someone complete that journey.

| Moment | Primary information | Next action | What to keep out |
| --- | --- | --- | --- |
| Home and search landing | A concrete failure, the visitor impact and one web address field | Check my website free | Pricing details and unconfirmed diagnosis |
| In progress | Queued or running state, then the first reliable observation | Read the finding or wait | A fake completion percentage or an early sign-up wall |
| First result | Public page outcome, check time, practical repair | Recheck a page error or save the report | Private screenshots, full URLs and technical receipts |
| Recheck | Two dated observations and what changed | Fix the remaining problem or save the check | Claims about downtime duration, cause or an entire journey |
| Saved website | Current Flags and status, then monitoring | Open a Flag, copy instructions, verify | Competing upgrade prompts and duplicated counts |
| Incident | Last successful observation, first failure, confirmation and recovery where available | Inspect evidence or verify the change | An inferred outage start or an unproven culprit |
| Pricing and waitlist | Available coverage, price, frequency and the action's consequence | Join the selected list or choose Pro when open | Automatic enrollment, implied discounts or hidden email changes |
| Settings | Actual schedule, ability to pause, alert destination | Confirm activation or change preferences | A schedule that appears active on a free account |

## Decisions and acceptance

### 1. Make verification worth returning for

The original free preview replaced a page error with a green result. A visitor could no longer compare the two. Keep a compact pair of page responses from the existing private parent and retry. Use the same receipt reader before and after archival. Require the exact address, retry marker, private scope and ordered check starts. Expose only the original failure type, bounded HTTP code when available and timestamp. Reject unknown shapes. Preserve polling compatibility for tabs opened before deployment.

Verify HTTP 503 followed by HTTP 200 after archive, reload and keyboard activation. Also cover a different failure, missing evidence, remaining metadata findings, no access, wrong Site and old clients. A successful HTTP response establishes only the response. It does not prove that signup or checkout works.

### 2. Make the paid offer understandable before email capture

Share the Pro price, schedule and availability across pricing, the website overview, settings and waitlist. Keep the two primary plans visible. Give customers managing several sites a secondary path to planned Team and Agency lists. State the frequency of the two different checks. Show what a visitor is signing up for before the form, with a visible input label and a confirmation tied to the selected plan.

Verify signed-out Pro and Agency joins, changing plans after success, a free owner opening settings, a paused schedule, no automatic activation, 320 px reflow, light and dark themes, keyboard access and link destinations. Treat a waitlist join as interest. It cannot count as revenue or activation.

### 3. Protect the customer's account

Use an explicit submission to join. A different waitlist contact must leave the login address unchanged. Bind pre-account grants only to a verified, active account with the matching address. Claim the pending record and apply the grant in the same transaction under the plan lock. The receipt must avoid promising a discount to an email-only lead. Keep the Agency plan name and price in interest reporting while retaining the existing shared Team cohort. Handle mail rejection independently of the committed join.

An admin invitation is a distinct path. Issue it for the login address. Show the plan, ask the recipient to sign in and require explicit acceptance after the return trip. Opening the link, scanning it or using a different account cannot activate anything. Consume the code and record the grant atomically. The grant leaves checkout policy, subscriptions and monitoring unchanged. For an older invitation issued to an alternate contact, verify the intended owner and issue a new invitation to the account address.

Verify concurrent joins, an alternate contact, an unverified address and a repeated claim against disposable PostgreSQL. Check that stale browser state cannot submit a form and that the mail recipient never receives someone else's account name. Before opening paid enrollment, reconcile the published tier commitment with email-only entries. Today lead capture and assignment of an account position happen at different times. Preserve existing promises and establish a reviewed cohort reconciliation before changing historical positions.

### 4. Keep operating costs observable

During a local five-cycle rehearsal the fourth cycle exceeded Prisma's five-second transaction deadline. The failure occurred at candidate selection under concurrent load. It did not establish which resource stalled. Search for eligible families before the write transaction, then lock one bounded batch, lock its retries and apply the full policy again. Keep the original deadline, ownership safeguards and claim grace period. Record the slowest retention pass in each cycle, including asset processing. Verify that renewing a locked batch does not block removal of the next eligible report.

The two same-site production checks behind the earlier cost estimate cannot establish typical usage. Treat the $100 budget as a planning assumption. Compare a representative sustained sample with the actual Railway invoice. Separate worker CPU, resident RAM, public traffic, database volume and bucket storage. Avoid adding the internal browser estimate to the same hosted compute. Track completed, failed, retried, saved and expired checks separately.

Use the [existing retention and capacity procedure](../release-evidence-runbook.md#automatic-cleanup-and-the-5-gb-capacity-plan). At 1,000 daily checks, require a stable queue across burst and idle periods, a measured distribution of first result and completion times, confirmed physical deletion of expired objects, and a verified saved report through the retention boundary. Check physical volume, WAL and compact table size separately. The 70% and 85% volume thresholds are 3.5 GB and 4.25 GB. A six-visitor burst and a 30,000-row database rehearsal answer different questions. Neither establishes a full month of sustained production traffic.

### 5. Verify the release against real conditions

| Order | Evidence required before making a claim | Remaining boundary |
| --- | --- | --- |
| 1 | Run the focused suites, type check, production build and isolated worker journeys. Exercise mobile, desktop and a refreshed report. | Record the exact scope, failures and any skipped cases with the candidate. |
| 2 | Monitor worker completion, timeliness, comparable coverage, late cleanup, first useful result and alert delivery. | Use the [monitoring evidence window](incident-and-release-completion.md). Capture at least 100 qualifying scheduled runs over 14 days and review the 99% target and exceptions. |
| 3 | Verify a selected GitHub installation, failed and preview deployments, rollbacks, competing pushes and revocation. | Keep a deployment as context until direct evidence supports causation. Do not enable broad access for this test. |
| 4 | Verify the merchant account, price, applicable taxes, portal and signed events against the [billing runbook](../stripe-setup.md). | Prove hosted purchase, renewal, cancellation and delivery to a controlled inbox. Keep paid checkout closed until authorized. |
| 5 | Confirm comprehension and conversion. | Observe first-time visitors explain what failed and when, identify what remains unknown, fix and recheck without assistance, then explain what Pro adds. Compare anonymous check starts with saved reports, verified repairs and paid activation using distinct people and sites. Exclude staff and fixtures. |

## Research that informed the review

[Checkly's monitoring workflow](https://www.checklyhq.com/product/detect/) puts supporting evidence beside the alert. The free result can convey a useful change with two existing response facts, without rerunning an AI analysis. [Sentry's issue details](https://docs.sentry.io/product/issues/issue-details/) and [release history](https://docs.sentry.io/product/releases/) informed the distinction between observed timing and possible causes. [W3C status message guidance](https://www.w3.org/WAI/WCAG21/Understanding/status-messages) informed progress updates without unsolicited focus movement. [W3C form labels](https://www.w3.org/WAI/tutorials/forms/labels/) and [feedback guidance](https://www.w3.org/WAI/tutorials/forms/notifications/) informed contact and success states.
