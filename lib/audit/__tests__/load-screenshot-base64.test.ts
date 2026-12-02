import assert from 'node:assert/strict'
import { describe, it, vi, beforeEach, afterEach } from 'vitest'

const { prismaMock, readScreenshot } = vi.hoisted(() => ({
  readScreenshot: vi.fn(),
  prismaMock: {
    audit: { findUnique: vi.fn() },
    auditExecutionTask: { findFirst: vi.fn() },
  },
}))

vi.mock('@/lib/db', () => ({ prisma: prismaMock }))
vi.mock('@/lib/storage/screenshots', () => ({ readScreenshot }))

import { loadAuditScreenshotBase64 } from '../load-screenshot-base64'

const fetchMock = vi.fn()

describe('loadAuditScreenshotBase64', () => {
  beforeEach(() => {
    prismaMock.audit.findUnique.mockReset()
    prismaMock.auditExecutionTask.findFirst.mockReset()
    fetchMock.mockReset()
    readScreenshot.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns nulls when the audit does not exist', async () => {
    prismaMock.audit.findUnique.mockResolvedValue(null)
    const result = await loadAuditScreenshotBase64('audit-1')
    assert.deepEqual(result, { desktopBase64: null, mobileBase64: null })
  })

  it('reads private recorded desktop and mobile captures directly from storage', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({
      screenshots: [
        { device: 'DESKTOP', url: 'https://fixflags.test/api/screenshots/audit-1/desktop?page=p0-g2' },
        { device: 'MOBILE', url: 'https://fixflags.test/api/screenshots/audit-1/mobile?page=p0-g2' },
      ],
    })
    readScreenshot.mockImplementation(async (_audit: string, device: string) => Buffer.from(device + '-bytes'))

    const result = await loadAuditScreenshotBase64('audit-1')
    assert.equal(result.desktopBase64, Buffer.from('desktop-bytes').toString('base64'))
    assert.equal(result.mobileBase64, Buffer.from('mobile-bytes').toString('base64'))
    expect(readScreenshot).toHaveBeenCalledWith('audit-1', 'desktop', 'p0-g2')
    expect(readScreenshot).toHaveBeenCalledWith('audit-1', 'mobile', 'p0-g2')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(prismaMock.audit.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      select: { url: true, screenshots: expect.objectContaining({
        where: { OR: [{ page: { position: 0 } }, { pageId: null }] },
        orderBy: [{ recordedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      }) },
    }))
  })

  it.each([
    { name: 'a capture linked to a later page', page: { position: 1, url: 'https://example.com/linked' }, key: 'capture-p1-g1' },
    { name: 'a first-page capture at another URL', page: { position: 0, url: 'https://example.com/linked' }, key: 'capture-p0-g1' },
    { name: 'an unlinked later-page capture', page: null, key: 'capture-p1-g1' },
    { name: 'an unlinked flow capture', page: null, key: 'p0-g1-flow-2' },
  ])('does not borrow a linked or unrelated capture as primary: $name', async ({ page, key }) => {
    prismaMock.audit.findUnique.mockResolvedValue({ url: 'https://example.com/', screenshots: [
      { device: 'DESKTOP', url: 'https://fixflags.test/api/screenshots/audit-1/desktop?page=' + key, page },
    ] })
    readScreenshot.mockResolvedValue(Buffer.from('unrelated'))
    expect(await loadAuditScreenshotBase64('audit-1')).toEqual({ desktopBase64: null, mobileBase64: null })
    expect(readScreenshot).not.toHaveBeenCalled()
  })

  it('loads a capture bound to the actual primary page', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ url: 'https://example.com/', screenshots: [
      { device: 'DESKTOP', url: 'https://fixflags.test/api/screenshots/audit-1/desktop?page=capture-p0-g2',
        page: { position: 0, url: 'https://example.com/' } },
    ] })
    readScreenshot.mockResolvedValue(Buffer.from('primary'))
    expect((await loadAuditScreenshotBase64('audit-1')).desktopBase64).toBe(Buffer.from('primary').toString('base64'))
  })

  const linkedPage = { id: 'catalog', url: 'https://example.com/catalog?variant=original', position: 2 }
  const linkedDesktop = 'https://fixflags.test/api/screenshots/audit-1/desktop?page=capture-p2-g2'
  const linkedMobile = 'https://fixflags.test/api/screenshots/audit-1/mobile?page=capture-p2-g2'

  function recordLinkedCaptures(desktopFinalUrl = linkedPage.url, mobileFinalUrl = linkedPage.url) {
    prismaMock.audit.findUnique.mockResolvedValue({ url: 'https://example.com/', screenshots: [
      { device: 'DESKTOP', url: linkedDesktop.replace('p2', 'p0'), page: linkedPage },
      { device: 'DESKTOP', url: linkedDesktop.replace('g2', 'g3'), page: linkedPage },
      { device: 'DESKTOP', url: linkedDesktop, page: linkedPage },
      { device: 'MOBILE', url: linkedMobile, page: linkedPage },
    ] })
    prismaMock.auditExecutionTask.findFirst.mockResolvedValue({ workGeneration: 2, workResult: { kind: 'captures', version: 1, data: {
      pageId: linkedPage.id, snapshot: { desktopUrl: linkedDesktop, mobileUrl: linkedMobile, desktopFinalUrl, consoleCoverage: {
        desktop: { finalUrl: desktopFinalUrl }, mobile: { finalUrl: mobileFinalUrl },
      } },
    } } })
    readScreenshot.mockImplementation(async (_audit: string, device: string) => Buffer.from(device + '-linked'))
  }

  it('reads only the exact linked page and the committed capture generation', async () => {
    recordLinkedCaptures()
    expect(await loadAuditScreenshotBase64('audit-1', linkedPage)).toEqual({
      desktopBase64: Buffer.from('desktop-linked').toString('base64'), mobileBase64: Buffer.from('mobile-linked').toString('base64'),
    })
    expect(prismaMock.auditExecutionTask.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: {
      auditId: 'audit-1', pageUrl: linkedPage.url, workKind: 'captures', workState: 'COMPLETED',
    } }))
    expect(readScreenshot.mock.calls).toEqual([['audit-1', 'desktop', 'capture-p2-g2'], ['audit-1', 'mobile', 'capture-p2-g2']])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not follow a redirected mobile screenshot or substitute a previous generation', async () => {
    recordLinkedCaptures(linkedPage.url, 'https://example.com/catalog?variant=other')
    expect(await loadAuditScreenshotBase64('audit-1', linkedPage)).toEqual({
      desktopBase64: Buffer.from('desktop-linked').toString('base64'), mobileBase64: null,
    })
    expect(readScreenshot.mock.calls).toEqual([['audit-1', 'desktop', 'capture-p2-g2']])
  })

  it('does not borrow root or related images without the linked capture receipt', async () => {
    recordLinkedCaptures()
    prismaMock.auditExecutionTask.findFirst.mockResolvedValue(null)
    expect(await loadAuditScreenshotBase64('audit-1', linkedPage)).toEqual({ desktopBase64: null, mobileBase64: null })
    expect(readScreenshot).not.toHaveBeenCalled()
  })

  it('returns null for missing devices and absent stored captures', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({
      screenshots: [{ device: 'DESKTOP', url: 'https://fixflags.test/api/screenshots/audit-1/desktop' }],
    })
    readScreenshot.mockResolvedValue(null)

    const result = await loadAuditScreenshotBase64('audit-1')
    assert.equal(result.desktopBase64, null)
    assert.equal(result.mobileBase64, null)
  })

  it('returns missing evidence when storage cannot be read', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({
      screenshots: [{ device: 'DESKTOP', url: 'https://fixflags.test/api/screenshots/audit-1/desktop' }],
    })
    readScreenshot.mockRejectedValue(new Error('storage down'))

    const result = await loadAuditScreenshotBase64('audit-1')
    assert.equal(result.desktopBase64, null)
  })

  it('never pairs a previous mobile capture with the current desktop generation', async () => {
    prismaMock.audit.findUnique.mockResolvedValue({ screenshots: [
      { device: 'DESKTOP', url: 'https://fixflags.test/api/screenshots/audit-1/desktop?page=p0-g2' },
      { device: 'MOBILE', url: 'https://fixflags.test/api/screenshots/audit-1/mobile?page=p0-g1' },
    ] })
    readScreenshot.mockResolvedValue(Buffer.from('fresh-desktop'))
    expect(await loadAuditScreenshotBase64('audit-1')).toEqual({ desktopBase64: Buffer.from('fresh-desktop').toString('base64'), mobileBase64: null })
    expect(readScreenshot).toHaveBeenCalledTimes(1)
    expect(readScreenshot).toHaveBeenCalledWith('audit-1', 'desktop', 'p0-g2')
  })

  it.each([
    'https://fixflags.test/api/screenshots/another-audit/desktop',
    'https://fixflags.test/api/screenshots/audit-1/mobile',
    'https://fixflags.test/api/screenshots/audit-1/desktop?page=..%2Fprivate',
    'https://other.test/unrelated.png',
  ])('refuses mismatched capture provenance without making an HTTP request: %s', async url => {
    prismaMock.audit.findUnique.mockResolvedValue({ screenshots: [{ device: 'DESKTOP', url }] })
    expect(await loadAuditScreenshotBase64('audit-1')).toEqual({ desktopBase64: null, mobileBase64: null })
    expect(readScreenshot).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

import { expect } from 'vitest'
void expect
