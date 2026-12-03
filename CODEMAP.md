---
status: canonical
authority: architecture
reviewed_at: 2026-10-09
supersedes: []
---

# Repository Atlas: FixFlags

## Project Responsibility

FixFlags is the independent monitor for software that acts. The website product carries URL analysis through meaningful Flags, repair handoff, independent verification and continuing monitoring. Message, Experience and Reach remain compatibility identifiers underneath the current eight-area Site experience. Product purpose belongs to [the vision](knowledge/vision.md); this file maps the implementation.

## System Entry Points

| Entry Point        | File                           | Purpose                                                 |
| ------------------ | ------------------------------ | ------------------------------------------------------- |
| Next.js bootstrap  | `app/layout.tsx`               | Root layout, providers, global styles                   |
| Request proxy      | `proxy.ts`                    | CSP, HSTS, auth gating, rate limiting                   |
| Audit pipeline     | `lib/audit/runner.ts`          | Pipeline orchestration and completion behavior          |
| Task contracts     | `lib/audit/task-contracts.ts`  | Check-to-plan and re-check-to-diff application outcomes |
| Queue processor    | `lib/queue/worker.ts`          | BullMQ audit job processor                              |
| Worker runtime     | `worker/index.ts`              | Required dedicated Playwright and recovery process      |
| Marketing copy     | `lib/marketing/copy/`          | Exact rendered customer strings by surface              |
| Design tokens      | `lib/design/tokens.css`        | Canonical design tokens (colors, shadows, radii)        |
| AI prompts         | `lib/prompts/system-prompt.ts` | Triage + prescription prompt builders                   |
| DB schema          | `prisma/schema.prisma`         | Prisma schema and migrations                            |
| Validation planner | `scripts/validate.mjs`         | Changed-file-aware validation (quick/affected/full)     |

## Repository Directory Map

| Directory            | Responsibility                                                                                                                                           | Detailed Map                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `app/`               | Next.js App Router routes (marketing, auth, dashboard, audit, admin, API)                                                                                | [app/codemap.md](app/codemap.md)                 |
| `app/(marketing)/`   | Public pages: homepage, pricing, Help (with the FAQ), tools, changelog                                                                                      | —                                                |
| `app/(docs)/`        | Public product documentation shell and `/docs` routes                                                                                                    | `lib/docs/catalog.ts`                            |
| `app/(auth)/`        | Sign-in, sign-up, forgot/reset password                                                                                                                  | —                                                |
| `app/(app)/`         | Authenticated dashboard, billing, settings                                                                                                               | —                                                |
| `app/sites/`         | Site workspaces and detail pages; shared sign-in continuation delegates to existing Site and owner access decisions                                      | `lib/sites/page-access.ts`                        |
| `app/report/[id]/`   | Canonical complete report and ranked Fix list; `details/` redirects here                                                                                 | `knowledge/report-contract.md`                   |
| `app/share/[token]/` | Scoped canonical share rendering; shared details links redirect after access checks                                                                      | `lib/security/share-grant.ts`                    |
| `app/admin/`         | Admin dashboard                                                                                                                                          | —                                                |
| `app/api/`           | All API routes (audits, auth, MCP, Stripe, cron, health)                                                                                                 | —                                                |
| `components/`        | React components organized by feature area                                                                                                               | [components/codemap.md](components/codemap.md)   |
| `components/ui/`     | 33+ shadcn/ui primitives (shared)                                                                                                                        | —                                                |
| `components/audit/`  | Report page layout (hero, toolbar, rubrics, actions)                                                                                                     | —                                                |
| `components/report/` | Flag interaction (explorer, detail panel, fix loop, scoring)                                                                                             | —                                                |
| `lib/`               | Core business logic                                                                                                                                      | [lib/codemap.md](lib/codemap.md)                 |
| `lib/audit/`         | Audit engine (runner, checks, scoring, flow, judge, persist, capture)                                                                                    | [lib/audit/codemap.md](lib/audit/codemap.md)     |
| `lib/audit/checks/`  | Check modules registered in `checks/index.ts`                                                                                                            | —                                                |
| `lib/queue/`         | BullMQ queue (client, worker, heartbeat, recovery)                                                                                                       | [lib/queue/codemap.md](lib/queue/codemap.md)     |
| `lib/billing/`       | Subscription limits, credits, Stripe integration                                                                                                         | [lib/billing/codemap.md](lib/billing/codemap.md) |
| `lib/graph/`         | Knowledge graph (persist, queries, snapshot) — internal only                                                                                             | —                                                |
| `lib/prompts/`       | AI system prompts (triage + prescription)                                                                                                                | —                                                |
| `lib/marketing/`     | Copy SSoT, metadata, SEO, structured data                                                                                                                | —                                                |
| `lib/help/`          | Help Center catalog, search, contextual hrefs, SLA                                                                                                       | —                                                |
| `lib/docs/`          | Typed docs catalog, Markdown loading, and search index                                                                                                   | —                                                |
| `lib/integrations/`  | Canonical editor catalog and MCP configuration generator                                                                                                 | —                                                |
| `lib/teams/`         | Teams: membership grants, member Site capabilities, invitations and their email                                                                          | `lib/teams/permissions.ts`                       |
| `lib/mcp/`           | Parked Model Context Protocol server. Load only with `npm run agent -- context cli`.                                                                     | —                                                |
| `fixflags-cli/`      | Existing CLI/device-auth/stdio bridge for launch-scope MCP; currently parked from public discovery until the Outcome contract is implemented and proven. | —                                                |
| `lib/design/`        | Design tokens, brand spec                                                                                                                                | —                                                |
| `prisma/`            | Database schema, migrations, seed                                                                                                                        | —                                                |
| `scripts/`           | CLI scripts (demo audits, backfills, guards, validation)                                                                                                 | [scripts/codemap.md](scripts/codemap.md)         |
| `worker/`            | Standalone audit worker (production)                                                                                                                     | —                                                |
| `knowledge/`         | Company knowledge base (foundations, market, product, strategy, execution)                                                                               | —                                                |
| `docs/`              | Strategy, positioning, voice, growth docs                                                                                                                | —                                                |
| `docs/growth/`       | Organic growth workspace (architecture, roadmap, experiments)                                                                                            | —                                                |
| `.agents/`           | Multi-agent coordination (board, learnings, evals, handoffs)                                                                                             | —                                                |
| `ide-integrations/`  | Cursor, Claude Code, Kiro integrations                                                                                                                   | —                                                |

