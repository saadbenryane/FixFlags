---
status: supporting
authority: operations
reviewed_at: 2026-12-13
supersedes: []
---

# FixFlags Pro billing

Pro costs $29 USD per month plus applicable tax, billed per account. It covers one website with opt-in weekly checks, availability every 10 minutes, email alerts and five combined deploy or integration checks per billing month. Manual beta access stays independent. Team, Agency, add-ons and credits are closed to new purchases. Keep any historical price mappings needed by existing subscribers.

## Why $29

Railway usage for November 2 through December 2, 2026 was $50.88. Worker spend was $27.21, Postgres $16.08, web $6.57 and other services $1.02. The partial cycle through December 13 was $14.51 when read. Verify with `railway usage projects --project FixFlags --period previous --json`. These are project costs, including idle capacity. They do not measure the marginal cost of a monitored website.

For planning, reserve $5.50 per paid site each month. Ten automatic reviews at $0.32 use $3.20 of that reserve. The remaining $2.30 covers a contingency for uptime, retries, notifications and other variable usage. $0.32 rounds up a local high-end scan estimate from a small sample. Production scan, support and acquisition costs remain unmeasured. Open beta manual usage is uncapped by month. Treat the reserve as a sensitivity assumption, never as a cost ceiling.

Using [US Stripe pricing](https://stripe.com/pricing) for domestic cards and Billing, plus [Tax](https://stripe.com/tax/pricing) where applicable, the example fee is 4.1% plus $0.30. Replace with the actual account rates, customer mix and currency fees. Monthly contribution before support, acquisition and overhead equals accounts times (price times 0.959 less $0.30 less reserve) less $50.88.

| Monthly amount collected | Contribution per account before infrastructure | Accounts covering infrastructure |
| --- | ---: | ---: |
| $19 | $12.42 | 5 |
| $21.75 with the first launch discount | $15.06 | 4 |
| $24.65 with the second launch discount | $17.84 | 3 |
| $29 | $22.01 | 3 |
| $39 | $31.60 | 2 |

$29 leaves room for the promised discounts and matches the existing Pro sandbox price. Ten full-price subscriptions yield about $169 monthly contribution under this model. Doubling the reserve to $11 lowers it to about $114. Demand, conversion and realized margins still require observation.

## Configuration and verification

1. Keep `STRIPE_PAID_OPEN=false` and `NEXT_PUBLIC_PAID_OPEN=false` until the target environment is ready. The public switch is baked into the web build. An unset or invalid `STRIPE_ENROLLMENT` closes purchases. Closing checkout leaves billing management and webhook processing available.
2. Create an active FixFlags Pro product and a licensed, flat USD monthly price of 2900 cents, quantity one, with exclusive tax behavior. Use the offer above for the description. Set `STRIPE_SECRET_KEY`, `STRIPE_BUILDER_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` and `BILLING_REQUIRED=true`. The SDK uses `2025-02-24.acacia`. Use test keys on loopback only. Public enrollment requires HTTPS and live keys. Keep secrets out of client variables.
3. Configure the real business details and applicable registrations in Stripe Tax. Activate the default customer portal with invoice history, card updates and cancellation at period end. Disable subscription updates in the portal. Verify charges and payouts are enabled.
4. Configure one live destination at `https://fixflags.com/api/webhooks/stripe`. Subscribe to `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded`, `refund.created`, `refund.updated` and `refund.failed`. Include `checkout.session.completed`, `checkout.session.expired` and `invoice.payment_succeeded` for compatibility. Use the signing secret for that destination. A configuration check cannot prove the secret matches. Confirm delivery with a signed event and verify the receipt.
5. Honor launch discounts for eligible waitlist entries. Set `PLAN_RELEASE_DATE`, `STRIPE_TIER1_PRO_PROMOTION_ID` and `STRIPE_TIER2_PRO_PROMOTION_ID`. The first 500 receive 25% off and the next 500 receive 15% off. Apply the Terms deadline of 12 months from release to both redemption and discount duration. A redemption deadline alone does not stop an already applied coupon. Verify late subscriptions against that deadline before opening those cohorts. Missing promotion settings block eligible checkout.
6. For controlled access use `STRIPE_ENROLLMENT=invite`, `STRIPE_PAID_OPEN=true`, `NEXT_PUBLIC_PAID_OPEN=false` and explicit grants or `WAITLIST_OPEN_BATCH=1` or `2`. Live invite checkout also requires `STRIPE_PILOT_OWNER_IDS`, a fixed list of one to ten comma-separated FixFlags account IDs. Empty or oversized lists close live invite checkout. Keep the list fixed while sessions remain open. Existing subscriptions, management, webhook fulfillment and local test keys are independent of this list. For public access set `STRIPE_ENROLLMENT=public` and both switches true, then rebuild. Use `/api/health/ready?profile=monitoring` for the paid website offer. It requires billing and all operating dependencies and excludes automatic account creation only when explicitly disabled. The broader commercial profile still requires that capability. Preserve the paid-opening release evidence requirements.
7. Test a decline and retry, duplicate submission, payment, invoice, activation, monitoring opt-in, missed renewal, recovery, cancellation and refund. Check the customer, subscription, ledger and period dates. Never grant access from a redirect. Test with an isolated database, Redis, local web and worker, the Stripe CLI listener and [Stripe test cards](https://docs.stripe.com/testing). Use [test clocks](https://docs.stripe.com/billing/testing/test-clocks) for renewals. Keep production email credentials out of local runs.

### Launch discount checks

Set one UTC release date. For each eligible tier, configure the Stripe promotion for the number of monthly invoices that start strictly before the first launch anniversary. Use a once-only coupon for one invoice or a repeating coupon for the corresponding duration. The effective redemption deadline must match that anniversary. See [Stripe coupon duration](https://docs.stripe.com/billing/subscriptions/coupons?locale=en-GB).

For example, `STRIPE_TIER1_PRO_PROMOTION_ID_3M` supplies the 25% promotion when exactly three invoices remain. Use suffixes `_1M` through `_12M` for the applicable durations on each tier. A tier's unsuffixed ID can only be used if it matches the required terms. The checkout session must fit in the same discount window with over 31 minutes remaining. When a window is closing, checkout can pause until the next offer is available. Review the new offer before continuing. Test the first invoice and a renewal beyond the anniversary for both tiers using [sandbox clocks](https://docs.stripe.com/billing/testing/test-clocks).

### Local buyer rehearsal

Run `npm run billing:inspect-sandbox` in the test process environment with the intended loopback origin, test credentials and promotion settings. This makes read-only Stripe calls. It reports the Pro price, tax, portal controls, loopback origin, invitation mode, signing secret presence and both discounts for the current invoice window. Exit 0 means these configuration checks passed. Exit 1 lists unmet checks. Exit 2 means Stripe could not be inspected. No customer, checkout or webhook is created.

Hosted sites acknowledge and ignore signed test events. Use a local Stripe listener forwarding to the candidate’s `/api/webhooks/stripe` and its own signing secret. The inspection cannot verify delivery. Confirm a real sandbox invoice and its matching receipt before recording activation.

The isolated customer reliability suite normally uses a local entitlement fixture. To exercise Checkout use `FIXFLAGS_LOCAL_STRIPE_BUYER=1`, Stripe test credentials and the test Pro price, a local signed listener for `/api/webhooks/stripe`, invitation mode and a matching loopback origin for the candidate. Keep public enrollment off. A private disposable buyer must receive a paid invoice through the webhook before activation. The suite removes only a matching test-mode customer after the run. The worker uses a controlled email and storage transport. Record external inbox and production checks separately.

Use the production Watch cost report before making margin commitments. Free-launch health alone cannot prove paid readiness.
