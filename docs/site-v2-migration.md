---
status: canonical
authority: architecture
reviewed_at: 2026-10-10
supersedes: []
---

# Site and independent-monitor migration and reuse

**Implementation design.** The [vision](../knowledge/vision.md) determines the experience; [product-architecture.md](product-architecture.md) owns customer IA; [product-masterplan.md](product-masterplan.md) owns sequence. This file owns the transition from current code. [ROADMAP.md](../ROADMAP.md) orders the Site engineering cutover.

## Baseline and history

Observed implementation baseline at this planning pass: `e73552c8996639c4e4177a0935502f220de2b8e6`. This is a reference, not an attested production release.

Before implementation changes, inventory the actual working tree with its owners and make a deliberate Git checkpoint of reconciled work. Never reset, clean, stage everything, or declare uncommitted work backed up by GitHub. This documentation pass does not create a release, tag, push or deployment.

## Reuse map

| Existing foundation                                         | Target role                                                  | Transition requirement                                                                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project, productIntelligence, owned URL, watch fields       | Customer-facing Site backing and persistent understanding    | Keep physical Project naming initially; introduce a coherent Site-domain projection; enforce owner/session isolation                                       |
| Prisma Site and Page mapped to graph_site / graph_page      | Existing shared growth-intelligence data only                | Do not reuse as private customer Site/pages; no public graph access to private Site learning                                                               |
| Audit and AuditPage, execution ledger, capture/check worker | Timestamped analysis and evidence history                    | Analysis is an internal execution of the Site; stop making reports the customer object                                                                     |
| Flag occurrences, Improvement and attempts/verification     | Durable customer Flag with observations and recovery history | Prefer adapter over destructive rename; prove identity/recurrence and independently verified recovery; separate customer wording from legacy storage names |
| lib/audit browser and checks                                | Verify evidence infrastructure                               | Preserve Playwright, source attachments, safe interactions and fresh evidence; outcome verification can be targeted when criteria and scope are explicit   |
| lib/products/application and projections                    | Starting application boundary for Site operations            | Extend one command/query path; avoid separate dashboard, report and Shopify truths                                                                         |
| lib/signals and ProductSignal storage                       | Seed for purpose-specific Observe evidence                   | Existing narrow signals are not broad RUM; define minimum schema, consent, sampling, retention and cost before expanding                                   |
| Project watch and recovery scheduler                        | Durable Site care                                            | Current plan scheduling does not fulfill the promised Free Site; add policy, coverage freshness, resource budgets and alert behavior                       |
| ShopifyShop, RevenuePath, lib/shopify and lib/integrity     | Commerce connection and reusable journey probes              | Explicit verified tenant/Site link; preserve token/auth isolation and native installation; convert observations to the same Outcomes/Flags                 |
| Authentication and /post-login claim flow                   | Keep watching identity and idempotent claim                  | Preserve existing security; claim the same provisional Site/history and activate one schedule                                                              |
| Stripe, plans, billing and entitlement code                 | Commercial foundation                                        | Preserve customer/subscription IDs and existing access; adopt new responsibility limits only with deliberate entitlement transition                        |
| Brand tokens, UI primitives, evidence capture/display       | Shared visual foundation                                     | Keep original brand orange and typography; replace layout and report navigation; reuse components only if they suit the new contract                       |

Current source starting points: prisma/schema.prisma, lib/products/application/, lib/improvements/, lib/audit/task-contracts.ts, lib/audit/project-watch.ts, lib/queue/recovery-scheduler.ts, lib/integrity/, lib/shopify/, lib/billing/ and lib/auth/entitlements.ts.

## Domain and persistence sequence

