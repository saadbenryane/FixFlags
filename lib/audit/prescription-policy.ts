import { registeredCheck } from './check-registry'
import { readSupportingObservations } from './flag-observations'
import { navigationDestinationKey } from './url-identity'

/** These collectors establish nonvisual facts. Unknown findings retain page context. */
const NONVISUAL_GUIDANCE_MODULES = new Set(['page-response', 'security', 'security-headers', 'metadata', 'seo', 'search'])

type ContextualFlag = { source?: string | null; checkId?: string | null }

function usesPageContext(flag: ContextualFlag): boolean {
  return flag.source?.toUpperCase() !== 'DETERMINISTIC' ||
    !NONVISUAL_GUIDANCE_MODULES.has(registeredCheck(flag.checkId)?.module ?? '')
}

export function requiresPrescriptionPageContext(flags: readonly ContextualFlag[]): boolean {
  return flags.some(usesPageContext)
}

/** One page can supply shared context only when it owns every contextual finding. */
export function prescriptionContextPage(flags: readonly (ContextualFlag & {
  pageUrl?: string | null; affectedPaths?: unknown; supportingObservations?: unknown
})[]): string | null {
  let page: string | null = null
  for (const flag of flags.filter(usesPageContext)) {
    if (flag.affectedPaths != null && !Array.isArray(flag.affectedPaths)) return null
    const observations = readSupportingObservations(flag.supportingObservations)
    if (flag.supportingObservations != null && !observations) return null
    const references = [flag.pageUrl, ...(flag.affectedPaths ?? []),
      ...(observations?.items.map(observation => observation.pageUrl) ?? [])].filter(reference => reference != null)
    if (!references.length) return null
    for (const reference of references) {
      const url = typeof reference === 'string' ? navigationDestinationKey(reference) : null
      if (!url || (page && page !== url)) return null
      page = url
    }
  }
  return page
}

export const LEGACY_LOCKED_PROMPT_TEXT = [
  'Sign up',
  'Create a free account to see evidence and fix instructions.',
  'Sign up to see why this matters and get a fix prompt for your editor.',
  'Sign up to get the fix prompt.',
  'Sign up to see verification steps.',
] as const
const lockedPrompts = new Set<string>(LEGACY_LOCKED_PROMPT_TEXT)

/** Shared by rendered actions, owner commands and operator guidance visibility. */
export function isUsableFixPrompt(prompt: string | null | undefined): prompt is string {
  const trimmed = prompt?.trim()
  return Boolean(trimmed) && !lockedPrompts.has(trimmed!)
}

export const CONTEXTUAL_REVIEW_CHECK_IDS = ['cta-below-fold-mobile', 'placeholder-copy-detected'] as const
export const CONDITIONAL_INSPECTION_START = /^\s*(?:(?:\d+[.)]|[-*])\s+)?(?:\*\*|__)?(?:review|inspect|confirm|check|assess|evaluate|compare)\b/i
export const CONDITIONAL_INSPECTION_CONDITION = /\b(?:if|when|before|unless)\b/i

/** Position and phrase recognizers establish attributes, not task failure or unfinished intent. */
export function requiresContextualReview(checkId?: string | null): boolean {
  return (CONTEXTUAL_REVIEW_CHECK_IDS as readonly string[]).includes((checkId ?? '').split('::page:')[0])
}

/** Preserve the existing conditional-inspection acceptance boundary. */
export function isConditionalInspection(guidance: string): boolean {
  return CONDITIONAL_INSPECTION_START.test(guidance) && CONDITIONAL_INSPECTION_CONDITION.test(guidance)
}
