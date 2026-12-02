import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { anthropicImageContent, openAIImageContent, prepareProviderScreenshot } from '../provider-screenshot'

describe('provider screenshot encoding', () => {
  it('sends a smaller attachment with the exact pixels and dimensions of the recorded screenshot', async () => {
    const source = await readFile('public/marketing/evidence/site-home.png')
    const screenshot = await prepareProviderScreenshot(source.toString('base64'))
    expect(screenshot?.mediaType).toBe('image/webp')
    const encoded = Buffer.from(screenshot!.data, 'base64')
    expect(encoded.length).toBeLessThan(source.length * 0.8)
    const original = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const decoded = await sharp(encoded).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    expect(decoded.info).toEqual(original.info)
    expect(decoded.data.equals(original.data)).toBe(true)
    expect(openAIImageContent([screenshot, null])).toEqual([
      { type: 'image_url', image_url: { url: `data:image/webp;base64,${screenshot!.data}`, detail: 'low' } },
    ])
    expect(anthropicImageContent([null, screenshot])).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: screenshot!.data } },
    ])
  })

  it('keeps small, color-managed and unreadable source attachments intact', async () => {
    const small = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'blue' } }).png().toBuffer()
    const profiled = await sharp('public/marketing/evidence/site-home.png').withIccProfile('p3').png().toBuffer()
    expect(profiled.toString('base64').length).toBeGreaterThan(128 * 1024)
    const unreadable = 'iVBORw0KGgoA' + 'A'.repeat(160_000)
    expect(await prepareProviderScreenshot(null)).toBeNull()
    for (const image of [small.toString('base64'), profiled.toString('base64'), unreadable]) {
      expect(await prepareProviderScreenshot(image)).toEqual({ mediaType: 'image/png', data: image })
    }
  })
})
