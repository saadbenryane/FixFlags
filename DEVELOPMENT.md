---
status: canonical
authority: operations
reviewed_at: 2026-10-09
supersedes: []
---

# Development

*Verified setup, commands, and operational procedures.*

## Prerequisites

- Node.js 22
- Docker (local Postgres 16 + Redis 7)
- npm

## Existing installation

Keep your existing `.env.local` and database. Start the configured local services,
then the complete application:

```bash
docker compose up -d --wait --wait-timeout 60
npm run dev
```

Wait for `FixFlags web and browser worker ready: http://localhost:3000`, then open
that address. For another port, use `npm run dev -- --port 3102`; both web and
worker receive the same local application URLs.

```bash
npm run dev:status          # Prerequisites, owning session and live worker readiness
npm run doctor -- --live    # Check the managed URL, including a custom port
npm run dev:stop            # Stop this checkout's managed runtime and drain active work
npm run dev                # Start again after the stop completes
```

Ctrl+C also stops the managed runtime. Active work finishes before Chromium
closes; shutdown can take up to the longest configured execution deadline plus
30 seconds. Repeated stop requests do not start another shutdown.

A worker conflict names the owning checkout, host and PID when available. Run
`npm run dev:stop` from that checkout for a managed runtime. Stop a standalone
or older unmanaged worker in its owning terminal with Ctrl+C. A missing control
socket or mismatched ownership never authorizes signalling a recorded PID.
A crashed worker's ownership lease expires within 45 seconds; do not delete
heartbeat keys or disable duplicate-worker protection to start another consumer.

## First-time setup

```bash
npm install
test -f .env.local || cp .env.example .env.local
# Configure database, Redis, auth secret and local application URLs in .env.local.
# Set real provider keys to exercise AI/PageSpeed; missing capabilities remain visible.
npm run setup              # Wait for Docker health, generate, migrate and seed
npm run dev
```

Install a supported Chromium browser if doctor reports it missing. For the
Playwright-managed browser, use `npx playwright install chromium`.

Development uses Turbopack. The first visit to a page may include compilation.
`npm run dev:web -- --turbopack` deliberately starts only the website and requires
a separately managed worker for analysis. It is not the remedy for a worker
ownership conflict.

Environment files follow Next.js precedence: inherited values, mode-specific
local file, `.env.local`, mode-specific file, then `.env`. Test mode excludes
`.env.local`. The standalone worker does not overwrite inherited values.

## Local production preview

`npm start` runs a built production web server. Build both processes first:

```bash
npm run build
npm run worker:build
HOSTNAME=127.0.0.1 npm start
```

In another terminal, start the required compiled worker:

```bash
WORKER_HEALTH_PORT=8081 npm run worker:start
```

Stop the development runtime before sharing its Redis with the preview. Keep
`NEXT_PUBLIC_APP_URL` and `BETTER_AUTH_URL` aligned with the preview origin at
build and runtime. A custom `NEXT_DIST_DIR` must be the same for build and start.
Missing runtime entries or static assets fail before migrations, with the
correct build command. Valid production startup still applies migrations and
refuses to start if migration deployment fails. Web, worker and `db:deploy`
share database-scoped migration admission. A dedicated PostgreSQL session holds
the admission lock while the owned Prisma process runs. Other starters poll a
nonblocking lock outside a transaction, preserving concurrent index creation.
Coordination loss, interruption and deadlines stop startup. Migration connections
check for disconnected clients every second so their SQL does not outlive an
interrupted engine. Other database connections retain their existing settings.
Compiled preview processes are
stopped in their owning terminals, independently of `dev:stop`.

## Environment variables

Required for dev: `DATABASE_URL`, `REDIS_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (`http://localhost:3000`), `NEXT_PUBLIC_APP_URL` (`http://localhost:3000`). AI explanation needs a usable provider key and explicitly configured operational dollar limits; independent deterministic execution does not. Doctor reports missing capabilities as limitations, not a release-ready result. Production readiness and credentialed release proof still require every shipped capability.

See `.env.example` for full list.

## Commands

### Development
| Command | Purpose |
|---------|---------|
| `npm run dev` | Next.js + one supervised dedicated worker process |
| `npm run dev:status` | Prerequisites, runtime ownership and live readiness |
| `npm run dev:stop` | Graceful stop of this checkout's managed runtime |
| `npm run dev:web` | Next.js web process only |
| `npm run dev:all` | Alias for `npm run dev` |
| `npm run worker` | Standalone audit worker without hot reload (dev default) |
| `npm run worker:watch` | Focused worker hot reload; use only with no active scan |
| `npm run stripe:listen` | Stripe webhook forwarding (requires Stripe CLI) |

