import { expect, type APIRequestContext } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

export function previewDatabase() {
  const database = new URL(process.env.DATABASE_URL!)
  if (!['127.0.0.1', 'localhost'].includes(database.hostname) || !/^\/fixflags_category_journey_[a-f0-9]{32}$/.test(database.pathname))
    throw new Error('Disposable journey database required')
  return new PrismaClient()
}

// The final progress write can commit just after the first ready response.
// The test clock skips the quiet period, so observe the real task boundary first.
export async function waitForPreviewWrites(db: PrismaClient, ids: string[]) {
  await expect.poll(() => db.auditExecutionTask.count({ where: { auditId: { in: ids },
    workState: { in: ['RUNNING', 'WAITING', 'READY', 'RETRY_WAIT'] } } }), { timeout: 15_000 }).toBe(0)
}

type Fixture = { fixtureOrigin: string; token: string }

export async function runArchiveCycle(request: APIRequestContext, runtime: Fixture) {
  const response = await request.post(`${runtime.fixtureOrigin}/control`, {
    headers: { Authorization: `Bearer ${runtime.token}` }, data: { archivePreviews: true },
  })
  expect(response.ok()).toBe(true)
  const result = await response.json()
  expect(result.failed).toBe(0)
  return result
}

export async function archivePreviews(request: APIRequestContext, runtime: Fixture, db: PrismaClient, ids: string[]) {
  await runArchiveCycle(request, runtime)
  // The regular scheduler may also have archived a settled report.
  const where = { auditId: { in: ids } }
  expect(await db.previewArchive.count({ where })).toBe(ids.length)
  expect(await db.auditExecutionTask.count({ where })).toBe(0)
}
