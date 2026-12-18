import type { JourneyPriority } from '../journey/types'
import type { OpenCheckObservation } from '../open-check'
import { displayDestination } from './destination-evidence'

// Capture only an allowlisted action, never arbitrary page text in repair instructions.
export const actionJourney = {
  'Get a quote': 'contact-support', 'Request a quote': 'contact-support', 'Contact us': 'contact-support',
  'Contact sales': 'contact-support', 'Book a demo': 'contact-support', 'Request a demo': 'contact-support',
  'Schedule a demo': 'contact-support', 'Book now': 'contact-support', 'Book an appointment': 'contact-support',
  'Sign up': 'signup', 'Get started': 'signup', Register: 'signup', 'Create account': 'signup',
  'Start free trial': 'signup', 'Start trial': 'signup',
  Pricing: 'pricing-evaluation', 'View pricing': 'pricing-evaluation', 'See plans': 'pricing-evaluation',
} as const satisfies Record<string, JourneyPriority>
export type LinkAction = keyof typeof actionJourney
export const linkActions = Object.keys(actionJourney) as [LinkAction, ...LinkAction[]]

export function linkAction(text: string) {
  const label = text.trim().replace(/\s+/g, ' ').toLowerCase()
  return linkActions.find(action => action.toLowerCase() === label)
}

export function linkDiagnosis(result: OpenCheckObservation, action?: LinkAction) {
  const destination = displayDestination(result.url)
  const name = action ? `The “${action}” link` : 'A public link'
  const check = 'After publishing, check the destination again. Opening the page does not verify a submission.'
  if (result.outcome === 'server_error') return {
    problem: `${name} leads to a server error`,
    fix: `Look up the failed request for ${destination} in your server logs. The response alone cannot identify the cause. Restore the route or its failing dependency. ${check}`,
  }
  if (result.outcome === 'redirect_loop') return {
    problem: `${name} leads to a redirect loop`,
    fix: `Check the redirect rules for ${destination}. Remove the circular redirect and link directly to the intended page. ${check}`,
  }
  if (result.outcome === 'not_found' || result.outcome === 'render_error' && result.status === 200) return {
    problem: `${name} opens a missing page`,
    fix: `${result.status === 200 ? 'The response says HTTP 200 but the page shows a missing-page message. ' : ''}Restore ${destination} or redirect it to the intended page. If the link was replaced, check the new address separately. ${check}`,
  }
  return { problem: `${name} did not load`, fix: `Inspect the response from ${destination} and confirm the intended destination. ${check}` }
}