The default worker is intentionally not hot-reloaded. Editing web or shared
modules must not interrupt an active scan or create overlapping queue
consumers; restart the worker deliberately when worker code changes.

### Database
| Command | Purpose |
|---------|---------|
| `npm run db:migrate` | Apply Prisma migrations (dev) |
| `npm run db:deploy` | Apply Prisma migrations (prod) |
| `npm run db:seed` | Seed local admin user |
| `npm run db:studio` | Open Prisma Studio |
| `npm run db:generate` | Generate Prisma client |
| `npm run db:check` | Check migration status |
| `npm run db:drift` | Check schema drift |
| `npm run db:validate` | Validate Prisma schema |
| `npm run db:push` | Push schema directly (dev only) |

`node scripts/verify-progressive-execution.mjs` checks the full migration history,
schema drift and representative application-to-worker execution using a newly
created disposable local PostgreSQL database and Redis container. It requires a
local `DATABASE_URL` with database-creation permission, Docker with `redis:7-alpine`,
and Chromium. It drops only the database and container it creates. It does not
migrate or reset the configured local database, deploy, or run the app E2E suite.

The `20261028230000_separate_execution_tasks` migration retains task storage
in place as `audit_execution_tasks`, moves receipts into their dedicated table,
binds valid same-Audit task sources and creates the read-only coverage view.
Keeping the task table avoids rewriting large retained payloads during cutover.
Before applying it in a deployed environment, drain and stop older web and worker
processes. Apply the migration, then start both services from the same new
revision. Do not run old writers against the migrated schema. This is a
coordinated runtime cutover, not a rolling mixed-version migration. The isolated
execution verifier exercises fresh migration history, retained-row upgrades,
schema drift, receipt custody and completion projection without changing the
configured database. Native browser and E2E acceptance remain separate.

The November 5 provider admission and exact interpretation changes also require a coordinated cutover. Drain older web/worker processes before applying the additive migrations, configure the same spending-control mode (and caps when application mode is selected), and start both services from the candidate. An older writer does not implement the new spend admission protocol. Evidence-version triggers do protect retained observation writes, but schema compatibility alone does not establish mixed-runtime budget enforcement. Preserve all original receipts and unknown allocations. A rollback must keep paid inference disabled until every running process implements the intended admission protocol.

PageSpeed, connected Google checks, and AI explanations use separate bounded queues.
`AUDIT_PAGESPEED_CONCURRENCY`, `AUDIT_GOOGLE_CONCURRENCY`, and
`AUDIT_PROVIDER_CONCURRENCY` each default to two slots per worker. A slow service
cannot occupy another service's slots. Existing provider deliveries still use
the same task IDs, generations, ownership claims, and recovery deadlines.
Queue health includes prioritized jobs as waiting work.

PageSpeed requests allow 130 seconds, covering the provider's documented
120-second measurement window and transport. Their task budget adds 15 seconds
for normalization and persistence. Earlier cancellation and Audit recovery
deadlines still apply. Existing ownership leases renew during long requests.
Untried PageSpeed work precedes retries, with primary pages first within each
attempt group. Delivery reconciliation restores this ordering for jobs still
waiting in Redis. Requests already running keep their slots.

Progressive cost estimates count PageSpeed requests from saved measurements and
observed provider failures. Replayed receipts count once per task and attempt.
If any claimed attempt lacks transport evidence, the estimate stays unpriced.

### Quality

Continuous monitoring should check both `/api/health/ready` for runtime prerequisites
and `/api/health/operational` for worker execution and saved monitoring obligations.
The operational endpoint returns HTTP 503 for a current gap or unavailable evidence,
with only a coarse status code and no caching. `/api/health/worker` keeps the detailed
compatibility snapshot and HTTP 200, so its consumers must inspect `body.ok`.
Use the same operational assessor for both surfaces. Configure alert ownership,
deduplication and recovery notification in the actual external monitor, then prove
failure and recovery there. An endpoint or deployment healthcheck alone does not
establish continuous observation or delivery of an operator alert.

`node scripts/verify-notifications.mjs` creates two disposable local PostgreSQL
databases, replays migrations, checks schema drift and runs the focused email,
settings, webhook, unsubscribe and delivery-claim tests. It drops only the
databases it created and sends no customer email. It does not migrate the normal
local database, start a browser or establish production delivery.

