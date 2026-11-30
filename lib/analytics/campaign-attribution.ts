import { hasAnalyticsConsent } from './consent'

export const CAMPAIGN_STORAGE_KEY = 'ff:campaign-attribution:v1'

export function readCampaignTags(params: URLSearchParams) {
  const tag = (key: string) => {
    const values = params.getAll(key)
    return values.length === 1 ? normalizeCampaignTag(values[0]) : undefined
  }
  return {
    utmSource: tag('utm_source'),
    utmMedium: tag('utm_medium'),
    utmCampaign: tag('utm_campaign'),
  }
}

export function normalizeCampaignTag(value: string | null | undefined) {
  return value && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value) ? value : undefined
}

export function normalizeCampaignClickId(value: string | null | undefined) {
  return value && /^[a-zA-Z0-9_-]{1,256}$/.test(value) ? value : undefined
}

function readAttribution(params: URLSearchParams) {
  return {
    ...readCampaignTags(params),
    gclid: params.getAll('gclid').length === 1 ? normalizeCampaignClickId(params.get('gclid')) : undefined,
    fbclid: params.getAll('fbclid').length === 1 ? normalizeCampaignClickId(params.get('fbclid')) : undefined,
  }
}

/** Use the latest tagged entry as a unit, so IDs and UTMs from different visits never mix. */
export function consentedCampaignAttribution(params: URLSearchParams) {
  if (!hasAnalyticsConsent()) return undefined
  const current = readAttribution(params)
  try {
    if (Object.values(current).some(Boolean)) {
      const stored = new URLSearchParams()
      if (current.utmSource) stored.set('utm_source', current.utmSource)
      if (current.utmMedium) stored.set('utm_medium', current.utmMedium)
      if (current.utmCampaign) stored.set('utm_campaign', current.utmCampaign)
      if (current.gclid) stored.set('gclid', current.gclid)
      if (current.fbclid) stored.set('fbclid', current.fbclid)
      window.sessionStorage.setItem(CAMPAIGN_STORAGE_KEY, stored.toString())
    } else {
      return readAttribution(new URLSearchParams(window.sessionStorage.getItem(CAMPAIGN_STORAGE_KEY) ?? ''))
    }
  } catch {
    // On browsers without session storage, the current link remains usable.
  }
  return current
}
