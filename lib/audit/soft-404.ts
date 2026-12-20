import { parseActiveHtmlDocument } from './html-document'

const MISSING_HEADING = /^(?:oops[!,.]?\s*)?(?:(?:error )?404\s*[:·–-]?\s*)?(?:not found|(?:this |the requested )?(?:page|resource) (?:was not found|not found|could not be found|does not exist|doesn['’]t exist|is no longer available)|(?:error )?404|no longer available)[.!]?$/i
const DIRECT_MISSING_MESSAGE = /(?:we (?:couldn['’]t|could not|can['’]t) find (?:this page|the (?:requested page|page you(?:['’]re| are| were) looking for))|(?:this|the requested) page (?:doesn['’]t exist|does not exist|could not be found|is no longer available))\b/i
const MISSING_PAGE_LABEL = /^(?:(?:error )?404\s*[:–-]?\s*)?(?:page not found|this page (?:was not found|could not be found|does not exist|doesn['’]t exist))\.?$/i
const MISSING_RESOURCE_LABEL = /^(?:error )?404\s*[:–-]?\s*not found\.?$/i

/** Shared missing-page wording for original responses and bounded visible copy. */
export function hasMissingPageContent(headings: readonly string[], text: string): boolean {
  // A demo, help article or product number can mention 404 on a working page.
  // Only a page-level label or an explicit message about this request is evidence.
  return headings.some(heading => heading.split(/\s+[|·–-]\s+/).some(part => MISSING_HEADING.test(part.trim()))) ||
    headings.length > 0 && DIRECT_MISSING_MESSAGE.test(text.slice(0, 400))
}

export function isExplicitMissingPageLabel(text: string): boolean {
  const label = text.replace(/\s+/g, ' ').trim()
  return MISSING_PAGE_LABEL.test(label) || MISSING_RESOURCE_LABEL.test(label)
}

export function supportsPageHeadingEvidence(contentType?: string): boolean {
  const mediaType = contentType?.split(';')[0].trim().toLowerCase()
  return !mediaType || mediaType === 'text/html' || mediaType === 'application/xhtml+xml'
}

/** A truncated document can retain a closed label. Parser-implied closures
 * at the collection boundary cannot establish what a label actually says. */
export function inspectPageResponseHeadings(html: string, contentType?: string, complete = true) {
  if (!supportsPageHeadingEvidence(contentType)) return 'clear'
  const { document: $ } = parseActiveHtmlDocument(html)
  $('script, style, svg, [hidden], [inert]').remove()
  const labels = $('head > title, body h1').toArray()
  const observed = labels.filter(element => complete || element.sourceCodeLocation?.endTag)
    .map(element => ({ name: element.name, text: $(element).text() }))
  if (observed.some(({ text }) => isExplicitMissingPageLabel(text))) return 'missing'
  if (complete) return 'clear'
  return observed.length === labels.length &&
    observed.some(label => label.name === 'h1' && label.text.trim()) ? 'clear' : 'incomplete'
}
