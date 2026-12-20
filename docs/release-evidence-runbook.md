# Release evidence runbook

The current release profile is website-only public validation with one-website open-beta access. The [completion ledger](product-masterplan.md#public-website-validation-completion-ledger) supersedes broader machine-client launch obligations for this release. Parked MCP/CLI journeys cannot satisfy or block website acceptance. Account lifecycle, uptime, category rechecks, notification recovery, and acknowledged Site removal require actual execution evidence. GitHub Actions CI and Railway Wait for CI remain disabled by explicit release direction. Local verification and exact-revision deployment attestation must identify their actual proof source without manufacturing successful CI checks.

Record current domain, MX, receiving webhook, provider quota and runtime gate configuration in the candidate receipts. Credentials and enabled infrastructure do not establish lifecycle proof. Enable production automatic-account execution only after actual receiving-event processing and a controlled normal-engine lifecycle are verified. A natural scheduled production full-check cycle remains required. The owner subsequently directed this task to conduct usability review independently. Record agent task observations accurately, with no invented human participants or five-person study. Accelerated fixtures and automated interaction checks retain their separate evidence scope.

The isolated `public-validation` environment permits normal account execution only on its explicit controlled HTTPS origin while the production lifecycle gate remains false. The controlled target has its own database and external email/password signup, verification, session and deletion flows. Its protected controls induce real failures without adding test controls to customer routes. The required website capability journeys use a separate free-beta owner, including explicit acknowledgement when external account deletion remains unavailable.

Use the [validation session command](cost-optimization.md#operator-commands) to bring up the parked services for the scope being checked. Selecting `Validation-Web` also starts its isolated worker before the web readiness check waits for an accepting worker and browser probe. Include `Validation-Target` for a controlled website. Confirm target health at `/health` and match the application commit at `/api/health` before binding fixtures. Railway can retain a successful deployment record for a stopped service. Check the running deployment before treating an HTTPS timeout as an application failure.

Fixture binding requires `RELEASE_WATCH_MAILBOX`, a unique `validationalerts+<run>@fixflags.com` receiving alias. External notification proof uses `E2E_RESEND_API_KEY` only in the Node test process to inspect the stored provider message ID, Audit tag, delivery status and message count. No mailbox assertion endpoint substitutes for the actual provider. The fixture accelerates scheduling and remains separate from a natural production cycle. Historical Watch receipts retain null provider IDs when the reference was never recorded.

Operational companion to [the website completion ledger in the product
masterplan](product-masterplan.md#public-website-validation-completion-ledger). That ledger
is the contract. This file says how each item is actually proven, and which
items are still waiting on something outside this repository.

It does not check any box. A checkbox moves only when a receipt exists for the
exact candidate revision.

## The one rule

Local implementation is not proof.

`npm run verify:website` checks the website foundation. It does not prove a customer's Checkout
worked, that a Flag opened on a real site, or that Codex can drive the loop. A
route existing, a unit test passing, or "implemented locally" never satisfies a
launch criterion. The criteria are proven in a release environment and in
production, on a frozen SHA, and recorded as receipts.

## Rollback readiness

Before promotion, retain a private snapshot of the previous production web and worker deployment IDs, immutable image digests, custom variables and migration ledger. Recheck that the images remain restorable. Railway rollback restores the selected deployment's image and custom variables, so explicitly verify current authorization and automatic-account gates after restoration. A restart and a source rebuild establish different evidence. See [Railway rollback behavior](https://docs.railway.com/guides/roll-back-bad-deploy) and the [deployment API](https://docs.railway.com/integrations/api/manage-deployments).

With private release receipts for the previous and current web and worker pairs, run the read-only provider check. Use a fresh output file for each recheck.

```sh
node scripts/release-deployment-attestation.mjs rollback-availability \
  "$previous_live_receipt" "$current_live_receipt" "$rollback_availability_receipt"
```

The receipt records when Railway confirmed both exact previous images were available for rollback. If either image is unavailable, the command writes that result and exits unsuccessfully. Repeat the check before restoration because Railway's retention window can expire.

The schema rehearsal generates the previous production client and exercises its actual reads and writes against the migrated candidate schema. Synthetic writes remain inside an intentionally rolled-back transaction, with absence verified afterward. Retain failed rehearsals and their corrected source separately. This proves schema compatibility, not an image restoration or a customer journey.

If rollback is required, retain the failed deployment and logs, stop admitting privileged work and let its current ownership settle before changing worker versions. Check that the previous app can read the stored execution inputs it will inherit, including format changes admitted after promotion. Restore both recorded service deployments, preserve additive database changes and customer history, verify the exact prior SHA and image on each service, and inspect readiness and pending work before resuming execution. Keep automatic-account execution disabled until the restored implementation and retained lifecycle evidence justify it. Do not force-push, reverse additive migrations, delete queued history or label a rebuilt image as the previous immutable image.

The final production receipt must link the actual retained-image observation and schema rehearsal. A prepared command or a healthy endpoint alone cannot close rollback readiness.

## Scheduled checks that run out of time

Queue reservations and workers enforce the same stored deadline. Expired work releases delivery capacity immediately. The worker sends already queued expired work to reconciliation before starting collection. Finalization can still publish useful observations, and repair guidance keeps its own admission window.

The read-only [Watch operations query](../ops/watch-observation-audit.sql) reports the task and delivery states at expiry, the previous machine error when available, and the number of tasks with no worker claim. Use these fields to distinguish work pending in PostgreSQL, work sent to the queue, and work that started. Older records may have fewer facts. Keep those unknowns in the incident record.

The coverage reason counts describe recorded gaps in completed website-wide Watch checks. Each execution counts once per reason and can have several reasons. Use task and verifier receipts to distinguish a failed collection from an observed limit on coverage.

The query also groups admitted AI requests by phase, model and observed outcome. A failed SDK request, a reply without usable token counts, and an attempt without a settlement all leave spend unknown. Old settlements without usage retain their unknown cause. Provider latency is measured around the SDK request and excludes admission, response interpretation and database settlement. Request bytes and configured estimates describe recorded attempts. Reconcile provider invoices separately before pricing the service.

On December 2, the compiled worker resumed the same browser task after its original lease expired. Another Site finished while that lease was still active. The compiled uptime runtime confirmed an outage with two HTTP 503 observations in the same slot and independently recorded an HTTP 200 recovery in the next ten-minute slot. Both rehearsals used disposable services and the real schedule. [Browser interruption receipt](../test-results/runtime/production-744336a3/native-interruption-observations.json) · [Uptime receipt](../test-results/runtime/production-744336a3/natural-uptime-observations.json)

## Direct visitor responsiveness

The visitor source uses a separate queue with one task start per second across workers sharing Redis. A task requests mobile INP for an admitted public page and can request its origin once when Google confirms there is no page measurement. The result retains the data scope, collection dates and settled request count. The worker skips protected scans, strips query strings and fragments, and sends the Google API key only in the request header. [Chrome UX Report API](https://developer.chrome.com/docs/crux/api) · [Google API key guidance](https://docs.cloud.google.com/docs/authentication/api-keys-best-practices)

Deploy both services before setting `CRUX_FIELD_ENABLED=true`. Give the worker a restricted `CRUX_API_KEY` through the existing secret store. First verify an authorized measurement on a public URL with CrUX data and a public URL where data is absent. Check the saved mobile observation and provider usage through a normal analysis. Newly admitted checks with the direct source use its result even when the provider cannot complete the request. Previously admitted checks keep their recorded source.

## PostgreSQL storage pressure

Compare Railway volume usage and its growth trend with the database's relation sizes before choosing a cleanup. When PostgreSQL accepts connections, run `psql -X -f ops/postgres-storage-audit.sql` inside an approved environment using its existing connection configuration. The read-only report shows table, index and TOAST bytes, estimated live and dead rows, vacuum timestamps, and retained WAL due to replication slots. Run again with `-v deep=true` on a restored copy to count event and task payloads, including exact same-generation duplicates. It emits no evidence payloads or customer records.

Use `-v sample=true` to inspect storage composition on the live database. The report selects up to five recent terminal runs and five runs settled more than seven days ago. Pass the last sweep's start time as `-v retention_sweep_at=2026-12-02T01:17:09Z` to distinguish the runs eligible at that sweep from up to five that became eligible afterward. Within each run it bounds task and receipt reads to 2,500 rows each and markup reads to 80 rows. It reports counts, stored payload bytes and the pre-compression size of rendered markup. Treat those as observations of the selected runs. Use the volume measurement for filesystem headroom and the deep report on a restored copy for database-wide totals.

Run the read-only check from an authenticated Railway CLI session with access to the production project. Use the project's UUID for `FIXFLAGS_RAILWAY_PROJECT_ID`.

```sh
npm --silent run ops:postgres-volume -- "$FIXFLAGS_RAILWAY_PROJECT_ID"
```

The check reads the attached volume's capacity and recent disk usage from Railway. It accepts measurements only when both the volume and its current mount match the production Postgres inventory. It runs without FixFlags, PostgreSQL or Redis access. Its JSON status and exit code are `ok` (0), `warning` (1), `urgent` (2) or `unknown` (3). Investigate at 70% and treat 85% as urgent. A current growth estimate also makes the check urgent if it projects a full disk within 72 hours. This estimate requires at least 12 hours of uninterrupted positive disk readings within the last 24 hours. A missing, stale or unconfirmed reading reports `unknown`. Investigate persistent telemetry loss. Review the seven-day Railway disk history before deciding how to recover space. [Railway volume metrics](https://docs.railway.com/observability/metrics)

On December 2 at 13:02 UTC, the matched production mount measured 3,649.2 MB used of 5,000 MB (73.0%, `warning`). A provider query for this mount returned both tagged observations and untagged observations. The check uses only the tagged series for the current mount. The workspace was on Hobby, and the production project had no observability dashboards or project notification rules. Railway's configurable monitors require Pro. Automatic delivery to an operator is still open. Route alerts outside FixFlags and verify delivery before relying on them. [Railway observability monitors](https://docs.railway.com/observability#monitors)

If Postgres cannot start because the volume is full, SQL deletes and vacuum are unavailable. Preserve the database-managed files and WAL. Check for an approved recovery point and provider-supported capacity recovery. Ordinary vacuum makes space reusable inside the database. Scheduled run-data retention uses ordinary vacuum and reports database bytes as a share of the configured cap. This metric excludes other filesystem usage, including separately retained archives and WAL. Use the provider volume metric and filesystem reading for headroom. A table rewrite needs working space, a tested recovery point, and a maintenance window.

If a prior cutover left standalone backup archives on the database volume, confirm their paths, sizes, and checksums through the approved maintenance environment. Copy the archives to independent encrypted storage, verify the copies and restore the selected recovery point in isolation before removing the source archives. Keep cutover dumps off the database volume for future migrations.

Start with data that has explicit retention, including expired uptime probes, Product Signals, provider budget windows and verification messages. Confirm their normal sweeps are healthy. Keep Flag, comparison, occurrence, and delivery evidence. Review exact duplicate terminal observation payloads as a separate compaction candidate and preserve earlier or partial generations.

### Private preview storage

Apply the expiry and archive migrations before starting the updated web and worker processes. Keep older rows unmarked. Both processes need the same private bucket. Verify private PUT, read, access denial and DELETE on a disposable prefix. Deploy the archive reader before starting the archiving worker. Keep a compatible reader for every retained archive version during deployments and rollbacks. A rollback to a build without the reader would hide archived evidence.

After a minute of inactivity, the worker can compact six finished previews per batch. Once a minute it can process up to three full batches under the same renewable lease. Stop on a provider failure, an incomplete batch or cancellation. It uploads one versioned Brotli object, verifies a full read against the length and digest, then locks and rechecks the source before committing. Upload failures leave the original rows available. A signed claim downloads outside the database transaction, then rechecks eligibility and restores the original evidence inside the ownership transaction. A failed read leaves both the claim and preview available for a retry. Detached objects retry deletion independently. Allow an hour for cleanup of interrupted uploads.

Use these aggregate checks on the approved read connection to identify delayed compaction and cleanup. Compare overdue work across successive active passes. Check storage credentials, availability and logs before taking action on a growing backlog. Never remove an attached object manually.

```sql
SELECT count(*) AS due_previews, min("previewArchiveAfter") AS oldest_due
FROM audits WHERE "previewArchiveAfter" <= now() AND "anonymousClaimExpiresAt" > now()
  AND status IN ('COMPLETED','FAILED') AND "updatedAt" < now() - interval '1 minute';
SELECT count("auditId") AS attached, sum("byteLength") AS object_bytes,
  count(*) FILTER (WHERE "auditId" IS NULL AND "cleanupAt" <= now()) AS due_deletions
FROM preview_archives;
```

The default volume budget is 5,000,000,000 bytes. Set `DATABASE_STORAGE_CAP_BYTES` only when the actual limit differs. Admission checks the current database size plus 2 MiB per unfinished check and the proposed new preview. At 80% it pauses new anonymous runs and retries with a retryable HTTP 503. Opening a retained result and claiming a report remain available. The allowance estimates in-flight growth. It does not measure other databases, WAL or filesystem overhead. Continue measuring the provider volume, including when the worker sleeps. Budget for at least 30 days of compact previews plus uploads in progress, renewals, claimed reports, independent analytics, indexes, WAL and vacuum headroom. Measure peak volume use as well as the size of retained rows. During an object storage outage, include the full cost of unarchived checks until compaction catches up.

The active worker checks for expired previews at startup and every five minutes. Each transaction can retire 12 private unclaimed originals and their retries. A full batch of expired reports or pending assets permits another transaction, up to three batches under the same lease. The claim cookie renews every report it contains. Allow one hour after the latest expiry for claims in flight. Claimed, public, shared, active and protected reports stay outside this sweep. Database deletion includes the expired preview's cost receipt. Screenshot deletion retries independently from `expired_preview_assets` after a storage failure. Check the age of overdue records if the backlog grows while the worker is running. The recovery schedule checks this backlog even while the worker sleeps. [Expiry tests](../lib/audit/__tests__/preview-retention.integration.test.ts)

Rehearse [concurrent visitors](../e2e/anonymous-capacity.spec.ts) only in the disposable customer reliability runtime. Compare time to first evidence and completed reports with unchanged browser concurrency. Verify that new free check receipts have zero model tokens and still count PageSpeed attempts. Leave `COST_PAGESPEED_PER_CALL` unset for quota-only access. Browser capacity multiplied by `COST_BROWSER_PER_SECOND` is an estimate. Reconcile measured compute, network and storage separately against provider usage.

With an authorized local browser test and a prepared verification candidate, use separate disposable databases for ordinary signup, unavailable storage, mobile recheck and concurrent visitors.

```sh
node scripts/verify-category-journey.mjs e2e/anonymous-claim.spec.ts
FIXFLAGS_LOCAL_ARCHIVE_OUTAGE=1 node scripts/verify-category-journey.mjs e2e/anonymous-claim.spec.ts
node scripts/verify-category-journey.mjs e2e/anonymous-preview.spec.ts
node scripts/verify-category-journey.mjs e2e/anonymous-capacity.spec.ts
```

For a storage rehearsal, measure the database before admission, at full backlog, after compaction and after ordinary vacuum. Include all indexes. For an estimated month, measure incremental bytes when adding 29,000 compact records to the first 1,000. Keep the original 1,000 object bodies to exercise the real deletion path. Advance the injected clock past their grace period, check that exactly the due records disappear, and verify that no attached archive was removed. Report the observed database high point separately from the estimated live set. A Docker database size excludes the WAL directory and other databases on the volume.

#### Automatic cleanup and the 5 GB capacity plan

1. **Preserve customer access.** An anonymous preview has a renewable 30-day claim window. Archive only verified, settled evidence. Recheck ownership and retry eligibility after locking the whole family. An expired browser cookie alone cannot authorize deletion. Inspect deferred uploads and detached objects without logging URLs, object keys or account data.
2. **Recover after sleep.** Every five minutes the existing recovery service reads bounded counts for eligible archives, expired families and due object deletions. Counts stop at 1,001 per queue. Six due items or one hour of age can wake a parked worker, at most once per 30 minutes for cleanup alone. Ordinary customer demand bypasses this limit. An item waiting two hours triggers a warning. Review successive sweeps if the same backlog persists. The recovery service needs no bucket credentials. [Railway cron scheduling](https://docs.railway.com/cron-jobs) can skip overlapping invocations.
3. **Protect saved checks.** While active, the worker examines up to eight candidate reports every five minutes. Only completed private Site checks explicitly admitted on Free can become summaries. Keep the newest two full checks per Site and at least 30 days of details. Exclude paid accounts, purchased credits, anonymous and unknown admissions, shares, public reports, protected runs, active work and repair evidence. Require a valid published assessment matching the check. Keep the report, original date, Flags, captures, comparison, linked proof, billing and account records. Only superseded execution details are removed, atomically with the summary label. This removal is permanent. See [the eligibility policy](../lib/audit/free-history-retention.ts).
4. **Measure real usage.** At 1,000 unclaimed checks per day, full batches need at least 56 archive passes and 28 expiry passes per day. Allow longer for retries and actual storage latency. Measure PostgreSQL, WAL and Railway volume usage independently. Check the 70% warning and 85% urgent thresholds. Investigate upload errors, failed deletion, long transactions, blocked vacuum and growth in saved reports before changing any limit. Use [PostgreSQL routine vacuuming](https://www.postgresql.org/docs/18/routine-vacuuming.html) to reuse space. Do not schedule table rewrites.
5. **Rehearse churn.** In a fresh, migrated loopback PostgreSQL database named `fixflags_execution_test_` followed by 32 hexadecimal characters, set `DATABASE_URL` to the disposable database and run `PROGRESSIVE_EXECUTION_DB_REQUIRED=true PREVIEW_VOLUME_WAVES=5 node_modules/.bin/tsx scripts/verify-preview-volume.ts`. The test requires permission to measure WAL. It keeps 30,000 compact fixtures and repeats 1,000 additional checks with distinct IDs, 58 tasks, 87 verifier receipts, 100 events and two screenshot records per check. It verifies the archive bytes through an in-memory store, expires the due cohort, checks object removal and runs ordinary vacuum. It leaves the disposable data for inspection. This measures storage churn. Browser throughput, real bucket availability and ongoing paid or claimed data growth require separate measurements.

#### Local storage rehearsal, December 19, 2026

The isolated PostgreSQL 16 rehearsal copied a completed browser fixture with 58 tasks and four preview observations. It added two 5,000-character text samples to the page. The worker processed 1,000 full reports against a local file store, then the database received 29,000 additional compact records with distinct IDs. Those extra records model database load only. The worker expired the first 1,000 reports and deleted their 1,000 archive files. A second batch of 1,000 full reports simulated a day of delayed uploads.

| Database state | Database bytes including indexes |
| --- | ---: |
| 1,000 full reports before compaction | 569,818,135 |
| Same reports immediately after compaction | 572,439,575 |
| 30,000 compact previews after ordinary vacuum and population | 389,079,567 |
| 29,000 compact previews plus 1,000 full reports | 826,719,255 |
| After clearing that backlog, before vacuum | 828,375,567 |
| After ordinary vacuum with 30,000 compact previews | 419,937,303 |

The second expiry pass removed 1,000 reports and 1,000 archive files, leaving 29,000 attached previews. Uploads in this rehearsal ran in consecutive batches without the scheduler delay. In a separate check with the normal scheduler and 29,000 existing previews, two arrivals 86.4 seconds apart returned their first observations in 7.9 and 5.1 seconds and completed in 22.0 and 21.7 seconds. The first scheduled archive appeared without manual intervention. Six simultaneous Chromium visitors during bulk processing saw first findings in 17 to 49 seconds and completed in 84 to 114 seconds. Each received identical settled results across compaction. PageSpeed responses were controlled refusals, and the local storage and email transports were simulated.

Compaction frees rows for reuse. Database files do not shrink immediately. The additional 29,000 compact records grew the database by 247,178,744 bytes. The verified archive bodies averaged 52,302 bytes, which projects to 1.57 GB outside PostgreSQL for 30,000 similar checks, excluding screenshots. The local cluster had a 512 MiB WAL target and used 536,870,912 bytes for WAL at the backlog reading. Check the actual volume separately. Local log size, site complexity, account conversions, provider response sizes and object storage latency can differ in production.

The scheduled run data retention job keeps observation payloads from prior generations, even when a newer task result exists. It still expires routine progress rows and old scratch markup. Rehearse the operator command against a disposable PostgreSQL database with the release's migrations before relying on the report. The rehearsal checks that the 7-day and 30-day rules preserve the original observation, the latest progress cursor, protected actions and the independent verification receipt. A second run confirms the cleanup is complete. [Retention integration test](../lib/audit/__tests__/run-data-retention.integration.test.ts)

On December 2 the 01:17 UTC sweep compacted 307 browser artifacts. A later sample found 189 compacted browser artifacts and no retained full markup in eight reports eligible at that sweep. Eight reports that became eligible afterward still held 187 full browser documents. The same day, a bounded live report isolated HTTP bodies as another storage contributor. In a disposable PostgreSQL 18 benchmark of six HTTP and browser artifacts built from owned public pages, LZ4 used about 18% fewer payload bytes than pglz with identical JSON. The local rehearsal refused the exclusive lock immediately while a reader was active and changed the default encoding for new values without rewriting the table after the reader finished. A live change still needs its own production review. [PostgreSQL compression behavior](https://www.postgresql.org/docs/18/sql-altertable.html)

On 2026-11-23, the production database could not start with roughly 8 MB free. The older October cutover archive and its listing were removed after verifying the newer archive's catalog and checksum. That freed roughly 501 MB without modifying database-managed files. PostgreSQL started normally, web readiness returned HTTP 200, and the worker reported no overdue monitoring. At recovery, task, event, and verification tables occupied about 3.47 GB combined. The full duplicate comparison timed out on production. Keep that comparison and any table rewrite on an isolated copy before scheduling further compaction.

During the rollout, PostgreSQL recovered from multiple killed backends. Its log named the current-Finding read on one killed backend. That read generated a separate set of ownership joins for each incident. The replacement batches IDs by Site, keeps the source, occurrence, and incident ownership predicates, and retains the existing page limit. The disposable PostgreSQL regression covers distinct Sites, an inconsistent occurrence, and a cohort spanning the incident batch boundary.

### November 23 production recovery receipt

Railway production ran `b583dce123cd458f3bc8f1121ea244b3eb50a454` on both services. Web deployment `22872a2b-0e10-4c1f-8db9-4fe440847b4f` became healthy at 04:06 UTC with image `sha256:45cac35a030b7c55f509b26f3b55db0a7e6347f5b981631a7f6253d91c213ab0`. Worker deployment `b408e611-c7b2-4e31-b8d4-3f2eaa12a4f1` became healthy at 04:05 UTC with image `sha256:d6009a9e4f69edf028f526ef62a3bc0e64f32aa15341e723f82ea18162a6603e`. The live revision and readiness endpoints agreed with Railway's deployment records. Homepage, pricing, sign-up, and auth-provider requests returned HTTP 200. Fifty-three disposable PostgreSQL and Redis tests passed for the query and related evidence and email projections.

Two overdue scheduled summaries settled on the new worker. Their durable send records and verified provider events recorded acceptance and delivery for both. This receipt covers the recovered summaries and public route availability. The full customer signup and repair journey, a fresh independent backup restore, and safe compaction of historical payloads each need their own receipt.

The 04:10 and 04:20 UTC production uptime cycles each recorded six on-time, first-attempt online observations. The worker reported zero overdue schedules, overdue probes, undelivered alerts, or unsettled summaries. PostgreSQL's kernel memory-kill counter stayed at nine through both cycles. Full website audits were still progressing at the end of those uptime observations.

Railway's PostgreSQL memory metric peaked at 8.00 GB between 03:48 and 04:05 UTC and at 1.65 GB between the worker cutover and the 04:13 UTC reading. The windows contain different production activity and establish an operational observation rather than a controlled benchmark.

Website verification exposed an extra read per Site in the recovery build. The follow-up keeps shared summary and proof reads for up to four Sites at a time, with one bound incident predicate per Site. Seventy focused cases passed, including disposable PostgreSQL and Redis coverage for cross-Site isolation, paginated findings, and summary delivery.

The current workspace uses Railway Hobby. Railway's configurable disk alerts require Pro, and no capacity alert delivery was observed. The service filesystem measured 92% full during backlog processing, above the runbook's urgent threshold.

The follow-up release `59d2c213bc33af9a0c343759a28a080d2a63cd00` went live at 04:26 UTC. Railway web deployment `362ec496-d4f6-44df-9ea7-888e95d03c22` used image `sha256:db2b9d5aa1c9b956ad03017a8f1fe94d970ab35e1844ca99ba3f98c66473391e`. Worker deployment `891e7306-e1bd-4fe4-9aef-b49f65629a9b` used image `sha256:e1b6774eb8f1f716d1586f6a7cd6a2091639611f197d15b5ec800890a45cc73c`. Web readiness briefly returned HTTP 503 for unconfirmed uptime scheduling during worker replacement. By 04:27 UTC both services reported ready on the follow-up revision. The homepage, pricing, sign-up, and auth-provider requests returned HTTP 200.

The clean revision passed 12,731 website tests with 2,175 gated skips, the same suite with coverage, 23 HTML accuracy fixtures, and two compiled web and worker cases that prepared repair instructions and independently verified a real change on a local fixture. The default local Node heap was insufficient for the webpack build. The isolated build passed with a 6 GiB Node heap, both marketing JavaScript budgets passed, and worker packaging completed.

The 04:30 and 04:40 UTC production cycles each recorded six first-attempt online observations within eleven seconds of schedule on the follow-up worker. At 04:40 UTC readiness remained healthy, the worker reported zero overdue monitoring or unsettled notifications, and the PostgreSQL memory-kill counter remained at nine. Four backlogged audits finalized with partial evidence on the follow-up release. The database filesystem was 93% full with 360,084 KiB available. Recent encrypted backup recovery and isolated rehearsal of historical compaction remain open.

## Independent encrypted database backups

The maintained job is `ops/database-backup/backup.py`, packaged separately by
`ops/database-backup/Dockerfile`. Activation is pending. The December 2 read-only
inspection of the mounted production Postgres volume found zero Railway snapshots
and zero backup schedules. Railway also reported point-in-time recovery disabled.
Manually retained cutover dumps and the completed isolated restore have separate
receipts.

Proposed activation uses a private bucket in a separate `fixflags-recovery`
Railway project, with a daily 03:00 UTC job in the existing production project
and 30 days of retention. This needs explicit approval for the persistent
customer-data destination, ongoing storage/compute usage and recovery-key
custody. The separate bucket must survive deleting the application project.
Do not reuse capture credentials, export the full backup locally or activate
this job under the temporary restore authorization.

The job reads the production database through its private reference. PostgreSQL
18 `pg_dump` streams directly into age encryption for an X25519 public recipient.
Only encrypted bytes reach temporary disk or the bucket. The job has no private
decryption key, application worker or mailbox. Dedicated S3 credentials must be
restricted to the approved bucket. Configure `DATABASE_URL`,
`BACKUP_S3_ENDPOINT`, `BACKUP_BUCKET`, `BACKUP_AGE_RECIPIENT`,
`BACKUP_RETENTION_DAYS=30`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and the
bucket's `AWS_DEFAULT_REGION` through service references and protected settings.
Never commit their values. Configure the dedicated service with Dockerfile
`ops/database-backup/Dockerfile`, daily cron `0 3 * * *`, restart policy `NEVER`,
no application health check and no inherited application Config File. Its image
entrypoint runs the job and exits. Use the supported service API or project IaC;
new services cannot opt into the deprecated `railway.toml` mechanism. The
application health check is not a job completion signal.

A completed dump is uploaded, downloaded and hashed. Its stored manifest must
match before retention removes this job's recognized objects older than the
configured window. A failed dump, upload or verification cannot prune existing
backups or issue a success receipt. Command deadlines also cover stalled
transfers. Failures return a nonzero process status with sanitized output.
Only the exact `fixflags/postgres/v1/` object naming contract is eligible for
retention cleanup. Unknown names remain untouched.

Keep the recovery private key independently from the backup job and credentials.
Retain every key needed by the stored manifests; prove recovery with a replacement
key before retiring an older key. Retain the verified producer receipt independently
of the object store. Its `key` and `sha256` identify the recovery point.

Run `ops/database-backup/restore.py` in the packaged image in an approved isolated
recovery environment, as the non-root `postgres` user. Give it read-only object
credentials, the existing `BACKUP_S3_ENDPOINT` and `BACKUP_BUCKET`, and these inputs:

- `RESTORE_OBJECT_KEY` and `RESTORE_EXPECTED_SHA256` from the producer receipt.
- `RESTORE_AGE_IDENTITY_FILE=/keys/recovery.age` for the separately held key, mounted read-only.
- `RESTORE_SCRATCH_DIR=/recovery` for approved encrypted scratch storage with space for the encrypted archive and restored database.

```sh
docker run --rm --read-only --user postgres --tmpfs /tmp:rw,mode=1777 \
  --env-file "$FIXFLAGS_RECOVERY_ENV" \
  --mount "type=bind,src=$FIXFLAGS_ENCRYPTED_SCRATCH,dst=/recovery" \
  --mount "type=bind,src=$FIXFLAGS_RECOVERY_KEY,dst=/keys/recovery.age,readonly" \
  --entrypoint python3 "$FIXFLAGS_BACKUP_IMAGE" /opt/fixflags/restore.py
```

The file and scratch mounts must be accessible to the container's `postgres` user.
The command checks the size and SHA-256 before decryption. It restores in a single
transaction into a fresh PostgreSQL cluster reachable only through a private local
socket. It reports migration status and counts from the restored Sites, audits,
Flags, tasks and verification receipts, then removes its scratch files. Retain
the recovery receipt and exercise application readability and evidence custody
before any deliberate cutover. [PostgreSQL restore options](https://www.postgresql.org/docs/18/app-pgrestore.html)

Run `python3 -m unittest discover -s ops/database-backup -p 'test_*.py'` for the
local checks. The suite exercises failed dumps, corrupt remote bytes and
manifests, deadline handling, temporary-file cleanup and retention ordering.
On December 2, the packaged PostgreSQL 18 image published an encrypted test
archive with age and the AWS CLI against a local TLS storage fixture. The
rehearsal restored matching records into a separate database, rejected corrupt
ciphertext and the wrong key, and removed its scratch files. Production recovery
still requires a current archive in approved independent storage and a separate
recovery run with the retained key.

Railway documents that volume deletion removes its snapshots in its
[backup reference](https://docs.railway.com/volumes/backups). Its
[PostgreSQL recovery guide](https://docs.railway.com/guides/postgres-backups-restores)
separates volume snapshots, WAL archiving and portable logical dumps. Preserve
those failure-domain distinctions when reporting recovery protection.

## Historical migration custody

Production retains `20260723081407_scan_access` with a historical `manual-resolve` marker. That marker does not prove which SQL executed. Preserve it unchanged. The archived Git source contains drop/add statements and must not be restored to the active migration directory or replayed. The current migration history explicitly retains a no-op successor and creates the modern `scanAccessEncrypted` columns for fresh installs.

A read-only production inventory found the two additional `scan_access_encrypted` columns, with no populated values. The forward retirement migration locks both affected tables, checks both columns, and refuses the entire operation if either contains data. It preserves the modern encrypted-access columns. Required PostgreSQL acceptance covers empty retirement, rejection without a partial drop, idempotence and a writer that commits a legacy value while retirement waits for its lock.

Before production upgrade, compare the actual schema with the previous released schema plus this precisely described legacy variant, and retain the population observation. After the normal forward migrations, require an exact comparison with the candidate schema. Keep the historical execution limitation explicit; never replace its marker with an invented checksum or erase its receipt.

Task preparation is read only. The current Site control acknowledges a handoff after the native clipboard write completes, using the original source Flag and a hash of the prepared task. Changed guidance refuses acknowledgement. The `website-clipboard-v2` marker and separate idempotency keys preserve older request events and their timestamps. Historical requests remain unconfirmed clipboard observations. A direct compatibility API request does not establish physical clipboard completion. Published-repair acceptance must use the real Site control, native clipboard readback and the corresponding stored acknowledgement.

## Proven locally, still needs a receipt

These have a real test in this repository. They are wired into a release stage, so
`npm run verify:release` runs them for real. Until that run passes on the
candidate SHA, they are *implemented and specified*, not *proven*.

| Criterion | Proof |
| --- | --- |
| Outcome state scoped/current; untested behavior never Clear | `lib/sites/__tests__/binding-assessment.test.ts`, `lib/sites/outcome-state.ts`, plus `journey:outcome-loop` |
| One RunRequest executes every required binding | `lib/sites/__tests__/trigger-equivalence.test.ts` (7 triggers), `journey:outcome-loop` |
| One durable Outcome-linked Flag with evidence and limitation | `journey:outcome-loop` |
| Fix records change context without changing the verdict | `journey:outcome-loop`, the handoff step |
| Clipboard denial or pending work cannot record a copied handoff | `components/sites/__tests__/SitePromptCopyButton.test.tsx`, `lib/improvements/handoff-custody.integration.test.ts` |
| Verify independently reruns matching scope; failure stays open | `journey:outcome-loop`, the unrepaired-verify step |
| UI, Watch, deployment, API, Shopify, MCP share one run path | `lib/sites/__tests__/trigger-equivalence.test.ts` |
| Flag only after a confirmed failure | `lib/sites/__tests__/availability-execution.test.ts`, `checkout-execution.test.ts` |
| Safe Signup requires an authorized reversible fixture | `lib/sites/__tests__/safe-form-executor.test.ts` |
| Outcome-first UI responsive, accessible, keyboard reachable | `journey:site-surfaces`, `e2e/site-surface-bar.ts` |
| Another owner cannot read, run, or verify a Site | `journey:tenant-isolation` |

## Required external proof

Resolve access from the current environment and record the prerequisite check. Each item needs actual execution on the candidate revision; old credential and deployment snapshots cannot establish current readiness.

### 1. Production canary and exact-SHA attestation

Needs a real deployment of the candidate revision.

```bash
PRODUCTION_URL=https://fixflags.com \
RELEASE_EXPECTED_GIT_SHA=$(git rev-parse HEAD) \
npm run verify:release:stage deployed
```

`scripts/release-deployment-attestation.mjs` records the deployed commit.
`scripts/release-revision-attestation.mjs` refuses a release environment whose
reported commit is not the full expected SHA. `npm run smoke:release` then probes
the production origin. Its live AI credential probe requires a current administrator session in `RELEASE_SMOKE_ADMIN_COOKIE` and sends the canonical origin. Keep the cookie in a private environment file or process environment, never in command arguments or committed evidence. The cookie is sent only to that probe, with redirects refused; route boundary checks remain anonymous. Basic public health does not call the AI provider. Record the actual attestation and smoke receipts for the candidate; an earlier revision does not satisfy this requirement.

### 2. Codex, Claude Code, and Cursor sessions (parked)

Criterion: each agent authenticates, resolves Site and Outcome, runs, reconnects
and polls, inspects a Flag, records a fix, and verifies.

For each client, first connect with a `Read evidence` key and record that a
`fixflags.run` call is rejected with `INSUFFICIENT_SCOPE`. Then reconnect with a
non-expired `Fix and verify` key for the full loop. Also record rejection of one
expired key. This proves the client is using the credential under test rather
than an ambient account session and covers the permission/expiry boundary named
in the launch contract.

Requires real interactive sessions in three external tools, with a real API key
scoped to a real Site. `journey:mcp-full-loop` proves the MCP *protocol* works,
not that those three agents complete the loop. The October 6 local host preflight remains in Git history. It did not
establish client acceptance. Recheck installation, authentication and
authorization for each fresh candidate. Unproven.

### 3. Paid checkout opening

Stays closed. Opening requires blocker B5 in the masterplan: reliability and cost
evidence from real production Watch cycles. `DEV_SIMULATE_BILLING` exists for
tests and is not production evidence. Do not set `STRIPE_PAID_OPEN` or
`NEXT_PUBLIC_PAID_OPEN`. The `billing-open` release stage runs
`watch:launch-readiness -- --require-pass --release-gate` before its Stripe
journey and records the SHA-bound Watch projection as a hashed release artifact.
It cannot pass while any Watch gate is collecting, unavailable, or failed.

### 4. Cost and reliability evidence

Criterion: telemetry for Outcome, run, Flag, Verify, Watch, MCP, queue,
notification, and cost is available, and the numbers are good enough to price Pro.
Needs real production runs, not synthetic load.

The working candidate qualifies cost estimates for the Watch economics gate only when occupied browser capacity was fully measured. An interrupted task generation without a recorded release leaves that check unpriced. Earlier estimates based on elapsed check time remain historical records. Collect a complete window on the deployed revision before using the new basis for paid opening.

## Release sequence

Release commands default to `RELEASE_PROFILE=free-launch`. This profile requires every stage below except `billing-open`; its credentialed core contains website journeys, including accounts, uptime, category rechecks and removal. The separate `RELEASE_PROFILE=paid-opening` profile retains `billing-open`, including production Watch cost/reliability proof. The `billing-closed` stage still requires its real Stripe test-mode and access-revocation proof but does not require the production Watch cost database. Each receipt records its profile; the final gate rejects missing or mixed-profile evidence. Historical receipts without the profile must be rerun.

Paid-opening Watch evidence requires a current receipt for the candidate, containing zero completed runs with missing selected Outcome assessments. The readiness command checks selected Outcomes against assessments from the linked execution and excludes operator and non-production requests. The quiet Clear count requires the selected assessments to be present. Broad runs without a selected set describe their recorded assessments. Shared Watch admissions are reported by the operations query, with costs retained against the original execution. [Watch readiness command](../scripts/watch-launch-readiness.ts) · [Watch operations query](../ops/watch-observation-audit.sql)

MCP protocol and external agent sessions remain parked outside website acceptance. The historical credentialed matrix remains in Git history. Agent task observations identify their observer accurately and cannot establish a human usability study.

Run from a clean candidate revision, in this order. Do not commit between stages:
the repo side-effect guard in `scripts/validate.mjs` fails the run if the working
tree changes mid-gate.

```bash
npm run doctor
npm run verify:website         # website foundation; parked transports verify separately
npm run verify:release         # free-launch: foundation -> fixture-binding
                               # -> credentialed-core -> billing-closed -> external -> deployed
RELEASE_PROFILE=paid-opening npm run verify:release
                               # also requires billing-open before billing-closed
```

`verify:release` owns stage order. Each stage writes a receipt under
`test-results/release/$RELEASE_RUN_ID/`, and `verify:release:final` refuses a
release whose receipts do not all share one run id, one Git SHA, one database
identity, and separate release and production origins.

## Journey ownership

`scripts/release-journeys.mjs` is the release contract, not documentation:

- a journey in the Playwright report that is not listed there fails the run
- a stage that owns a missing, skipped, or failing journey fails the run
- a required journey with no PASS receipt fails the final gate

`scripts/release-journey-contract.test.mjs` keeps those lists in step with the
real specs. When a journey is added or retired, update the list in the same
commit, or the release run fails in one direction or the other.

| Stage | Journeys |
| --- | --- |
| `credentialed-core` | `outcome-loop`, `watch-truth`, `tenant-isolation`, `site-surfaces`, `category-recheck`, `automatic-account-lifecycle`, `uptime-lifecycle`, `site-removal`, `anonymous-claim`, `passkey-2fa-recovery` |
| `billing-open` | `billing-webhook-active` |
| `billing-closed` | `billing-revoked` |
| `external` | `watch-child-notification` |
| parked, cannot block the web release | `mcp-full-loop`, `cli-registry-loop` |

## Fixtures the release run needs

`E2E_SITE_ID` is the claimed Site. `E2E_SITE_OWNER_EMAIL` /
`E2E_SITE_OWNER_PASSWORD` own it. `E2E_OUTCOME_ID` pins the Outcome under test and
defaults to the Site's first independently executable Outcome.
`E2E_DEPLOYMENT_TRIGGER_URL` / `E2E_DEPLOYMENT_TRIGGER_TOKEN` drive the controlled
fixture that induces and repairs the failure being verified. A Flag that FixFlags
did not independently catch proves nothing, so this fixture is mandatory rather
than a convenience.

A second, unrelated owner is required by `tenant-isolation`; it uses
`E2E_GATE_NON_MEMBER_EMAIL` / `E2E_GATE_NON_MEMBER_PASSWORD` and falls back to
the existing `E2E_WATCH_*` probe account.

`billing-open` also requires `RELEASE_WATCH_READ_DATABASE_URL`, an
operator-controlled read-only PostgreSQL connection to the durable Watch cohort.
It must not identify the disposable `RELEASE_FRESH_DATABASE_URL`. The gate opens
a read-only transaction, writes no customer data, and stores only a database
identity hash plus aggregate reliability/economics evidence in the receipt. The
connection value is never serialized.

## Reporting a result honestly

Cite the staged or final release receipt produced by this runbook, not a chat
summary, archived session, or recollection.

If a gate could not run, say so and leave the box unchecked. A criterion with no
receipt is open, regardless of how complete the code looks.
