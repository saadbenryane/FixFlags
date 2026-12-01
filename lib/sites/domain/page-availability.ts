/** Keep the recorded path, query and fragment while comparing the exact origin. */
export function exactSitePageUrl(siteUrl: string, pageUrl: string): string | null {
  if (!URL.canParse(siteUrl) || !URL.canParse(pageUrl)) return null
  const page = new URL(pageUrl)
  return ['http:', 'https:'].includes(page.protocol) && !page.username && !page.password &&
    page.origin === new URL(siteUrl).origin && page.href.length <= 2048 ? page.href : null
}

export const WATCHABLE_RECORDED_PAGE_STATUSES = ['COMPLETED', 'PARTIAL', 'FAILED'] as const

/** Additional rendered page checks a single Site can keep active together. */
export const MAX_ADDITIONAL_PAGE_CHECKS = 3
