import { parseWebsiteAddress } from '@/lib/utils/website-address'

export function parseSiteCheckAddress(value: string) {
  const address = parseWebsiteAddress(value, { inferHttps: true })
  if (!address.ok || address.parsed.search || address.parsed.hash) return null
  return documentAddress(address.parsed)
}

/** The saved Site may run unattended. A parameterized or fragment-specific
 * submission remains exact on its original check and does not seed that scope. */
export function initialSiteCheckAddress(checkedUrl: string) {
  const address = new URL(checkedUrl)
  return address.search || address.hash ? address.origin : documentAddress(address)
}

function documentAddress(address: URL) {
  return address.pathname === '/' ? address.origin : address.origin + address.pathname
}