1. Keep customer Site types and the adapter over Project without renaming global graph tables. `Project` remains the physical owned Product/Site root.
2. Adapt existing `SiteOutcome` rather than introduce Monitor/Task/Objective. Its current identity/inference/page semantics are retained; expectation, criticality, environment, enabled state, execution bindings, assessment/freshness and Flag attribution are additive.
3. Store page/action associations to Outcomes as many-to-many, scoped to the customer Site. Preserve inference source and user corrections separately.
4. Add versioned `OutcomeBinding`, idempotent tenant-scoped `RunRequest`, and evidence-backed `OutcomeAssessment`. Existing `Audit` remains the physical run ledger and is linked rather than renamed.
5. Normalize evidence and coverage by behavior, page, viewport, source and timestamp. Keep attempts separate from successful verification. Cadence, freshness, exclusions and missing context are explicit.
6. Establish durable Flag identity over repeated occurrences with safe matching. Reuse Improvement history where compatible; no global merge based solely on URL/title. Preserve source evidence and verification receipts.
7. Preserve provisional anonymous Site ownership and idempotent account claim. Same hostname is not identity or authorization. Handle repeat imports and native Shopify linking explicitly.
8. Preserve connection ownership and history events. ShopifyShop has its own domain identity; host detection alone cannot connect it to an arbitrary account's Project.

## Replace the experience

The new primary surface is the Site with Home, Flags and Site navigation. Retire score-first report entry, Agent | Report split, report-as-product navigation, fixed customer rubric taxonomy, and separate Shopify commercial onboarding from the new journey.

Keep old report URLs, public-safe evidence and existing APIs working as compatibility behavior until the transition is tested. A public old report link must never redirect an unauthenticated viewer into private Site history. Owners may receive a deliberate transition link. Do not mutate immutable historical evidence to resemble new output.

Old review rubric/check IDs can remain internal compatibility fields. They neither dictate customer navigation nor limit new coverage. Old tests for old routes remain meaningful until those routes retire. Add new behavior tests for the Site; do not rewrite expectations to hide a broken migration.

## Teams

**Implemented 2026-11-14, not yet publicly claimed.** Shared work on Sites uses a Team anchored to one owner account, added by the additive `20261114120000_team_workspaces` migration (`teams`, `team_memberships`, `team_invitations`). Existing `Project` rows, unique constraints and ownership are unchanged: every Site the owner account owns belongs to its Team, and `Project.userId` stays the single Site authority. This avoids a Site-to-organization backfill, a second ownership truth and a rewrite of the owner-fenced execution, credential and notification invariants.

Consequences: a person can own their own Sites and belong to several Teams; Websites lists both. A Site moves between Teams only through the existing ownership transfer. Members work under the owner's authority with the bounded capabilities in `lib/teams/permissions.ts` ([SECURITY.md](../SECURITY.md#team-access-invariants)). Not yet built: Sites owned by a Team independent of any person, transferring Team ownership, per-member attribution on runs and fixes, member notification preferences, and plan packaging. `Plan.TEAM` remains a billing tier only; Team access is not gated by plan.

## Billing and monitoring

The current monthly review model and Studio scheduling are baseline behavior, not the v2 business model. Phase 4 must define sustainable free watch and paid responsibilities with measured execution cost. Preserve plan infrastructure and historical usage; specify how legacy balances/limits map before enabling the new model. No silent downgrade, retroactive charge or invented quota.

“Keep watching” requires an acknowledged durable schedule and visible scope. If account creation succeeds but scheduling fails, retain the Site, show the failure, and offer retry. “You're covered” is not merely a signup success message.

## Cutover and rollback

Use additive data changes and exercised adapters first. Backfill only necessary ownership and provenance; dry-run on disposable fixtures, with resumable/idempotent execution and row-count reconciliation. Preserve original references until parity is proven.

Before removing old UI or tables, prove existing login, subscriptions, anonymous claim, shared access, worker recovery and old link handling. Keep a documented deployment rollback compatible with additive schema and preserved data. Do not create permanent off-by-default feature paths; a temporary migration path must have an owner and removal criterion.

Release readiness requires the project's existing exact-revision deployment evidence plus the new Site acceptance journey. Neither this plan nor a green legacy report suite is a v2 launch receipt.
