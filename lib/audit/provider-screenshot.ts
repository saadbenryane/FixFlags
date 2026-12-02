import sharp from 'sharp'

export type ProviderScreenshot = Readonly<{
  mediaType: 'image/png' | 'image/webp'
  data: string
}>

const PNG_PREFIX = 'iVBORw0KGgo'
const MIN_BASE64_LENGTH = 128 * 1024
const MAX_BASE64_LENGTH = 8_000_000
const MAX_PIXELS = 4_000_000

/** Optimize only the provider attachment. The recorded PNG stays in storage. */
export async function prepareProviderScreenshot(base64: string | null): Promise<ProviderScreenshot | null> {
  if (!base64) return null
  const png: ProviderScreenshot = { mediaType: 'image/png', data: base64 }
  if (base64.length < MIN_BASE64_LENGTH || base64.length > MAX_BASE64_LENGTH || !base64.startsWith(PNG_PREFIX)) return png

  try {
    const capture = sharp(Buffer.from(base64, 'base64'), { limitInputPixels: MAX_PIXELS })
    const { format, space, depth, hasProfile, pages, orientation } = await capture.metadata()
    if (format !== 'png' || space !== 'srgb' || depth !== 'uchar' || hasProfile || (pages ?? 1) !== 1 || (orientation ?? 1) !== 1) return png
    const webp = await capture.webp({ lossless: true, exact: true, effort: 1 })
      .timeout({ seconds: 1 })
      .toBuffer()
    const data = webp.toString('base64')
    return data.length < base64.length ? { mediaType: 'image/webp', data } : png
  } catch {
    // Encoding is optional. A decoder or resource limit cannot discard original evidence.
    return png
  }
}

export function openAIImageContent(screenshots: readonly (ProviderScreenshot | null)[]) {
  return screenshots.filter(screenshot => screenshot !== null).map(({ mediaType, data }) => ({
    type: 'image_url' as const,
    image_url: { url: `data:${mediaType};base64,${data}`, detail: 'low' as const },
  }))
}

export function anthropicImageContent(screenshots: readonly (ProviderScreenshot | null)[]) {
  return screenshots.filter(screenshot => screenshot !== null).map(({ mediaType, data }) => ({
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: mediaType, data },
  }))
}
