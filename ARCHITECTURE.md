---
status: canonical
authority: architecture
reviewed_at: 2026-10-10
supersedes: []
---

# Architecture

**Existing implementation and reusable infrastructure.** The accepted [September 21 vision](knowledge/vision.md) is the target; [docs/site-v2-migration.md](docs/site-v2-migration.md) replaces the old local-runtime/protocol/network roadmap.

New customer Site behavior is governed by [the PRD](docs/product-prd.md). Current Project, Audit, Improvement, report and graph sections below describe compatibility and foundations, not a mandate to retain the old experience. The global graph Site/Page models are distinct from private customer Sites.

## System overview

Next.js 16.4.0 application (App Router) with:
- PostgreSQL 16 database with Prisma 6 ORM
- Redis 7 queue (BullMQ 5) for async audit processing
- Required dedicated worker process for audits, Chromium, recovery, and scheduled work
- Redis worker heartbeats for browser readiness and active-context diagnostics
- Request proxy for security headers and cookie-presence gating
- Docker-based local development

FixFlags is a modular monolith. Customer-loop code is divided into Reviews,
Product Intelligence, Reporting, Accounts and Billing, Support, Growth, and
Admin bounded contexts. HTTP routes validate and serialize; application
commands and queries own use-case orchestration; repositories and domain
services own persistence. `npm run module:boundary-guard` prevents client code
from importing database runtime modules, prevents core customer routes from
bypassing application boundaries, detects runtime dependency cycles, and keeps
parked Canvas APIs absent.

Customer Sites use the validated `SiteHomeView` projection. The overview omits
account-management and GitHub settings reads; Settings requests that evidence
explicitly. Viewer-scoped refreshes keep their own read scope and cancellation.
Saved report links retain a sanitized observations view in
`app/report/[id]/CompletedReportView.tsx`; the retired report, Product and Canvas
workspaces have no runtime entrypoint. Existing report access policy and private
historical data remain enforced.

## Directory structure

```
app/                     # Next.js App Router
  (marketing)/           # Public: homepage, pricing, FAQ, Help Center, tools, docs, changelog
  (auth)/                # Auth pages: sign-in, sign-up, forgot/reset password
  (app)/                 # Authenticated: dashboard, billing, settings
  audit/[id]/            # Live audit report (polling, progressive)
  report/[id]/           # Completed report
  demo/                  # Demo fixtures
  compare/               # Before/after comparison
  share/                 # Shared reports
  admin/                 # Admin dashboard
  api/                   # Public checks/reports plus auth, MCP, Stripe, and health routes

components/              # React components
  ui/                    # shadcn primitives (33 components)
  audit/                 # Report UI (48 components)
  marketing/             # Landing page sections
  layout/                # Layout shells (marketing, site, audit)
  billing/               # Subscription/billing UI
  settings/              # Settings panels
  admin/                 # Admin dashboard components
  dashboard/             # Dashboard components
  pricing/               # Pricing components
  repo-scan/             # Codebase scanning UI
  demo/                  # Demo components
  compare/               # Comparison UI
  auth/                  # Auth forms
  live-support/          # First-party chat widget + polling
  help/                  # Help Center UI (search, categories, articles, MCP guide)
  brand/                 # Brand assets
  analytics/             # Conversion pixels
  system/                # System-level (providers, toasts)

lib/                     # Core logic
  audit/                 # Audit engine
  queue/                 # BullMQ queue
  graph/                 # Knowledge graph (internal)
  billing/               # Subscription limits, Stripe
  marketing/             # Copy, metadata, SEO, structured data
  help/                  # Help Center catalog, search, contextual hrefs, SLA
  prompts/               # AI system prompts
  design/                # Design tokens, brand spec
  mcp/                   # Model Context Protocol
  live-support/          # Chat sessions, messages, visitor tokens
  repo-scan/             # Codebase scanning
  storage/               # Screenshots (local/R2)
  auth/                  # Auth helpers (edge-safe)
  report/                # Report explorer model
  demo/                  # Demo fixtures
  email/                 # Email templates (Resend)

worker/                  # Standalone worker entry point
prisma/                  # Schema + migrations + seed
scripts/                 # CLI scripts (20)
hooks/                   # React hooks (9)
public/                  # Static assets
docs/                    # Documentation
```

