import type { SiteJourneyFocus } from '@/lib/sites/settings-contract'
import type { FlowScanResult } from './run-flow-scan'

export const JOURNEY_FOCUS_OBSERVATION = 'observation:journey-focus'

const journeySignals = [
  { focus: 'CONTACT', label: /^(contact(?: us| sales| the team)?|get in touch|(?:get|request) a quote|(?:book|request) a demo|talk to sales)$/i,
    path: /\/(?:contact(?:-us|-sales)?|get-in-touch|(?:request|get)-a-quote|(?:book|request)-a-demo|demo)$/i },
  { focus: 'SIGNUP', label: /^(sign up(?: for free)?|create (?:an |your )?account|register(?: now)?|start (?:a |your )?(?:free )?trial)$/i,
    path: /\/(?:sign-up|signup|register|create-account|free-trial|start-trial)$/i },
  { focus: 'PRICING', label: /^(?:(?:view|see|compare|explore) )?(?:(?:our )?(?:plans|pricing)|(?:plans and pricing|pricing and plans))$/i,
    path: /\/(?:pricing|plans|plans-and-pricing)$/i },
] satisfies Array<{ focus: SiteJourneyFocus; label: RegExp; path: RegExp }>

/** A matching observed label and destination suggest intent. This receipt
 * describes the navigational step, independently of downstream outcomes. */
export function observeJourneyFocus(pageUrl: string, result: FlowScanResult): SiteJourneyFocus | undefined {
  const evidence = result.actionEvidence
  const label = result.ctaText?.trim().replace(/\s+/g, ' ')
  if (result.status !== 'success' || !result.rankedPrimaryControl || !result.ctaHref ||
      !label || label.length > 120 || !evidence?.controlContext || !evidence.clicked || evidence.clickBlocked ||
      evidence.navigation !== 'changed' || evidence.response !== 'healthy' || evidence.destinationContentObserved === false)
    return undefined

  try {
    const entry = new URL(pageUrl)
    const landing = new URL(result.steps[0]?.url ?? '')
    const declared = new URL(result.ctaHref, landing)
    const reached = new URL(result.finalUrl)
    const path = (url: URL) => url.pathname.replace(/\/+$/, '')
    if (entry.href !== landing.href || declared.origin !== entry.origin || reached.origin !== entry.origin ||
        declared.username || declared.password || reached.username || reached.password ||
        declared.hash || reached.hash || path(entry) === path(declared) || path(declared) !== path(reached)) return undefined
    return journeySignals.find(signal => signal.label.test(label) && signal.path.test(path(declared)))?.focus
  } catch {
    return undefined
  }
}
