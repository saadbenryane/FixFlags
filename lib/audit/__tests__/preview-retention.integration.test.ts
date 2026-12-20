import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { PREVIEW_BATCH_SIZE, PREVIEW_MAX_BATCHES, runPreviewRetention } from '../preview-retention'
import { PUBLIC_PREVIEW_RETRY } from '../public-preview-scope'

const database = process.env.PROGRESSIVE_EXECUTION_DB_REQUIRED === 'true' ? describe : describe.skip

database('anonymous retention on disposable PostgreSQL', () => {
  beforeAll(() => {
    const url = new URL(process.env.DATABASE_URL!)
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^\/fixflags_execution_test_[a-f0-9]{32}$/.test(url.pathname))
      throw new Error('Use the disposable execution verifier')
  })
  const now = new Date()
  const yesterday = new Date(+now - 86_400_000)
  const preview = { url: 'https://preview.example.test/', status: 'COMPLETED', isPublic: false,
    auditMode: 'SINGLE', includeAi: false, anonymousClaimExpiresAt: yesterday } as const

  async function seedBacklog(count: number) {
    const prefix = randomUUID()
    const ids = Array.from({ length: count }, (_, index) => prefix + index)
    onTestFinished(async () => {
      await prisma.expiredPreviewAssets.deleteMany({ where: { auditId: { in: ids } } })
      await prisma.audit.deleteMany({ where: { id: { in: ids } } })
    })
    await prisma.audit.createMany({ data: ids.map(id => ({ ...preview, id })) })
    return ids
  }

  it('preserves a renewed retry pair, protected events, owned, public, legacy, active and shared reports', async () => {
    const user = await prisma.user.create({ data: { email: randomUUID() + '@example.test', preferredTools: [] } })
    const root = await prisma.audit.create({ data: preview })
    const ids = [root.id]
    try {
      for (const fields of [
        { parentId: root.id, executionSpec: { publicPreviewRetry: PUBLIC_PREVIEW_RETRY }, anonymousClaimExpiresAt: now },
        { anonymousClaimExpiresAt: null }, { includeAi: true }, { userId: user.id }, { isPublic: true }, { status: 'CHECKING' as const },
        { executionLeaseUntil: now }, { scanAccessEncrypted: 'fixture' }, { planAtAdmission: 'FREE' as const },
        { shareLinks: { create: { token: randomUUID() } } },
        { pipelineEvents: { create: { event: 'protected_submission', executionId: 'submit', traceId: 'trace',
          attempt: 1, stage: 'check', status: 'completed' } } },
      ]) ids.push((await prisma.audit.create({ data: { ...preview, ...fields } })).id)
      const removeAssets = vi.fn()
      expect(await runPreviewRetention({ now, removeAssets })).toEqual({ expired: 0, assetsCleared: 0 })
      expect(await prisma.audit.count({ where: { id: { in: ids } } })).toBe(ids.length)
      expect(removeAssets).not.toHaveBeenCalled()
    } finally {
      await prisma.audit.deleteMany({ where: { id: { in: ids } } })
      await prisma.user.delete({ where: { id: user.id } })
    }
  })

  it('retires a failed check and retry together, retrying storage only after commit', async () => {
    const root = await prisma.audit.create({ data: { ...preview, status: 'FAILED' } })
    const retry = await prisma.audit.create({ data: { ...preview, parentId: root.id,
      executionSpec: { publicPreviewRetry: PUBLIC_PREVIEW_RETRY } } })
    const ids = [root.id, retry.id]
    const workspace = await prisma.provisionalSite.create({ data: { sessionKey: randomUUID(),
      canonicalHost: 'preview.example.test', primaryAuditId: retry.id, url: preview.url } })
    const removeAssets = vi.fn().mockRejectedValueOnce(new Error('storage offline')).mockResolvedValue(undefined)
    await expect(runPreviewRetention({ now, removeAssets })).rejects.toThrow('storage offline')
    expect(await prisma.audit.count({ where: { id: { in: ids } } })).toBe(0)
    expect(await prisma.provisionalSite.findUnique({ where: { id: workspace.id } })).toBeNull()
    expect(await runPreviewRetention({ now, removeAssets })).toEqual({ expired: 0, assetsCleared: 0 })
    expect(await runPreviewRetention({ now: new Date(+now + 1_800_000), removeAssets })).toEqual({ expired: 0, assetsCleared: 2 })
    expect(removeAssets.mock.calls[1][0].sort()).toEqual(ids.sort())
    expect(await prisma.expiredPreviewAssets.count()).toBe(0)
  })

  it('skips a locked batch being renewed and still expires the next eligible report', async () => {
    const ids = await seedBacklog(PREVIEW_BATCH_SIZE + 1)
    const removed: string[] = []
    const removeAssets = async (batch: string[]) => { removed.push(...batch) }
    const renewed = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM audits WHERE "anonymousClaimExpiresAt" = ${yesterday}
        ORDER BY id LIMIT ${PREVIEW_BATCH_SIZE} FOR UPDATE`
      const locked = rows.map(row => row.id)
      expect(locked).toHaveLength(PREVIEW_BATCH_SIZE)
      await tx.audit.updateMany({ where: { id: { in: locked } }, data: { anonymousClaimExpiresAt: now } })
      expect(await runPreviewRetention({ now, removeAssets })).toEqual({ expired: 1, assetsCleared: 1 })
      return locked
    })
    expect(removed).toEqual(ids.filter(id => !renewed.includes(id)))
    expect(await runPreviewRetention({ now, removeAssets })).toEqual({ expired: 0, assetsCleared: 0 })
    expect(await prisma.audit.count({ where: { id: { in: renewed } } })).toBe(PREVIEW_BATCH_SIZE)
  })

  it('stops between batches on lease loss and resumes on the next run', async () => {
    const controller = new AbortController()
    await seedBacklog(PREVIEW_BATCH_SIZE + 1)
    const removeAssets = vi.fn(async () => controller.abort())
    expect(await runPreviewRetention({ now, removeAssets, signal: controller.signal }))
      .toEqual({ expired: PREVIEW_BATCH_SIZE, assetsCleared: PREVIEW_BATCH_SIZE })
    expect(removeAssets).toHaveBeenCalledOnce()
    expect(await runPreviewRetention({ now, removeAssets })).toEqual({ expired: 1, assetsCleared: 1 })
  })

  it('drains a day of expired previews within the scheduled batch budget', async () => {
    const count = 1000
    const ids = await seedBacklog(count)
    const removed = new Set<string>()
    const removeAssets = async (ids: string[]) => { for (const id of ids) removed.add(id) }
    const perTick = PREVIEW_BATCH_SIZE * PREVIEW_MAX_BATCHES
    const ticks = Math.ceil(count / perTick)
    expect(ticks * 5).toBeLessThanOrEqual(140)
    for (let i = 0; i < ticks; i++) {
      const expected = Math.min(perTick, count - i * perTick)
      expect(await runPreviewRetention({ now, removeAssets })).toEqual({ expired: expected, assetsCleared: expected })
    }
    expect(removed).toEqual(new Set(ids))
    expect(await prisma.audit.count({ where: { id: { in: ids } } })).toBe(0)
    expect(await prisma.expiredPreviewAssets.count({ where: { auditId: { in: ids } } })).toBe(0)
  }, 60_000)
})