Outbound delivery evidence uses `/api/webhooks/resend/delivery` with its own
`RESEND_DELIVERY_WEBHOOK_SECRET`. Subscribe to `email.sent`, `email.delivered`,
`email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed`
and `email.suppressed`. Keep the inbound receiving endpoint and secret separate.
The worker reconciles accepted source receipts and early provider events. Email
history retains 90 days of dated delivery facts. Unmatched events expire after
one day; matched events expire after 90 days. The suppression list keeps only
the recipient hash, reason, provider reference and time. Changing the account
email does not transfer an old address's suppression to the new address.

Product tips are off by default. Their signed unsubscribe link accepts an
RFC 8058 POST without a session; a GET displays confirmation without changing
preferences. Summary and website alert controls remain independent.

Follow the [agent validation policy](AGENTS.md#validation): end-to-end tests require an explicit user request, including the browser journeys bundled into `verify:release`. A routine UI edit does not authorize those commands.

Vitest keeps the real Checkout and integrity browser probes in the
`native-browser` project. They run once, with one worker, after the parallel
server, hooks and component phase, including website coverage runs. Their
assertions, isolation and deadlines stay unchanged. This resource ownership
prevents browser shutdown and recording from competing with unit compilation.
Use `npx vitest run --project native-browser` for these two probes; database
worker journeys retain their disposable verifier and serialized file execution.

| Command | Purpose |
|---------|---------|
| `npm run typecheck` | Generate current route types in `.next-typecheck` and check the TypeScript project against them |
| `npm run lint` | ESLint (core-web-vitals + a11y + import) |
| `npm run test:unit` | Vitest (lib/**/*.test.ts, node env) |
| `npm run test:watch` | Vitest watch mode |
| `npm run brand:hex-guard` | Enforce brand hex color compliance |
| `npm run ui:drift-guard` | Detect UI drift from design system |
| `npm run seo:guard` | SEO compliance checks |
| `npm run power-tools:visibility-guard` | Ensure parked power tools stay unavailable and undiscoverable |
| `npm run power-tools:verify` | Non-release-blocking health check for dormant repository, MCP, CLI, API-key, and deployment-hook code |
| `npm run verify` | Full manifest: database checks, typecheck, source lint, guards, audits, tests, packaging, and builds |
| `npm run verify:release` | Clean install, full manifest, browser journeys, Docker build, and deployed readiness probes |

Release verification requires designated non-customer resources: `RELEASE_FRESH_DATABASE_URL`, `RELEASE_ALLOW_DATABASE_RESET=true`, `RELEASE_CONTAINER_ENV_FILE`, and `RELEASE_ENV_URL`. The paid-opening stage additionally requires `RELEASE_WATCH_READ_DATABASE_URL`, an operator-controlled read-only connection to production Watch evidence that must be distinct from the disposable release database.
Credentialed fixtures and their manifest are permitted only in release-environment stages.
The fixture-binding stage first requires `/api/health` to report the exact candidate SHA, then provisions fixtures.
The production stage uses only `PRODUCTION_URL`; it never hydrates the release fixture manifest.
The release and production origins must be distinct.
The database name must include `release` or `test`; the gate refuses to reset the normal `DATABASE_URL`.
The container environment file and fixture manifest must be regular files with mode `0600`.
GitHub Actions **CI is temporarily disabled at the user's request (2026-10-10)**. Keep `.github/workflows/ci.yml` disabled until the user explicitly asks to enable it again. The workflow and tests are retained; do not re-enable them as part of routine fixes or releases. After explicit authorization, restore it with `gh workflow enable ci.yml`.
Keep Railway **Wait for CI disabled** for both production web (`FixFlags`) and worker (`FixFlags Worker`). Pushes to `main` start deployment without waiting for GitHub Actions. Run proportional local checks before pushing and confirm successful deployment plus the exact SHA from `/api/health` afterward. Runtime migrations and readiness checks still gate startup.

Release attestation requires a Railway CLI with the [authenticated API command](https://docs.railway.com/cli/api). It selects the newest deployment created for the exact candidate, reads its actual `statusUpdatedAt` through the provider API, and requires a successful status transition after the local foundation passed. Metadata update times cannot prove deployment success. Both web and worker must supply an immutable `sha256` image digest.
The comprehensive release-proof receipt is a separate verification workflow: it requires every GitHub check to pass, a successful post-CI Railway transition for web and worker on the exact SHA, and `/api/health` to report that same SHA. Do not enable Wait for CI to obtain that receipt or make it a prerequisite for ordinary shipping.

### Demo / testing
| Command | Purpose |
|---------|---------|
| `npm run demo:audit:offline` | Demo fixture audit (CLI, no server) |
| `npm run demo:audit:flow` | Flow audit on demo fixture |
| `npm run demo:audit` | Demo audit against dev server |
| `npm run smoke:triage:prod` | Post-deploy prod smoke (health + triageAt assertion) |
| `npm run audit:capabilities` | Report check module coverage |

### Build
| Command | Purpose |
|---------|---------|
| `npm run build` | Production Next.js build |
| `npm run worker:build` | Worker TypeScript build |
| `npm run worker:start` | Start built worker |

### Backfill / ops
| Command | Purpose |
|---------|---------|
| `npm run backfill:leads` | Backfill lead data |
| `npm run graph:backfill` | Backfill knowledge graph from historical audits |
| `npm run growth:rollup-issues` | Compute issue frequency rollups |
| `npm run growth:pull-gsc` | Pull Google Search Console data, including page×query rows |
| `npm run growth:verify-live` | Check production titles, www→apex, and sitemap variants |
| `npm run growth:self-seed` | Self-seed knowledge graph with known sites |
| `npm run growth:backfill-tech` | Backfill technology detection |

### Auth
| Command | Purpose |
|---------|---------|
| `npm run auth:check` | Verify auth env configuration |
| `npm run signups` | Count signups |

### Concurrent agent work

One foreground writer may use the main checkout. Concurrent writers use separate managed worktrees and coordinate live scope through `npm run agent -- ownership` plus the `npm run agent -- task ...` lease commands. Read-only investigation may share a checkout. Preserve existing changes, stop on overlapping scope, and assign one integration owner before parallel implementation begins. Archived board records are historical evidence, not live ownership.

## Debugging

- Liveness: `curl http://localhost:3000/api/health`
- Launch readiness: `curl http://localhost:3000/api/health/ready` (503 until every launch-required subsystem is ready)
- AI readiness: `GET /api/health/ai`
- AI spending control: `LLM_BUDGET_MODE=provider` is the default and the owner's chosen policy. Configure spending in the provider account; FixFlags does not certify that the provider has an enforced hard limit. Existing attempt, measured usage, unknown-consumption and customer allowance receipts remain active. No second set of app limits is required. Optional `LLM_BUDGET_MODE=application` requires `LLM_BUDGET_DAILY_USD`, `LLM_BUDGET_SITE_DAILY_USD` and `LLM_BUDGET_RUN_USD` identically on web and worker, as positive USD values with up to six decimal places. In that mode, atomic UTC-day, Site-day and run windows freeze their cap on first admission, unsupported prices or missing/conflicting caps refuse dispatch, and unknown usage remains reserved. Responses settle according to their admitted mode even after a configuration change. Native checks and customer entitlements remain independent.
- A custom `CHAT_BASE_URL` requires all four `CHAT_COST_*_PER_MTOK` values from its actual input/output/cache-read/cache-write contract. Its configured rate snapshot stays separate from direct provider prices. Unsupported reported tiers, models or modifiers remain unpriced. Two ordinary `LLM_COST_*` overrides do not establish a new model's cache/context price contract.
- Worker diagnostics: `GET /api/health/worker` (heartbeat age, queue depth)
- Browser diagnostics: `GET /api/health/browser` (worker-confirmed Playwright state + R2)
- Audit pipeline: see `docs/audit-pipeline.md`
- Prisma Studio: `npm run db:studio`
- Worker logs: pino JSON, pipe through `pino-pretty` in dev
- Screenshots: stored in `.data/screenshots/` locally, served at `/api/screenshots/{auditId}/{device}`

## Common failures

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| `Error: NEXT_PUBLIC_APP_URL is required` | Running CLI script without `.env.local` | Use `DOTENV_CONFIG_PATH=.env.local` prefix |
| "FixFlags could not finish this check" | Missing R2 config in production | Set all `R2_*` env vars |
| Scan completes but no AI score/verdict | Missing provider key, unavailable provider, missing price or operational budget | Inspect the authorized provider probe and recorded task failure. Configure the explicit dollar limits on web and worker before dispatch. Key presence alone does not establish availability. |
| PageSpeed partial / 429 | No `PAGESPEED_API_KEY` | Set key in Railway; retries added in pipeline |
| Audits stuck in QUEUED | Redis not running | `docker compose up -d` |
| Audits stuck then fail | Worker down past give-up window | Check `/api/health/worker`; see `recover-audit-job.ts` |
| OAuth buttons hidden | Provider env vars are missing or provider discovery failed | Set both Google and GitHub ID/secret pairs in production, then retry `GET /api/auth/providers` |
| `better-auth.session_token` mismatch | Cookie name difference | Check `proxy.ts` matcher (handles both dev and `__Secure-` prefix) |
| Build fails with TS2589 | Deep type instantiation | Check `zodToJsonSchema` calls; add explicit type annotation |

### Railway AI keys (production)

1. Railway dashboard → FixFlags web service → Variables
2. Set `OPENAI_API_KEY` and/or `ANTHROPIC_API_KEY`, and use the same `LLM_BUDGET_MODE` on web and worker (provider-managed by default).
3. Redeploy (SDK clients init at module load)
4. Verify general readiness separately. `/api/health/ai` reports provider-key and budget configuration without spending. Its `validate=1` probe requires the current administrator session and trusted origin, records its operator receipt and consumes the same dollar budgets.
5. Smoke: `npm run smoke:triage:prod`

## Local admin

Set `SEED_ADMIN_EMAIL` and a unique 12+ character `SEED_ADMIN_PASSWORD` in `.env.local`, then run `npm run db:seed`.
- Unlimited scans
- `/admin` dashboard with run costs
- Created by `npm run db:seed`

## Production deployment (Railway)

Railway builds through the root **Dockerfile**. [.railway/railway.ts](.railway/railway.ts) declares the production web and worker settings; [.railway/README.md](.railway/README.md) describes the local plan and apply workflow. Both services require strict readiness. Existing provider variables are preserved without copying their values into source. Inside the image, `CMD` runs `node scripts/runtime-start.mjs web`. There is no `prestart` script. Shared migration admission coordinates each runtime before invoking the actual Prisma CLI (`node node_modules/prisma/build/index.js migrate deploy`). Prisma's internal lock remains enabled, and a failed migration blocks the server from booting. `npm start`, `npm run worker:start` and `npm run db:deploy` use the same admission path. PostgreSQL documents the transaction waits involved in [concurrent index creation](https://www.postgresql.org/docs/16/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY) and its [client disconnect checks](https://www.postgresql.org/docs/16/runtime-config-connection.html#GUC-CLIENT-CONNECTION-CHECK-INTERVAL).

```bash
# Local parity with Railway image (required when Dockerfile / package*.json change)
docker build -t fixflags:local .

# Web service
npm start
# FIXFLAGS_PROCESS_ROLE=web; scripts/runtime-start.mjs applies Prisma migrations first

# Required worker service declared in .railway/railway.ts
FIXFLAGS_PROCESS_ROLE=worker AUDIT_WORKER_CONCURRENCY=2 npm run worker:start
```

**Docker / Playwright:** image installs apt `chromium`, sets `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`. Auth packages are pinned in `package.json` `overrides` (better-auth 1.7.14 + Zod 4). If you add an `.npmrc`, COPY it **before** `npm ci` in the Dockerfile.

Required production env vars: `DATABASE_URL`, `REDIS_URL`, `OPENAI_API_KEY` (or Anthropic), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL`, R2 vars, Stripe vars, `CRON_SECRET`, `RESEND_API_KEY`.

The free-launch readiness profile requires enabled capabilities. Automatic account checks explicitly disabled with `ACCOUNT_CHECKS_ENABLED=false` remain reported as unavailable and do not block that profile. Commercial readiness still requires them. Enabling account checks requires complete infrastructure and lifecycle proof.

The former customer-triggered Railway deployment review remains parked with the other power tools.
Scheduled Watch is the supported automated review trigger.

CI uses the same `scripts/validate.mjs` full manifest as local verification, then runs browser journeys. `npm run verify:release` adds clean installation, Docker, and deployed readiness probes and requires designated release resources.

## Screenshot regeneration

```bash
# Dev server on :3000 required
SAMPLE_CAPTURE_URL=http://localhost:3000/demo npx tsx scripts/capture-sample-screenshots.ts

# Full marketing sample refresh (requires Postgres + API keys)
DOTENV_CONFIG_PATH=.env.local npx tsx -r dotenv/config scripts/refresh-marketing-sample.ts
```
