---
status: canonical
authority: product
reviewed_at: 2026-12-13
supersedes: []
---

# Business and plan strategy

## December 13 monitoring pilot

Measure a single one-site offer at $19 per month with a target direct cost ceiling of 20% of realized revenue. Use actual observations for scheduling and limits. Require a representative cost sample before public pricing. Keep manual checks free on one website. Require paid-plan access and explicit opt-in for scheduled analysis, uptime and monitoring email, including during beta. Preserve purchased allowances and saved intent. Communicate the change before rollout. Never map old price IDs, Team waitlist intent or purchased credits to a new subscription.

[Work packages](../docs/product/relaunch-review.md) govern the pilot sequence. The existing runtime policies in lib/billing remain authoritative for access until the commercial release. No automatic beta conversion.

## Earlier assumptions and compatibility history

**TARGET direction from the accepted September 21 vision.** Existing billing and plans are reusable infrastructure. Current prices, identifiers, quotas and checkout behavior are owned by lib/billing/, lib/auth/entitlements.ts and their tests; this document does not silently change customer entitlements.

## Historical free relationship (superseded for monitoring)

**Founder direction, October 11:** offer the full supported product free during open beta on one website, with any supported monitoring schedule and no commercial usage quotas. Learn from unrestricted actual use rather than imposing a promotional spend budget. Keep account ownership, explicit protected-action authorization, execution deadlines, and concurrency safeguards. Retain a useful Free plan after beta and communicate changes before the temporary promotion ends. Paid access remains on the waitlist.

A URL gives useful understanding before installation and ideally before account creation. Keeping the Site creates the relationship and provides enough real ongoing monitoring to demonstrate care. The free product is not merely a static report or a signup teaser.

Observation should increase usefulness at sustainable cost. Avoid treating installation itself as an immediate paywall trigger. Bounded abuse protection, collection limits and transparent retention are compatible with meaningful free value.

## Paid responsibility

Paid plans deepen how much responsibility FixFlags takes: checking frequency, page and Outcome coverage, verification depth, history, observation scale, useful premium context, alert speed, Sites, collaboration and agent workflows. The same underlying evidence standards apply at every tier.

**Founder direction, November 11:** plan account-level website bundles. Pro is planned at $49/month for one website, Team at $149/month for five and Agency at $399/month for 25. [Beta policy](../lib/billing/beta-policy.ts) owns the planned prices. The October per-website Pro/Studio monthly check allowances are previous packaging assumptions. Uptime runs separately from deeper checks.

One website check is one bounded run of the available FixFlags suite across configured coverage. Do not describe it as only browser verification, a charge for each internal check, or unrestricted crawling of every page. Custom scheduling changes when checks run, not their monthly allowance. Thirty checks is an allowance, not a promise of a check every day in every calendar month.

Team access shares the owner’s Sites separately from the legacy Team billing tier. Collaboration seat pricing remains undecided.

Deployment checks require an explicit supported integration and a production receipt for the supported scope. A repository push alone does not establish that the live website changed.

During open beta, all supported features, custom schedules, and unrestricted commercial usage remain available on one website. New paid access stays on the waitlist. The explicit beta policy keeps checkout closed even if old paid-opening flags are set. Stored subscriber prices and allowances remain independent of the promotion. A waitlist entry records interest and does not add a website, start a subscription, or charge the user.

These are planned offers, not live purchases or validated willingness to pay. Before paid launch, enforce the shared allowance across manual, scheduled, and integration-triggered runs without charging uptime against it. Keep a bounded execution scope, independent evidence standards, ownership checks, and execution deadlines. Preserve the existing waitlist discount commitments and migrate legacy subscribers explicitly without silent repricing or downgrade.

Reconcile actual per-Site and account-level execution cost before opening checkout. Model margin at bundle capacity, including payments and support. Maintain evidence standards and stated cadence while closing execution, quota and billing gates. The [November commercial recommendation](../docs/product/product-strategy.md) proposes a separate validation offer and target customer.


## Distribution and positioning

One product with URL-first discovery, useful Flag sharing, agent handoffs, agency/client loops and continued care. Shopify is the first focused commerce wedge and a native installation route into the same Site. It is not a second company-wide product architecture.

Phase order and pending commercial decisions live in [ROADMAP.md](../ROADMAP.md). Claiming adoption, uplift or revenue saved requires actual evidence.
