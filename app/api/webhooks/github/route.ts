import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { recordReleaseEvent } from '@/lib/integrations/release-intake'
import { signedRelease, parseReleaseEvent } from '@/lib/integrations/release-events'

export async function POST(req: NextRequest) {
  const secret = process.env.RELEASE_APP_WEBHOOK_SECRET
  if (!secret) return new NextResponse(null, { status: 404 })
  const reader = req.body?.getReader()
  if (!reader) return new NextResponse(null, { status: 400 })
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 2_000_000) {
      await reader.cancel()
      return new NextResponse(null, { status: 413 })
    }
    chunks.push(value)
  }
  const body = Buffer.concat(chunks)
  if (!signedRelease(body, req.headers.get('x-hub-signature-256'), secret)) return new NextResponse(null, { status: 401 })
  let data: unknown
  try { data = JSON.parse(body.toString('utf8')) } catch { return new NextResponse(null, { status: 400 }) }
  const event = parseReleaseEvent(req.headers.get('x-github-event') ?? '', data)
  const ok = NextResponse.json({ received: true })
  if (!event) return ok
  if (event.kind === 'remove') {
    await prisma.releaseBinding.deleteMany({ where: { installationId: event.installationId,
      ...(event.repositoryIds ? { repositoryId: { in: event.repositoryIds } } : {}) } })
    return ok
  }
  await recordReleaseEvent(event, new Date())
  return ok
}
