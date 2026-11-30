import { readCampaignTags, normalizeCampaignClickId } from './campaign-attribution'

export function usesControlledGooglePageviews(): boolean {
  return process.env.NEXT_PUBLIC_GA_PAGEVIEW_MODE === 'controlled'
}

export function isControlledGooglePath(pathname: string): boolean {
  return document.body?.dataset.gaPublicPaths?.split(' ').includes(pathname) ?? false
}

export function controlledGoogleLocation(url: URL, consented: boolean): string {
  const location = new URL(url.origin)
  location.pathname = url.pathname
  if (consented) {
    const { utmSource, utmMedium, utmCampaign } = readCampaignTags(url.searchParams)
    if (utmSource) location.searchParams.set('utm_source', utmSource)
    if (utmMedium) location.searchParams.set('utm_medium', utmMedium)
    if (utmCampaign) location.searchParams.set('utm_campaign', utmCampaign)
    const gclid = url.searchParams.getAll('gclid').length === 1 ? normalizeCampaignClickId(url.searchParams.get('gclid')) : undefined
    if (gclid) location.searchParams.set('gclid', gclid)
  }
  return location.href
}

export function controlledGoogleReferrer(): string {
  const raw = document.referrer
  if (!URL.canParse(raw)) return ''
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
  if (url.origin !== window.location.origin) return url.origin
  if (!isControlledGooglePath(url.pathname)) return ''
  return url.origin + url.pathname
}