## Audit pipeline

### Pipeline stages

```
QUEUED → CAPTURING → CHECKING → JUDGING → FINALIZING → COMPLETED
```

Each page in an audit progresses through these stages independently.

### Key files

| File | Role |
|------|------|
| `lib/audit/runner.ts` | Delivery adapter for the progressive coordinator and interrupted completion projections |
| `lib/audit/progressive/runtime.ts` | Graph admission, resource workers and bounded recovery |
| `lib/audit/progressive/engine.ts` | Fenced task dispatch, claims, execution and settlement |
| `lib/audit/retire-legacy-execution.ts` | Fenced terminal result for unfinished legacy admissions, without replay |
| `lib/audit/pipeline/stages/judge-page.ts` | Typed Judge stage boundary |
| `lib/audit/pipeline/types.ts` | Execution context and typed stage results |
| `lib/audit/pipeline-log.ts` | Append-only execution event sink and reader |
| `lib/audit/pipeline/combine-pages.ts` | Multi-page result merging |
| `lib/audit/pipeline-config.ts` | Version (v2.4.0), deadlines (180s) |
| `lib/audit/deterministic-audit.ts` | 22 check modules via barrel |
| `lib/audit/checks/index.ts` | Check runner (22 modules, `suppressOverlappingFlags()`) |
| `lib/audit/checks/registry.ts` | Check descriptor registry |
| `lib/audit/judge-triage.ts` | Phase 1: AI triage |
| `lib/audit/judge-prescription.ts` | Phase 2: AI prescription |
| `lib/audit/screenshot.ts` | Playwright screenshot capture |
| `lib/audit/flow/` | CTA flow testing |
| `lib/audit/persist.ts` | Results persistence |
| `lib/audit/scoring.ts` | Rubric scoring |
| `lib/audit/tech-detect.ts` | Technology detection engine |
| `lib/prompts/system-prompt.ts` | AI prompts (triage + prescription) |

### Check modules

Metadata, og-image, performance, accessibility, seo, trust, mobile, content, slop, layout, interaction, cta-focus, measurement, auth-checkout, security, visual-polish, security-headers, messaging-clarity, conversion-friction, trust-psychology, visual-hierarchy, mobile-ux-quality

### AI two-phase design

| Phase | pageText source | Max chars | When run |
|-------|----------------|-----------|----------|
| Triage | Freshly parsed HTML (in-memory) | 2500 | Always (deterministic + AI) |
| Prescription | Stored `audit.htmlMetadata` | 5000 | Post-signup only |

Tech stack for prescription: `auditPage.performanceData.detectedTech`, not `htmlMetadata`.

## Queue system

| File | Role |
|------|------|
| `lib/queue/client.ts` | BullMQ queue producer |
| `lib/queue/worker.ts` | BullMQ worker (audit, ai-review, repo-scan, repo-fix-pr jobs) |
| `worker/index.ts` | Dedicated worker runtime and browser lifecycle owner |
| `lib/queue/recovery-scheduler.ts` | Self-hosted scheduler |
| `lib/queue/worker-heartbeat.ts` | Redis heartbeat every 20s, 45s TTL |
| `lib/queue/redis.ts` | Redis connection |
| `lib/queue/lock.ts` | Redis distributed lock |
| `lib/queue/estimate.ts` | Queue wait time estimation |

### Job types
- `audit` — full audit execution
- `ai-review` — phase-2 prescription only (triage runs in `audit` job)
- `repo-scan` — codebase scan (Studio plan)
- `repo-fix-pr` — automated fix PR (Studio plan)

## Knowledge graph

Internal-only system for organic growth. Never queried directly by public pages.