## Where To Change Things

- **Audit pipeline (checks, scoring, flow, judge, persist)** → `lib/audit/` (read `lib/audit/codemap.md` first)
- **New check module** → add to `lib/audit/checks/`, register in `checks/index.ts` barrel, add check IDs to `check-ids.ts`, update capability report
- **Queue/worker behavior** → `lib/queue/` (read `lib/queue/codemap.md`)
- **Billing/subscription logic** → `lib/billing/` (read `lib/billing/codemap.md`)
- **Marketing copy** → the relevant module under `lib/marketing/copy/`; `copy.ts` is the export barrel
- **Design tokens** → `lib/design/tokens.css` (semantic tokens, never raw hex)
- **Canonical results UI** → the Site board: `components/sites/SiteBoard.tsx`, `lib/sites/board-view.ts`, and Flag detail in `app/sites/[siteId]/flags/[flagId]/`.
- **Flag interaction UI** → `components/sites/` (`SiteFlagActions`, `FlagEvidenceDetails`)
- **Shared UI primitives** → `components/ui/` (shadcn-based)
- **API routes** → `app/api/` (Site, checks, reports, auth, MCP, Stripe, cron, health). New run behavior must enter through `lib/sites/application`, not a route-specific engine.
- **Launch MCP / CLI** → `fixflags-cli/`, `lib/mcp/`, `lib/integrations/` (currently parked at the edge; re-scope from reports to Site/Outcome/Run/Flag before unpark). **Parked repo scan** remains `lib/repo-scan/`.
- **Marketing pages** → `app/(marketing)/` (homepage, pricing, FAQ, etc.)
- **Public product documentation** → `app/(docs)/`, `content/docs/`, and `lib/docs/catalog.ts`
- **Editor integration behavior** → `lib/integrations/editor-catalog.ts` and `lib/integrations/editor-config.ts`
- **Auth pages** → `app/(auth)/` (sign-in, sign-up, password reset)
- **Dashboard pages** → `app/(app)/` (authenticated user area)
- **Request proxy** → `proxy.ts` (CSP, HSTS, cookie gating; no Prisma or authentication service imports)
- **AI prompts** → `lib/prompts/system-prompt.ts` (keep system/user split for cache)
- **Validation scripts** → `scripts/` (read `scripts/codemap.md`)
- **Guard scripts** → `scripts/brand-hex-guard.mjs`, `scripts/ui-drift-guard.mjs`, `scripts/seo-guard.mjs`

## Cross-System Flows

### Audit Pipeline Flow

1. User submits URL → `app/api/checks/route.ts` calls the shared check-to-plan task contract
2. Audit enqueued to BullMQ → `lib/queue/client.ts`
3. Dedicated worker picks up job → `worker/index.ts` → `lib/queue/worker.ts`
4. Pipeline stages: QUEUED → CAPTURING → CHECKING → JUDGING → FINALIZING → COMPLETED
5. Capture: Playwright loads page, collects HTML/screenshots/console errors → `lib/audit/browser/page-session.ts`
6. Check: 22 modules run via `lib/audit/checks/index.ts` barrel
7. Judge: AI triage (inline) + prescription (async, post-signup) → `lib/prompts/system-prompt.ts`
8. Persist: flags, scores, metadata saved to DB → `lib/audit/persist.ts`
9. Report UI reads from DB → `app/report/[id]/page.tsx` → `components/audit/` + `components/report/`

### Billing Flow

1. User subscribes → Stripe Checkout → webhook → `app/api/stripe/webhook/route.ts`
2. Subscription state persisted → `lib/billing/`
3. Check creation enforces limits → `lib/audit/check-limit.ts`
4. AI prescription gated by `includeAi` + credits → `lib/billing/credits.ts`

### Anonymous Wedge Flow

1. Unauthenticated user submits URL → `createAndEnqueueAudit` checks `checkAnonymousAuditAllowed`
2. One teaser audit allowed (triage only, fix prompts stripped)
3. Second URL → signup required
4. Auth → `/post-login` peeks at anonymous audits → free slot and explicit Add confirm → claim and prescription unlocked

## Integration Notes

- **Request proxy** (`proxy.ts`) must stay Prisma-free; every protected route validates its session separately.
- **Knowledge graph** (`graph_*` tables) is internal-only; public pages read through `lib/graph/queries.ts`
- **Marketing copy** is centralized under `lib/marketing/copy/`; components import through the barrel or the relevant surface module
- **Design tokens** use semantic names (`bg-card`, `text-brand`); raw hex only in `tokens.css` and `brand-spec.ts`
- **AI prompts** split system (stable, cacheable) from user (per-request) for prompt caching
- **Report UI** hierarchy lives only in `knowledge/report-contract.md`. Default `/report/[id]` is Agent beside Report. Preview, Timeline, and Canvas stay parked there. Legacy `/share/[token]` is compatibility-only.
