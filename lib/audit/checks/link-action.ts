import type { JourneyPriority } from '../journey/types'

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
