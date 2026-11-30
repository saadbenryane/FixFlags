# lib/billing/ - Billing & Subscriptions

## Responsibility
Subscription management, credit tracking, audit limits, Stripe integration, cost estimation.

## Entry Points
| File | Purpose |
|------|---------|
| `credits.ts` | AI credit tracking (prescription costs credits) |
| `plans.ts` | Canonical plan names, prices, and usage allowances |
| `config.ts` | Stripe config (prices, products) |
| `costs.ts` | `MODEL_RATES` for LLM cost estimation (keep in sync with `judge-config.ts`) |
| `env.ts` | Billing environment variables |
| `notify.ts` | Usage threshold notifications |

## Architecture
- **Public packaging:** `PLANNED_PAID_PRICING` in `beta-policy.ts` is the one source. Paid plans are priced per account plus a monthly fee for each additional website: Pro $49 a month (1 website), Team $149 (5, internal plan TEAM, formerly Studio), Agency $399 (25, no internal plan yet). Paid plans are waitlist-only; open beta is free on one website. Internal 3/30/90 review pools remain enforcement details and are not customer packaging; legacy deep-review counters remain persistence-only.
- **Capabilities:** Every plan has the same web product. Plans differ by monthly usage only.
- **Credits:** AI prescription gated by `includeAi` + available credits
- **Stripe:** Hosted Checkout + Customer Portal + webhooks (`app/api/stripe/webhook/route.ts`)
- **Cost tracking** preserves per-provider token and cache usage. Progressive task settlement records occupied browser capacity. The cost projection prices it with the configured rate when every collection attempt has a complete measurement.

## Integration Points
- **Audit creation:** `lib/audit/create-audit.ts` checks limits before enqueue
- **AI prescription:** `lib/audit/enqueue-ai-review.ts` checks credits
- **Stripe webhook:** `app/api/stripe/webhook/route.ts` updates subscription state
- **Cost persistence** uses `persistAuditRunCost` in the initial finalizer and the prescription settlement. Browser capacity comes from the task ledger. Provider usage comes from the response ledger when available.

## Invariants
- New URLs, update reviews, and completed scheduled Watch reviews use the same Product Review allowance
- Usage periods roll atomically; Free uses UTC calendar months and paid plans use Stripe subscription periods
- Anonymous wedge: 1 teaser audit (triage only, fix prompts stripped)
- A claimed anonymous teaser counts once against the current monthly Product Review allowance
- `MODEL_RATES` in `costs.ts` must stay in sync with `judge-config.ts` model IDs
