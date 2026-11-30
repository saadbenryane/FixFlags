import { prisma } from '@/lib/db'
import { createHash } from 'node:crypto'
import { load } from 'cheerio'
import { AuditUrlError, safeFetchHtml } from '@/lib/audit/url'

export interface PlaceholderMatch {
  type: 'placeholder' | 'template-copy' | 'ai-builder' | 'template-token' | 'social-proof'
  label: string
  match: string
  context: string
}

export interface PlaceholderDetectorResult {
  url: string
  matches: PlaceholderMatch[]
  totalFound: number
  truncated?: boolean
  error: string | null
}

function hashInput(url: string): string {
  return createHash('sha256').update(url.toLowerCase()).digest('hex').slice(0, 16)
}

const MAX_MATCHES = 100
const MAX_MATCH_LENGTH = 160

const PATTERNS: Array<{ type: PlaceholderMatch['type']; label: string; pattern: RegExp }> = [
  { type: 'placeholder', label: 'Lorem ipsum text', pattern: /lorem ipsum/i },
  { type: 'placeholder', label: 'TODO marker', pattern: /\bTODO\b/ },
  { type: 'placeholder', label: 'TBD marker', pattern: /\bTBD\b/ },
  { type: 'placeholder', label: 'Literal "undefined" in text', pattern: /\bundefined\b/ },
  { type: 'placeholder', label: '[object Object]', pattern: /\[object Object\]/ },
  { type: 'template-copy', label: '"Welcome to…" default copy', pattern: /welcome to/i },
  { type: 'template-copy', label: '"Your Company" placeholder', pattern: /your company/i },
  { type: 'template-copy', label: '"Coming soon" placeholder', pattern: /coming soon/i },
  { type: 'template-copy', label: '"Hello world" placeholder', pattern: /hello world/i },
  { type: 'ai-builder', label: 'AI-builder watermark', pattern: /\bbuilt with\s+(lovable|bolt|v0|cursor|windsurf)\b/i },
  { type: 'ai-builder', label: 'Fill-in-your-own template', pattern: /\b(add|enter)\s+your\s+(own\s+)?(content|images?|text|logo|details|information|team|data)\b/i },
  { type: 'ai-builder', label: 'In-page editor instruction', pattern: /double.?click to edit|click to edit|click here to edit/i },
  { type: 'ai-builder', label: 'Template self-identification', pattern: /\bthis\s+(is\s+a\s+)?(template|demo|example|sample)\s+(page|site|app)\b/i },
  { type: 'ai-builder', label: 'Bracket-brand placeholder', pattern: /\[your\s+(brand|company|product|name|logo|text|image|content)\]/i },
  { type: 'template-token', label: 'Unreplaced template token', pattern: /\{\{[^}]+\}\}|\$\{[^}]+\}|%[A-Z_]+%/ },
  { type: 'social-proof', label: 'Unverifiable member count', pattern: /trusted by\s+\d[\d,]*\+?\s*(teams|customers|users|companies)/i },
  { type: 'social-proof', label: 'Placeholder company name', pattern: /\[company name\]/i },
  { type: 'social-proof', label: 'Logo placeholder', pattern: /your logo here/i },
  { type: 'social-proof', label: 'Anonymous testimonial initials', pattern: /\b[A-Z][a-z]\.\s*,\s*(CEO|Founder)/ },
]

function matchContext(text: string, index: number, matchLen: number, maxCtx = 60): string {
  const start = Math.max(0, index - maxCtx)
  const end = Math.min(text.length, index + matchLen + maxCtx)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < text.length ? '…' : ''
  return `${prefix}"${text.slice(start, end).replace(/\n/g, ' ').trim()}"${suffix}`
}

export async function detectPlaceholders(url: string): Promise<PlaceholderDetectorResult> {
  const input = url.trim()
  if (!input) {
    return { url: input, matches: [], totalFound: 0, error: 'Enter a URL' }
  }

  const requestedUrl = /^https?:\/\//i.test(input) ? input : `https://${input}`

  try {
    const {
      html,
      finalUrl: normalized,
    } = await safeFetchHtml(requestedUrl, {
      maxBytes: 2_000_000,
      headers: { 'User-Agent': 'FixFlags-PlaceholderDetector/1.0' },
    })
    const $ = load(html)
    $('script, style, template, noscript, pre, code, kbd, samp, [hidden]').remove()
    const body = $('body')
    body.find('article, section, div, p, h1, h2, h3, h4, h5, h6, li, td, th, br').prepend(' ')
    const text = body.text().replace(/\s+/g, ' ').trim()
    const matches: PlaceholderMatch[] = []
    const seen = new Set<string>()

    let truncated = false
    findMatches: for (const { type, label, pattern } of PATTERNS) {
      const allMatches = text.matchAll(new RegExp(pattern.source, pattern.flags + 'g'))
      for (const m of allMatches) {
        const key = `${type}:${m[0].toLowerCase()}`
        if (seen.has(key)) continue
        if (matches.length === MAX_MATCHES) {
          truncated = true
          break findMatches
        }
        seen.add(key)
        const match = m[0].slice(0, MAX_MATCH_LENGTH)
        matches.push({ type, label, match, context: matchContext(text, m.index ?? 0, match.length) })
      }
    }

    // Track usage
    prisma.toolUsage.create({
      data: {
        toolSlug: 'placeholder-detector',
        inputHash: hashInput(normalized),
        result: { totalFound: matches.length, types: [...new Set(matches.map(m => m.type))] },
        source: 'TOOL_PAGE',
      },
    }).catch(() => {})

    return { url: normalized, matches, totalFound: matches.length, truncated, error: null }
  } catch (err) {
    return {
      url: input,
      matches: [],
      totalFound: 0,
      error:
        err instanceof AuditUrlError
          ? err.message
          : err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
            ? 'Request timed out'
            : 'Could not fetch page',
    }
  }
}
