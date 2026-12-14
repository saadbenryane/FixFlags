# Production runtime configuration

`railway.ts` manages the production web and audit worker through the named
`fixflags-runtime` partial. Databases, Redis, volumes and buckets retain their
existing ownership. The isolated validation services already use explicit
platform settings and bounded manual deployment controls.

Install the pinned development SDK with `npm ci`. Run the Railway CLI directly
from the repository root and link the intended project and environment:

```sh
railway link --project c7d6f183-1385-4803-b2db-94eb663eb147 --environment production
railway config plan
```

Every existing service variable is represented by `preserve()`. Values remain
in Railway. Add an existing variable to this inventory before applying a future
configuration change. Omitting a variable schedules its deletion. Routine runtime
changes must preserve variables, source connections, domains and data resources.
Do not use decrypted imports or print variable values to review a plan.

Commit the reviewed configuration before creating a pinned plan:

```sh
railway config plan --out /private/tmp/fixflags-runtime-plan.json
railway config apply --plan /private/tmp/fixflags-runtime-plan.json --yes
```

Review the plan before applying it. A runtime migration should contain only the
intended application settings, with no additions or destructive changes. The
pinned plan rejects configuration drift and a changed authoring tree. GitHub CI
and Railway Wait for CI remain disabled; infrastructure changes are applied
through this local workflow.

Railway does not read this authoring file during a Git deployment. Apply the
reviewed settings before deploying code that relies on them. Both services use
the root Dockerfile, `/api/health/ready`, a 300-second readiness window and three
failure restarts. The worker explicitly starts `node scripts/runtime-start.mjs
worker`; the Docker image starts the web runtime. The shared launcher owns process
roles, default worker concurrency, migration admission and graceful shutdown.
The Linux worker runs under Tini, which reaps exited Chromium descendants
across repeated idle shutdowns.

Railway normalizes its default `ON_FAILURE` policy to an omitted field. Keep
`restartPolicyType` omitted in the authoring form and verify the effective live
policy is `ON_FAILURE` with three retries after applying. Declaring the default
explicitly produces a repeated default-only plan difference.

The superseded `railway.toml` and unused `railway.worker.toml` are removed. After a
migration, verify both deployed revisions, strict readiness, fresh worker health,
and a zero-change `railway config plan`.

## Production cost plan

1. Use Railway project usage by billing period as the dollar baseline. The
   cycle ending December 2, 2026 recorded $50.88 for FixFlags. Worker usage was
   $27.21, including $21.56 in memory. PostgreSQL was $16.08 and web was $6.57.
2. Admit recurring Website checks and uptime only after activation. Pause
   inherited daily and weekly schedules without activation evidence or a paid
   commitment. Keep prior observations available. The pre-change snapshot had
   six active schedules, 864 uptime observations and five Watch requests over
   24 hours.
3. Release Chromium when the worker goes idle. Keep one worker replica for
   on-demand audits and durable queue recovery. Railway Serverless relies on
   network inactivity, while this worker maintains Redis connections and
   publishes heartbeats.
4. Let the web service sleep between visits. Railway applies this setting on
   the next deployment. Incoming requests wake the service, so a first visit
   may take longer. Background traffic can prevent sleep. Avoid a keepalive
   monitor for the web service. The web and worker connection pools release
   spare PostgreSQL connections after 60 seconds unless explicitly configured.
5. Keep the ten-second recovery deadline. On December 14, 2026 the idle
   recovery query read the historical task table twice per run. The partial
   index `audit_pending_graph_recovery_idx` covers unfinished finalizers and
   prescriptions. Validate execution with the PostgreSQL admission suite when
   changing either predicate. On a quiet deployment compare successive
   `pg_stat_user_tables.seq_scan` readings for `audit_execution_tasks` and
   confirm actual index usage in `pg_stat_user_indexes`. Preserve terminal
   results and verification receipts. Concurrent index maintenance reduced
   the database from 3,196 to 2,994 MiB without removing records. This is
   distinct from volume capacity and billable memory.
6. After rollout, verify readiness, active monitoring counts, and idle worker
   memory. Compare seven days of per-service CPU, memory and egress with the
   preceding seven days at comparable audit volume. Track Watch requests and
   uptime probes alongside spend. Investigate PostgreSQL memory and retained
   data next if it remains the largest share of cost. Establish an alert
   threshold from the resulting baseline before changing workspace-wide limits.
