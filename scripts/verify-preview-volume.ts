import assert from 'node:assert/strict'
import { prisma } from '../lib/db'
import { runPreviewArchives } from '../lib/audit/preview-archive/worker'
import { runPreviewRetention } from '../lib/audit/preview-retention'
import { previewBacklog } from '../lib/queue/preview-maintenance'
import { databaseSizeBytes } from '../lib/audit/run-data-retention'

// Destructive only inside a fresh, disposable, migrated local database.
// Leave the 30,000 synthetic records there for inspection until container removal.
async function verify() {
  const url = new URL(process.env.DATABASE_URL!)
  assert(['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/fixflags_execution_test_[a-f0-9]{32}$/.test(url.pathname))
  assert.equal(process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED, 'true')
  const counts = await Promise.all([prisma.audit.count(), prisma.previewArchive.count(),
    prisma.expiredPreviewAssets.count(), prisma.user.count()])
  assert.deepEqual(counts, [0, 0, 0, 0])
  const waves = Number(process.env.PREVIEW_VOLUME_WAVES ?? 2)
  assert(Number.isInteger(waves) && waves >= 2 && waves <= 10)
  const measure = async (stage: string) => {
    const database = await databaseSizeBytes()
    const [wal] = await prisma.$queryRaw<{ bytes: bigint }[]>`SELECT sum(size)::bigint AS bytes FROM pg_ls_waldir()`
    console.log({ stage, database, wal: Number(wal.bytes) })
    assert(database + Number(wal.bytes) < 4_000_000_000)
  }
  await measure('baseline')
  for (let wave = 1; wave <= waves; wave++) {
    console.log({ wave })
    await exerciseDay(new Date(), wave, measure)
    // Ordinary vacuum makes dead row versions available to the next day.
    await prisma.$executeRawUnsafe('VACUUM (ANALYZE)')
    await measure('after standard vacuum')
  }
}

async function exerciseDay(now: Date, wave: number, measure: (stage: string) => Promise<void>) {
  // Steady state plus a delayed day. Seed the long-lived compact shape
  // separately so the first thousand real uploads can expire independently.
  await prisma.$executeRaw`
    INSERT INTO audits (id, url, "updatedAt", "completedAt", "auditMode", status, "includeAi",
      "isPublic", "executionSpec", "anonymousClaimExpiresAt", "previewArchiveAfter")
    SELECT 'fixture_'||${wave}::text||'_'||i, 'https://example.test/'||i, now()-interval '5 minutes', now()-interval '5 minutes',
      'SINGLE', 'COMPLETED', false, false, '{"scope":"SITE","environment":"production"}'::jsonb,
      now()+CASE WHEN i<=1000 THEN interval '1 day' ELSE interval '30 days' END,
      CASE WHEN i<=1000 THEN now()-interval '5 minutes' END FROM generate_series(1,${wave === 1 ? 31000 : 1000}::int) i`
  await prisma.$executeRaw`
    INSERT INTO provisional_sites (id,"sessionKey","canonicalHost",url,"primaryAuditId","updatedAt")
    SELECT id, repeat('f',64)||id,'example.test',url,id,now() FROM audits WHERE ${wave === 1} OR "previewArchiveAfter" IS NOT NULL`
  await prisma.$executeRaw`
    INSERT INTO audit_pages (id,"auditId",url,"normalizedUrl",role,position,"updatedAt")
    SELECT id,id,url,url,'entry',0,now() FROM audits WHERE ${wave === 1} OR "previewArchiveAfter" IS NOT NULL`
  await prisma.$executeRaw`
    INSERT INTO audit_run_costs ("auditId","durationMs","pagespeedCalls") SELECT id,45000,2 FROM audits WHERE ${wave === 1} OR "previewArchiveAfter" IS NOT NULL`
  await prisma.$executeRaw`
    INSERT INTO screenshots (id,"auditId",device,url,width,height,"pageId")
    SELECT a.id||device,a.id,device::"Device",'private/'||a.id||device,1000,750,a.id
    FROM audits a CROSS JOIN unnest(ARRAY['DESKTOP','MOBILE']) device
    WHERE ${wave === 1} OR a."previewArchiveAfter" IS NOT NULL`
  if (wave === 1) await prisma.$executeRaw`
    INSERT INTO preview_archives (id,"auditId",digest,"byteLength",observations,"cleanupAt")
    SELECT gen_random_uuid()::text,id,repeat('a',64),52000,
      '[{"check":"page-response","result":"passed"},{"check":"title-presence","result":"passed"},
        {"check":"description-presence","result":"passed"},{"check":"indexing-directive","result":"passed"}]'::jsonb,now()
    FROM audits WHERE "previewArchiveAfter" IS NULL`
  await measure('31000 previews before execution rows')
  await prisma.$executeRaw`
    INSERT INTO audit_execution_tasks (id,"auditId","targetKey",source,status,"updatedAt","workKind","workState","workResult")
    SELECT a.id||':'||i,a.id,'task:'||i,'EXECUTION','COMPLETED',now(),'check','COMPLETED',
      jsonb_build_object('data',(SELECT string_agg(gen_random_uuid()::text,'') FROM generate_series(1,120) WHERE i>0 AND a.id IS NOT NULL))
    FROM audits a CROSS JOIN generate_series(1,58) i WHERE a."previewArchiveAfter" IS NOT NULL`
  await prisma.$executeRaw`
    INSERT INTO audit_verifier_executions (id,"auditId","taskId","targetKey",source,status,"updatedAt",detail)
    SELECT a.id||':'||i,a.id,a.id||':'||(1+i%58),'check:'||i,'DETERMINISTIC','COMPLETED',now(),
      jsonb_build_object('evidence',repeat(gen_random_uuid()::text,24))
    FROM audits a CROSS JOIN generate_series(1,87) i WHERE a."previewArchiveAfter" IS NOT NULL`
  await prisma.$executeRaw`
    INSERT INTO audit_pipeline_events (id,"auditId","executionId","traceId",attempt,stage,event,status)
    SELECT a.id||':'||i,a.id,a.id,a.id,1,'checking','projection_changed','completed'
    FROM audits a CROSS JOIN generate_series(1,100) i WHERE a."previewArchiveAfter" IS NOT NULL`
  await measure('1000 full checks plus 30000 compact')
  const objects = new Map<string, Buffer>()
  const store = {
    put: async (key: string, bytes: Buffer) => { objects.set(key, bytes) },
    read: async (ref: { id: string }) => objects.get(ref.id) ?? null,
    remove: async (key: string) => { assert(objects.delete(key)) },
  }
  assert.equal((await previewBacklog(now)).archives, 1000)
  let passes = 0
  while (objects.size < 1000) {
    const batch = await runPreviewArchives({ now, store })
    assert(batch.archived > 0 && !batch.failed)
    if (++passes % 10 === 0) console.log({ passes, archived: objects.size })
  }
  assert.equal(await prisma.auditExecutionTask.count(), 0)
  assert.equal(await prisma.auditVerificationReceipt.count(), 0)
  await measure('archived')
  const due = new Date(+now + 2 * 86_400_000)
  assert.equal((await previewBacklog(due)).expiries, 1000)
  let expired = 0, removed = 0, assets = 0
  let slowestRetentionPassMs = 0
  while (expired < 1000) {
    const started = performance.now()
    const batch = await runPreviewRetention({ now: due, removeAssets: async ids => { assets += ids.length } })
    slowestRetentionPassMs = Math.max(slowestRetentionPassMs, Math.ceil(performance.now() - started))
    assert(batch.expired > 0)
    expired += batch.expired
  }
  while (objects.size) {
    const batch = await runPreviewArchives({ now: due, store })
    assert(batch.removed > 0)
    removed += batch.removed
  }
  assert.equal(removed, 1000)
  assert.equal(assets, 1000)
  assert.equal(await prisma.screenshot.count(), 60000)
  assert.equal(await prisma.audit.count(), 30000)
  assert.equal(await prisma.previewArchive.count({ where: { auditId: { not: null } } }), 30000)
  assert.equal(await prisma.expiredPreviewAssets.count(), 0)
  assert.deepEqual(await previewBacklog(due), { archives: 0, expiries: 0, objects: 0, ageMs: 0 })
  console.log({ passes, expired, removed, slowestRetentionPassMs })
  await measure('after expiry')
}
void verify().finally(() => prisma.$disconnect())
