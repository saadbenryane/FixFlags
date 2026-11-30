import { parseActiveHtmlDocument } from '../html-document'
import { canonicalProductHost } from '../product-intelligence'
import { isSuccessfulPublicGetStatus } from '../http-evidence'
import { documentEvidenceWithheld } from '../browser/document-evidence'
import type { ScreenshotResult } from '../screenshot'
import { siteNameSchema, type ObservedSiteName } from '@/lib/sites/settings-contract'

export const SITE_NAME_OBSERVATION = 'observation:site-name'

export function observedSiteName(pageUrl: string, snapshot: Pick<ScreenshotResult, 'runtimeHeadScope' |
  'renderedSearchSnapshot' | 'desktopHttpStatus' | 'publicSignInRedirect' | 'collectionRestrictions'>): ObservedSiteName | undefined {
  const { runtimeHeadScope: scope, renderedSearchSnapshot: document } = snapshot
  if (!scope || scope.access !== 'public' || scope.pageUrl !== pageUrl || !document?.sections.metadata.complete ||
      scope.finalUrl !== document.finalUrl || snapshot.desktopHttpStatus == null ||
      !isSuccessfulPublicGetStatus(snapshot.desktopHttpStatus) || snapshot.publicSignInRedirect ||
      documentEvidenceWithheld(snapshot.collectionRestrictions)) return

  const entry = new URL(pageUrl)
  const landing = new URL(document.finalUrl)
  if ([entry, landing].some(url => !['http:', 'https:'].includes(url.protocol) ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) ||
      canonicalProductHost(entry.href) !== canonicalProductHost(landing.href) || entry.port !== landing.port ||
      entry.protocol === 'https:' && landing.protocol !== 'https:') return

  const { document: $ } = parseActiveHtmlDocument('<head>' + document.sections.metadata.html + '</head>')
  const normalize = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ')
  const declared = new Set($('head meta[property="og:site_name" i]').toArray().map(node => normalize($(node).attr('content') ?? '')))
  if (declared.size !== 1 || $('head title').length !== 1) return
  const name = siteNameSchema.safeParse([...declared][0])
  if (!name.success || !/\p{L}/u.test(name.data) || name.data.toLowerCase() === canonicalProductHost(landing.href)) return
  const title = normalize($('head title').text()).toLowerCase()
  const declaredName = name.data.toLowerCase()
  const titleParts = title.split(/\s*\|\s*|\s+[-\u2013\u2014\u00b7]\s+/u)
  if (title === declaredName || titleParts.includes(declaredName)) return { name: name.data, observedAt: document.collectedAt }
}