| File | Role |
|------|------|
| `lib/graph/persist.ts` | Write audit data to graph tables |
| `lib/graph/queries.ts` | Public read models (enforces MIN_SAMPLE_SIZE=3, temporary; target remains higher when data volume grows) |
| `lib/graph/snapshot.ts` | Benchmark snapshots |
| `lib/graph/types.ts` | Graph entity types |

### Graph tables (in Prisma)
- Site, Page, Technology, SiteTechnology, Industry
- Issue, IssueOccurrence, FixPrompt
- BenchmarkSnapshot, Experiment, ToolUsage, GrowthArtifact

## Auth and authorization

- **Library:** better-auth 1.6 with Prisma adapter
- **Providers:** Email/password + Google OAuth + GitHub OAuth (runtime-resolved)
- **Session:** Cookie-based, edge-safe presence check in `proxy.ts`
- **Request proxy:** `proxy.ts` sets CSP, HSTS, X-Frame-Options and CORS. It gates `/admin/` and `/settings/`; protected routes validate sessions separately.
- **Roles:** `user` (default), `admin` (via `ADMIN_USER_IDS`)
- **Plans:** FREE, BUILDER (Pro), TEAM (Studio)
- **API keys:** Hashed, prefixed `ff_live_`, for MCP access

## Billing

The website beta admits one website. Monitoring is enabled automatically when the Site is saved, while an explicit customer pause stays paused. Public paid enrollment is waitlisted. Existing subscriptions and purchased entitlements retain their runtime access.

`SITE_LIMIT_OVERRIDE_USER_IDS` allows up to three exact user IDs to receive a fixed Site cap of 11 when their existing cap is lower.

`lib/billing/plans.ts`, `lib/auth/entitlements.ts`, and the runtime beta policy own actual limits and cadence. Rendered pricing lives in `lib/marketing/copy/`; this document does not duplicate mutable prices or infer a live Stripe price from an environment-variable name. Paid checkout remains closed through the runtime release policy.

- Stripe: hosted Checkout + Customer Portal + webhooks (`docs/stripe-setup.md`)
- Cost tracking: `AuditRunCost` per audit phase (LLM tokens + estimated USD)
- Billing enforcement: `lib/audit/check-limit.ts`, `lib/billing/usage-period.ts`, `lib/billing/credits.ts`, `lib/billing/config.ts`
- Liveness: `/api/health` remains a low-cost diagnostic snapshot; launch readiness is `/api/health/ready`.

## Deployment

