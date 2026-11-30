import type { ProductContract } from '@/lib/audit/product-contract'
import type { ProductIntelligence } from '@/lib/audit/product-intelligence'
import type { SiteJourneyFocus } from '@/lib/sites/settings-contract'
import { isProductPage, type PagePurpose } from '@/lib/audit/page-purpose'
import type { JourneyPriority, JourneyType } from './types'
import { PRIORITIZABLE_JOURNEYS } from './types'
import type { readJourneyContext } from '../checks/journey-evidence'
import { journeyRouteSchema } from '../checks/journey-evidence'
import { z } from 'zod'

export const journeyRunSchema = z.object({
  journeyType: z.enum(['first-visit', 'pricing-evaluation', 'checkout', 'signup', 'contact-support', 'multi-step-funnel']),
  route: journeyRouteSchema.optional(),
}).strict()
export type JourneyRun = z.infer<typeof journeyRunSchema>

const SAAS_JOURNEY_TYPES: JourneyType[] = [
  'first-visit',
  'pricing-evaluation',
  'signup',
  'contact-support',
  'multi-step-funnel',
]

/** Contact-led / content sites: no pricing or signup funnel templates. */
const PERSONAL_JOURNEY_TYPES: JourneyType[] = [
  'first-visit',
  'contact-support',
  'multi-step-funnel',
]

function preferredJourneysFromDescription(text: string): JourneyPriority[] {
  const preferred: JourneyPriority[] = []
  if (/pric|plan|checkout|buy|purchas/i.test(text)) preferred.push('pricing-evaluation')
  if (/sign.?up|register|trial|onboard|account/i.test(text)) preferred.push('signup')
  if (/contact|support|help|demo|book|call|project/i.test(text)) preferred.push('contact-support')
  return preferred
}

const JOURNEY_BY_FOCUS: Record<SiteJourneyFocus, JourneyPriority> = {
  CONTACT: 'contact-support',
  SIGNUP: 'signup',
  PRICING: 'pricing-evaluation',
}

export function journeyPriorityForFocus(focus: SiteJourneyFocus): JourneyPriority {
  return JOURNEY_BY_FOCUS[focus]
}

export function ownerJourneyPriority(focus: SiteJourneyFocus | null, context: ProductIntelligence | null): JourneyPriority[] {
  if (focus) return [journeyPriorityForFocus(focus)]
  return context?.source === 'user' ? preferredJourneysFromDescription(context.firstValueJourney) : []
}

function orderJourneyTypes(preferred: readonly string[], purpose: PagePurpose | null): JourneyType[] {
  const base = purpose != null && !isProductPage(purpose) ? PERSONAL_JOURNEY_TYPES : SAAS_JOURNEY_TYPES
  const allowed = new Set<string>(PRIORITIZABLE_JOURNEYS.filter(type => base.includes(type)))
  const applicable = preferred.filter((type): type is JourneyPriority => allowed.has(type))
  return [...new Set<JourneyType>(['first-visit', ...applicable, ...base])]
}

/** Prefer applicable templates that match the Product Contract first-value path. */
export function orderJourneysFromContract(contract: ProductContract | null, purpose: PagePurpose | null = null): JourneyType[] {
  const description = contract ? `${contract.firstValueJourney} ${contract.purpose} ${contract.criticalOutcomes.join(' ')}` : ''
  return orderJourneyTypes(preferredJourneysFromDescription(description), purpose)
}

export type JourneyScopeOptions = {
  journeyPriority?: readonly string[]
  expectedJourneyConditions?: Array<NonNullable<ReturnType<typeof readJourneyContext>>>
  recordedJourneyConditions?: Array<NonNullable<ReturnType<typeof readJourneyContext>>>
  overlayPhases?: string[]
}

/** Frozen original routes stay distinguishable from ordinary discovery. */
export function selectJourneyRuns(contract: ProductContract | null, purpose: PagePurpose | null, options: JourneyScopeOptions): JourneyRun[] {
  const journeyTypes = options.expectedJourneyConditions
    ? [...new Set(options.expectedJourneyConditions.map(condition => condition.journeyType))]
    : options.overlayPhases
    ? (['first-visit', 'pricing-evaluation', 'checkout', 'signup', 'contact-support', 'multi-step-funnel'] as JourneyType[])
      .filter(type => options.overlayPhases!.some(phase => phase.startsWith('journey_' + type.replaceAll('-', '_') + '_')))
    : options.journeyPriority?.length
    ? orderJourneyTypes(options.journeyPriority, purpose)
    : orderJourneysFromContract(contract, purpose)
  for (const condition of options.recordedJourneyConditions ?? []) if (!journeyTypes.includes(condition.journeyType)) journeyTypes.unshift(condition.journeyType)
  const recorded = options.expectedJourneyConditions ?? options.recordedJourneyConditions ?? []
  const routes = [...new Map(recorded.filter(condition => condition.phase === 'destination' ||
    !recorded.some(other => other.journeyType === condition.journeyType && other.phase === 'destination'))
    .map(condition => [JSON.stringify([condition.journeyType, condition.route]), { journeyType: condition.journeyType as JourneyType, route: condition.route }])).values()]
  return [...routes, ...journeyTypes.filter(type => !routes.some(item => item.journeyType === type))
    .map(journeyType => ({ journeyType, route: options.expectedJourneyConditions ? [] : undefined }))]

}
