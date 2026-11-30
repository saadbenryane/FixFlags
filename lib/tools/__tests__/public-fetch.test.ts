import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSafeFetchHtml, mockToolUsageCreate } = vi.hoisted(() => ({
  mockSafeFetchHtml: vi.fn(),
  mockToolUsageCreate: vi.fn(),
}))

vi.mock('@/lib/audit/url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/audit/url')>()
  return {
    ...actual,
    safeFetchHtml: mockSafeFetchHtml,
  }
})

vi.mock('@/lib/db', () => ({
  prisma: {
    toolUsage: { create: mockToolUsageCreate },
  },
}))

import { AuditUrlError } from '@/lib/audit/url'
import { checkMetaPreview } from '@/lib/tools/meta-preview'
import { detectPlaceholders } from '@/lib/tools/placeholder-detector'

beforeEach(() => {
  vi.clearAllMocks()
  mockToolUsageCreate.mockResolvedValue({})
})

describe('public HTML tools', () => {
  it('use the bounded public HTML fetcher instead of unrestricted fetch', async () => {
    mockSafeFetchHtml.mockResolvedValue({
      html: '<html><head><title>Example</title></head><body>Lorem ipsum</body></html>',
      finalUrl: 'https://example.com/',
      statusCode: 200,
      headers: { 'content-type': 'text/html' },
    })

    const [preview, placeholders] = await Promise.all([
      checkMetaPreview('example.com'),
      detectPlaceholders('example.com'),
    ])

    expect(mockSafeFetchHtml).toHaveBeenCalledTimes(2)
    expect(mockSafeFetchHtml).toHaveBeenCalledWith(
      'https://example.com',
      expect.objectContaining({ maxBytes: 2_000_000 })
    )
    expect(preview).toMatchObject({
      url: 'https://example.com/',
      title: 'Example',
      statusCode: 200,
      error: null,
    })
    expect(placeholders.totalFound).toBe(1)
  })

  it('reports published page copy and skips framework payloads and inactive examples', async () => {
    mockSafeFetchHtml.mockResolvedValue({
      html: '<script>window.payload = "$undefined"</script><body><h1>TODO</h1><p>Launch your website.</p>' +
        '<template>TBD</template><p hidden>Hello world</p><pre>{{name}}</pre></body>',
      finalUrl: 'https://example.com/',
    })
    const result = await detectPlaceholders('example.com')
    expect(result.matches).toEqual([
      { type: 'placeholder', label: 'TODO marker', match: 'TODO', context: '"TODO Launch your website."' },
    ])
  })

  it('caps the displayed matches and tells the visitor the list is incomplete', async () => {
    const text = Array.from({ length: 102 }, (_, index) => `{{token${index}}}`).join(' ')
    mockSafeFetchHtml.mockResolvedValue({ html: `<body>${text}</body>`, finalUrl: 'https://example.com/' })
    const result = await detectPlaceholders('example.com')
    expect(result).toMatchObject({ totalFound: 100, truncated: true, error: null })
    expect(result.matches).toHaveLength(100)
  })

  it('surfaces public-network validation errors without fetching through a fallback', async () => {
    mockSafeFetchHtml.mockRejectedValue(
      new AuditUrlError('FixFlags can only check publicly accessible URLs')
    )

    const [preview, placeholders] = await Promise.all([
      checkMetaPreview('http://127.0.0.1'),
      detectPlaceholders('http://127.0.0.1'),
    ])

    expect(preview.error).toBe('FixFlags can only check publicly accessible URLs')
    expect(placeholders.error).toBe('FixFlags can only check publicly accessible URLs')
    expect(mockToolUsageCreate).not.toHaveBeenCalled()
  })
})
