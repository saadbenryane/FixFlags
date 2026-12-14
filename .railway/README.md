# Production runtime configuration

`railway.ts` manages the production web, audit worker and recovery job through the named
`fixflags-runtime` partial. Databases, Redis, volumes and buckets retain their
existing ownership. The isolated validation services already use explicit
platform settings and bounded manual deployment controls.

Install the pinned development SDK with `npm ci`. Run the Railway CLI directly
from the repository root and link the intended project and environment:

```sh
railway link --project c7d6f183-1385-4803-b2db-94eb663eb147 --environment production
railway config plan
```

Existing provider-managed variables use `preserve()`. Values remain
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
reviewed settings before deploying code that relies on them. Web and worker use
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
3. Let the worker sleep after its final drain. The supervisor starts a fresh
   child for each deployment. Only a signed POST can request intake from
   standby. A web visit or health probe never submits a wake. Before parking,
   verify the independent recovery schedule, browser and uptime health, paid
   schedules, live BullMQ jobs and outstanding database work. Recheck work
   after draining the consumers and scheduler. Keep continuous intake if
   automatic account checks are enabled or demand cannot be determined.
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


## Worker standby operations

The worker owns a dedicated random 32-byte or longer WORKER_WAKE_SECRET.
Provision it through Railway stdin. Both producers reference
`${{FixFlags Worker.WORKER_WAKE_SECRET}}`. The recovery job also references
`${{FixFlags Worker.DATABASE_URL}}` and `${{FixFlags Worker.REDIS_URL}}`.
Railway masks those four references when planning. Preserve their live
values and verify equality without printing credentials.
The web and recovery job use that key only for short-lived signed requests
to WORKER_WAKE_ORIGIN. The worker never receives a target URL or job payload
from this endpoint. Admission and paid access remain in the application.
Deploy the supervisor before activating producers. Verify that an unsigned
POST to /internal/wake returns 403.

FixFlags Recovery runs node dist/worker/recovery.js every five minutes, then
disconnects and exits. It has only the database, Redis, worker origin, wake
key and process settings. It wakes the worker for outstanding demand or when
its six-hour standby receipt expires for maintenance. If recovery misses
three sweeps, standby is no longer accepted. The free readiness response
reports standby explicitly. Monitoring and commercial checks require a live
worker. A successful wake requires HTTP 204 and check admission still reads
the worker heartbeat. A 202 response means startup or draining is in progress.

For a continuous-worker rollback, first remove the web wake settings and
disable the recovery schedule, then remove the worker key and turn off
worker sleep in the reviewed configuration. Redeploy and verify live
readiness. Preserve Redis, all database records and deployment ownership.
