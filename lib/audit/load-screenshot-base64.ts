import { prisma } from '@/lib/db'
import { readScreenshot } from '@/lib/storage/screenshots'
import { z } from 'zod'
import { navigationDestinationKey } from './url-identity'

type LinkedPage = { id: string; url: string; position: number }
const noCaptures = { desktopBase64: null, mobileBase64: null }

const linkedCaptureReceipt = z.object({ kind: z.literal('captures'), version: z.literal(1), data: z.object({
  pageId: z.string(),
  snapshot: z.object({
    desktopUrl: z.string().nullable(), mobileUrl: z.string().nullable(), desktopFinalUrl: z.string().optional(),
    consoleCoverage: z.object({ desktop: z.object({ finalUrl: z.string().nullable() }),
      mobile: z.object({ finalUrl: z.string().nullable() }) }).optional(),
  }),
}) })

/** Read recorded captures from worker-owned storage, without a viewer session. */
export async function loadAuditScreenshotBase64(
  auditId: string,
  linkedPage?: LinkedPage,
): Promise<{ desktopBase64: string | null; mobileBase64: string | null }> {
  const auditRead = prisma.audit.findUnique({
    where: { id: auditId },
    select: {
      url: true,
      screenshots: {
        where: linkedPage ? { pageId: linkedPage.id } : { OR: [{ page: { position: 0 } }, { pageId: null }] },
        orderBy: [{ recordedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
        select: { device: true, url: true, page: { select: { url: true, position: true } } },
      },
    },
  })
  const receiptRead = linkedPage ? prisma.auditExecutionTask.findFirst({
    where: { auditId, pageUrl: linkedPage.url, workKind: 'captures', workState: 'COMPLETED' },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], select: { workResult: true, workGeneration: true },
  }) : null
  const [audit, receipt] = await Promise.all([auditRead, receiptRead])
  if (!audit) return noCaptures

  const linked = linkedCaptureReceipt.safeParse(receipt?.workResult)
  if (linkedPage && (!linked.success || linked.data.data.pageId !== linkedPage.id)) return noCaptures
  const recorded = linked.success ? linked.data.data.snapshot : null
  const captureKey = linkedPage && receipt && receipt.workGeneration > 0 ? `capture-p${linkedPage.position}-g${receipt.workGeneration}` : null
  const target = linkedPage && navigationDestinationKey(linkedPage.url)
  const matchesPage = (url?: string | null) => Boolean(url && target && navigationDestinationKey(url) === target)

  const captures = audit.screenshots.filter(capture => {
    try {
      if (linkedPage) {
        if (!capture.page || capture.page.position !== linkedPage.position || !matchesPage(capture.page.url)) return false
        const reference = new URL(capture.url)
        const keys = reference.searchParams.getAll('page')
        if (!captureKey || keys.length !== 1 || keys[0] !== captureKey) return false
        return capture.device === 'DESKTOP'
          ? capture.url === recorded?.desktopUrl && matchesPage(recorded.desktopFinalUrl ?? recorded.consoleCoverage?.desktop.finalUrl)
          : capture.device === 'MOBILE' && capture.url === recorded?.mobileUrl && matchesPage(recorded.consoleCoverage?.mobile.finalUrl)
      }
      if (capture.page) return capture.page.position === 0 && new URL(capture.page.url).toString() === new URL(audit.url).toString()
      // Historical root captures lack a page relation. Only their root names
      // establish primary scope; a linked or journey capture cannot substitute.
      const key = new URL(capture.url).searchParams.get('page')
      return key === null || /^(?:capture-)?p0(?:-g[0-9]+)?$/.test(key)
    } catch { return false }
  })
  const desktop = captures.find((s) => s.device === 'DESKTOP')
  const mobile = captures.find((s) => s.device === 'MOBILE')
  let matchingMobile = false
  try {
    matchingMobile = Boolean(desktop && mobile && new URL(desktop.url).searchParams.get('page') === new URL(mobile.url).searchParams.get('page'))
  } catch { /* An invalid reference cannot identify the same capture generation. */ }

  async function storedBase64(url: string | undefined, device: 'desktop' | 'mobile'): Promise<string | null> {
    if (!url) return null
    try {
      const reference = new URL(url)
      if (reference.pathname !== `/api/screenshots/${auditId}/${device}`) return null
      const pageKey = reference.searchParams.get('page')
      if (pageKey && !/^[a-zA-Z0-9_-]{1,80}$/.test(pageKey)) return null
      const bytes = await readScreenshot(auditId, device, pageKey)
      return bytes?.toString('base64') ?? null
    } catch {
      return null
    }
  }

  return {
    desktopBase64: await storedBase64(desktop?.url, 'desktop'),
    mobileBase64: matchingMobile ? await storedBase64(mobile?.url, 'mobile') : null,
  }
}
