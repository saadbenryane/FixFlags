import { Prisma } from '@prisma/client'
import { z } from 'zod'

type Tx = Prisma.TransactionClient

// Parent rows precede children on restore. Never accept a table, column or
// predicate from an object. The two indirect relationships have no auditId.
const auditRows = (id: string) => Prisma.sql`"auditId" = ${id}`
const journeyRows = (id: string) => Prisma.sql`"journeyReviewId" IN
  (SELECT id FROM journey_reviews WHERE "auditId" = ${id})`
const tables = {
  audit_execution_tasks: auditRows,
  audit_verifier_executions: auditRows,
  audit_pipeline_events: auditRows,
  report_rubrics: auditRows,
  flags: auditRows,
  graph_issue_occurrence: (id: string) => Prisma.sql`"flagId" IN (SELECT id FROM flags WHERE "auditId" = ${id})`,
  journey_reviews: auditRows,
  journey_steps: journeyRows,
  journey_findings: journeyRows,
}
const names = Object.keys(tables) as (keyof typeof tables)[]
const auditFields = ['htmlMetadata', 'performanceData', 'consoleErrors', 'flowData', 'technologyObservationScope',
  'executionSpec', 'reviewCoverage', 'openCheckResults', 'evidenceCoverage', 'launchReadiness']
const columns = Prisma.join(auditFields.map(field => Prisma.raw('"' + field + '"')))

const envelope = z.object({
  version: z.literal(1), auditId: z.string(), url: z.string(), payload: z.string(),
  pages: z.string(), rows: z.record(z.string(), z.string()),
}).strict()

// Preserve PostgreSQL's own lossless numeric, timestamp and JSON representation.
// Order by immutable IDs so a second snapshot detects any intervening write.
export async function captureEvidence(tx: Tx, auditId: string) {
  const [data] = await tx.$queryRaw<Array<{ url: string; payload: string; pages: string; rows: Record<string, string> }>>`
    SELECT a.url, (SELECT to_jsonb(fields)::text FROM (SELECT ${columns}) fields) AS payload,
      (SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.id), '[]')::text FROM
        (SELECT id, "htmlMetadata", "performanceData", "consoleErrors" FROM audit_pages WHERE "auditId" = a.id) p) AS pages,
      jsonb_build_object(${Prisma.join(names.map(name => Prisma.sql`${name}::text,
        (SELECT COALESCE(jsonb_agg(to_jsonb(item) ORDER BY item.id), '[]')::text
         FROM ${Prisma.raw(name)} item WHERE ${tables[name](auditId)})`))}) AS rows
    FROM audits a WHERE a.id = ${auditId}`
  return JSON.stringify({ version: 1, auditId, ...data })
}

export async function compactEvidence(tx: Tx, auditId: string) {
  for (const name of [...names].reverse()) {
    await tx.$executeRaw`DELETE FROM ${Prisma.raw(name)} WHERE ${tables[name](auditId)}`
  }
  // Screenshots continue referencing the original page IDs during the claim window.
  await tx.$executeRaw`UPDATE audit_pages SET "htmlMetadata" = NULL, "performanceData" = NULL,
    "consoleErrors" = NULL WHERE "auditId" = ${auditId}`
  // Keep classification and the retry marker for cost cohorts and family claims.
  await tx.$executeRaw`UPDATE audits SET "previewArchiveAfter" = NULL,
    "htmlMetadata" = NULL, "flowData" = NULL, "performanceData" = NULL,
    "consoleErrors" = NULL, "openCheckResults" = NULL, "evidenceCoverage" = NULL, "launchReadiness" = NULL,
    "technologyObservationScope" = NULL, "reviewCoverage" = NULL,
    "executionSpec" = jsonb_strip_nulls(jsonb_build_object(
      'scope', "executionSpec"->'scope', 'environment', "executionSpec"->'environment',
      'publicPreviewRetry', "executionSpec"->'publicPreviewRetry'))
    WHERE id = ${auditId}`
}

export function parseEvidence(body: string, auditId: string, url: string) {
  const data = envelope.parse(JSON.parse(body))
  if (data.auditId !== auditId || data.url !== url || names.some(name => !data.rows[name]))
    throw new Error('Mismatched preview evidence')
  return data
}

export async function restoreEvidence(tx: Tx, data: ReturnType<typeof parseEvidence>) {
  const changed = await tx.$executeRaw`
    UPDATE audits SET (${columns}) = (SELECT ${columns} FROM jsonb_populate_record(NULL::audits, ${data.payload}::jsonb))
    WHERE id = ${data.auditId} AND url = ${data.url} AND "projectId" IS NULL AND "userId" IS NULL
      AND "anonymousClaimExpiresAt" IS NOT NULL AND NOT "isPublic" AND "scanAccessEncrypted" IS NULL`
  if (changed !== 1) throw new Error('Preview is no longer claimable')
  const pages = await tx.$executeRaw`
    UPDATE audit_pages p SET "htmlMetadata" = original."htmlMetadata",
      "performanceData" = original."performanceData", "consoleErrors" = original."consoleErrors"
    FROM jsonb_populate_recordset(NULL::audit_pages, ${data.pages}::jsonb) original
    WHERE p."auditId" = ${data.auditId} AND p.id = original.id`
  if (pages !== JSON.parse(data.pages).length) throw new Error('Missing preview page')
  for (const name of names) {
    if (data.rows[name] === '[]') continue
    const table = Prisma.raw(name)
    await tx.$executeRaw`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, ${data.rows[name]}::jsonb)`
  }
}