- **Web service:** `FIXFLAGS_PROCESS_ROLE=web`; enqueues jobs and serves report reads without importing the worker
- **Worker service:** `FIXFLAGS_PROCESS_ROLE=worker`; required dedicated process that owns Playwright, recovery, and browser shutdown
- **Local development:** `npm run dev` starts exactly one web process and one worker with concurrency one
- **Container:** Multi-stage Docker (Debian bookworm-slim + apt Chromium), with separate web and worker commands. Both use one pruned production dependency tree. Standalone tracing supplies application files without overlaying another dependency tree. `.railway/railway.ts` preserves production Dockerfile selection and strict readiness. Playwright launches system Chromium (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`).
- **Platform:** Railway (fly.io-compatible)
- **Health:** `/api/health` (liveness), `/api/health/ready` (strict launch contract), `/api/health/worker` (heartbeat), `/api/health/browser` (Playwright+R2), `/api/health/ai?validate=1` (live provider credentials)

## Key Data Flows

### Audit flow
1. User submits URL → API route creates Audit record (QUEUED)
2. Queue picks up job → runs capture (Playwright screenshot + HTML)
3. Runs deterministic checks (22 modules)
4. Runs AI triage (cheap model, 2500 chars page text)
5. Persists flags + scores + screenshots; resolves evidence anchors; optionally captures visual evidence (GIF/overlay) into `performanceData.flagVisualEvidence`
6. If user is signed up and `includeAi` → enqueues `ai-review` job for prescription (5000 chars page text)
7. Audit marked COMPLETED → user sees report (fix prompts when `aiReviewAt` set)
8. Update review (customer term): same URL → new capture → diff against previous flags. Internal route: `/api/reports/[id]/re-check`.

### Report UI ownership

Canonical hierarchy: [`knowledge/report-contract.md`](./knowledge/report-contract.md).

| Layer | Components |
|-------|------------|
| Current customer workspace | `components/sites/SiteBoard.tsx`, `lib/sites/application/queries.ts` |
| Saved report compatibility | `app/report/[id]/CompletedReportView.tsx`, existing report access policy |
| Improvement artifacts | `buildUnifiedPlanBundle()` aggregates live and repository Flags once; `buildFixArtifacts()` returns the complete ranked Fix List plus its bounded one-to-three item Finish Plan for report, API, export, task outcomes, MCP, and CLI |
| Preview scan access | `lib/audit/scan-access.ts`, encrypted on `Project`/`Audit`; Studio API + MCP `scanAccess` on check |
| Deploy CI gate | `app/api/webhooks/railway/route.ts` (Authorization header, owned Site, shared RunRequest); see `docs/railway-deploy-check.md` |
| Token share boundary | `lib/security/share-grant.ts`, `/api/share/[token]`, `/share/[token]` direct rendering; independent of `Audit.isPublic` |
| Live results | `/sites/[siteId]`: `SiteBoard` fed by `lib/sites/board-view.ts`; `/report/[id]` is a read-only view for earlier links and shares |
| Sample | `/how-it-works#sample` renders the interactive sample Site; `/samples` redirects there |
| Flag detail | `/sites/[siteId]/flags/[flagId]`: `FlagEvidenceDetails` and `SiteFlagActions` (fix instructions, Recheck) |

### Capture stack

Playwright Chromium via `lib/audit/screenshot.ts` + `lib/audit/browser/page-session.ts`. Visual evidence: `lib/audit/capture/*` (GIF/overlay/side-by-side), persisted by `persist-visual-evidence.ts`. Funnel analytics: `lib/analytics/events.ts`.

### Support and Help Center

- **Documentation and Help:** public product documentation lives under `/docs` (getting started, reports, troubleshooting). `/help` is the support surface for billing, account, failed checks, privacy, and human support. The FAQ is a section of `/help` (`/help#faq`, where `/faq` redirects) with `learnMore` links into Help. Content ownership and cross-link rules live in `docs/knowledge-base-ia.md`.
- **Unified search:** `KnowledgeSearch` indexes help articles and docs pages via `lib/knowledge/index.ts` (`buildKnowledgeIndex()`). Search appears on `/help`, help category/article pages, and the docs sidebar.
- **Live chat:** `SupportProvider` wraps knowledge routes (`/help`, `/docs`) and the authenticated app shell. APIs under `/api/support/*`. Opening the widget is UI-only; `POST /api/support/sessions` with `firstMessage` creates the conversation (SYSTEM welcome + visitor message). Admin inbox: `/admin/feedback` lists sessions with `lastMessageAt` set. Welcome SYSTEM message from `lib/help/sla.ts` / `SUPPORT_CHAT`.
- **Escalation:** Help articles and stuck surfaces (`AuditFailurePanel`, limit gate, billing, usage meter, report errors) call `openSupportChat` or deep-link to articles via `lib/help/contextual.ts`. `HelpChatEscalate` hides the chat button when no provider is mounted and links to the Contact support article instead.
- **Email:** `hello@fixflags.com` for legal/high-volume. Payment failure notifies admin + user (`lib/billing/notify.ts`).

### SaaS flow
1. Anonymous user: triage + deterministic flags → upsell at sign up for fix prompts
2. Authenticated user with credits: triage → prescription job → full report with fix prompts
3. Triage degraded: COMPLETED with flags/screenshots and honest partial-AI message (see `docs/audit-pipeline.md`)
4. Existing update-review requests must follow the current server-side ownership and entitlement policy; inspect shared application/task services for enforcement. The new Site verification and monitoring model is an explicit migration.

## Next-version architecture

The old Improvement-cycle-first architecture proposal is superseded. [docs/site-v2-migration.md](docs/site-v2-migration.md) owns the current reuse and migration design; [docs/product-prd.md](docs/product-prd.md) owns Site/Outcome/Flag/coverage requirements. Keep the modular application and independent evidence foundations while replacing the report experience.

## Technical invariants

- Public Review boundaries are `/api/checks` and `/api/reports/[id]/*`; native browser context enters only through the origin-bound `/api/products/[id]/signals` contract.
- Product Signals accept a fixed privacy-bounded schema and remain observations until Product judgment uses them.

- Keep `proxy.ts` independent of Prisma, authentication services and provider clients.
- `serverExternalPackages`: playwright, @prisma/client, prisma, better-auth, bullmq, ioredis, @anthropic-ai/sdk, etc.
- R2 is required for production screenshots. Missing R2 → service boots, scans fail with clear message.
- Missing AI keys may be an explicit local degraded mode. Production startup and `/api/health/ready` reject the incomplete launch capability.
- No `next build`-time OAuth gating (resolved at runtime via `/api/auth/providers`)
- OAuth callback URL: `https://fixflags.com/api/auth/callback/google`
- Every trigger (UI, Watch, MCP, deployment, API, integration, internal) enters one tenant-scoped run command, `requestSiteRun`. A second run path is a defect, not an adapter.
- `OutcomeBindingExecution` is the latest *conclusive* binding result, not a history. Every walk that ran is an append-only `OutcomeBindingAttempt` row, so a retry that changes the verdict leaves the earlier RED walk visible instead of overwriting it.
- An Outcome is Flagged only on a confirmed failure. Availability (an idempotent GET) retries once to confirm RED; a safe form does not blind-retry, because a submission whose reset is unproven is Couldn't verify, not confirmed.

## Database snapshot

Generate the current model count from `prisma/schema.prisma` with `grep -c '^model ' prisma/schema.prisma`; do not store it in documentation.

Models span:
- **Auth:** User, Session, Account, Verification
- **Audit:** Audit, AuditPage, Screenshot, Flag, FlagFeedback, ReportRubric, AuditRunCost, AuditExecutionTask, AuditVerificationReceipt
- **Billing:** CreditPurchase, ProcessedStripeEvent
- **Communications:** EmailLog, NewsletterSubscriber, Lead
- **Support:** SupportTenant, SupportSession, SupportMessage
- **Codebase:** GithubConnection, RepoScan, RepoScanFinding, RepoFixPr
- **Graph:** Site, Page, Technology, SiteTechnology, Industry, Issue, IssueOccurrence, FixPrompt, BenchmarkSnapshot, Experiment, ToolUsage, GrowthArtifact
- **MCP:** McpInteraction
- **General:** ApiKey, Project, ShareLink

## Execution persistence

`AuditExecutionTask` owns queue delivery, claims, generations, deadlines,
dependencies and artifacts. `AuditVerificationReceipt` owns verification facts.
Its optional task relation requires the same Audit through a composite foreign
key. Historical unbound receipts retain their original provenance.

`AuditVerifierExecution` is a read-only PostgreSQL union view, enabled through
Prisma's views feature, for existing coverage and historical projections. It
records an explicit task/receipt discriminator. Scheduling and writes use the
physical models; they never mutate this projection or classify rows by prefixes.

The task-splitting migration preserves original task IDs and all recorded work.
The sequential engine is no longer dispatched. Its concurrently edited source
and focused regression fixture remain isolated by the module boundary guard.
Unfinished old admissions retire with `LEGACY_EXECUTION_RETIRED` and retain their
observations. Retrying admits new work through the current engine.

`CreateAuditOptions` requires explicit admission intent. New checks, updates,
retries and Site runs resolve into one transactional creation core. Site-run
charging and reuse follow its admitted source and scope; owner, credential,
fixture and schedule comparisons still occur at the commit boundary.
