import { linkFailureSchema } from '@/lib/audit/checks/link-failure'
import { z } from 'zod'
import { pageResponseFactSchema } from '@/lib/audit/checks/page-response-fact'

export const publicPreviewChecks = {
  'page-response': ['page-response'],
  security: ['https', 'tls-certificate', 'resource-transport'],
  metadata: ['title-presence', 'description-presence', 'viewport-presence', 'indexing-directive'],
} as const

const checkNames = Object.values(publicPreviewChecks).flat()
export function isPreviewSecurityCheck(check: string) {
  return publicPreviewChecks.security.some(key => key === check)
}
const requiredChecks = checkNames.filter(check => check !== 'indexing-directive' && !isPreviewSecurityCheck(check))
const result = z.enum(['passed', 'attention'])
const observation = z.discriminatedUnion('check', [
  z.object({ check: z.literal('page-response'), result, pageResponse: pageResponseFactSchema.optional() }).strict().refine(
    row => !row.pageResponse || (row.pageResponse.kind === 'success') === (row.result === 'passed'),
  ),
  z.object({ check: z.literal('link-failure'), result: z.literal('attention'), linkFailure: linkFailureSchema }).strict(),
  z.object({ check: z.enum(publicPreviewChecks.security), result }).strict(),
  z.object({ check: z.enum(publicPreviewChecks.metadata), result }).strict(),
])
export type SitePreviewObservation = z.infer<typeof observation>

/** Indexing directives are only shown when the captured tag requests exclusion. */
export function unconfirmedPublicPreviewChecks(observations: readonly SitePreviewObservation[]) {
  const missing = requiredChecks.filter(check => !observations.some(observation => observation.check === check))
  const connection = observations.find(item => item.check === 'tls-certificate' || item.check === 'https')
  if (!connection) missing.push('tls-certificate')
  else if (connection.result === 'passed' && !observations.some(item => item.check === 'resource-transport')) {
    missing.push('resource-transport')
  }
  return missing
}

export const SITE_PREVIEW_VERSION_HEADER = 'x-fixflags-preview-version'
export const SITE_PREVIEW_VERSION = '6'

const previousPage = z.object({
  startedAt: z.iso.datetime(),
  response: pageResponseFactSchema.refine(fact => fact.kind !== 'success'),
}).strict()

export function hasPublicPageFailure(observations: readonly SitePreviewObservation[]): boolean {
  return observations.some(observation => observation.check === 'page-response' && observation.result === 'attention' &&
    observation.pageResponse !== undefined && observation.pageResponse.kind !== 'success')
}

export const previewObservations = z.array(observation).max(checkNames.length + 1)
  .refine(rows => new Set(rows.map(row => row.check)).size === rows.length)

const gate = z.object({
  kind: z.literal('results_gate'), siteId: z.string().min(1), host: z.string().min(1),
  state: z.enum(['running', 'ready', 'failed', 'unavailable', 'saved']), stage: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  startedAt: z.iso.datetime().nullable().optional(), lastActivityAt: z.iso.datetime().nullable().optional(), queued: z.boolean().optional(),
  observations: previewObservations,
  limitedCoverage: z.boolean(), continuation: z.enum(['sign_in', 'claim', 'at_capacity', 'preview_only']),
  retryAuditId: z.string().min(1).optional(),
  previousPage: previousPage.optional(),
}).strict().refine(view => {
  if (view.previousPage && (view.retryAuditId || !view.startedAt ||
    (view.state !== 'ready' && view.state !== 'failed') ||
    Date.parse(view.previousPage.startedAt) >= Date.parse(view.startedAt))) return false
  if (view.retryAuditId && view.state !== 'failed' && (view.state !== 'ready' || !hasPublicPageFailure(view.observations))) return false
  if (view.state === 'saved') return view.stage === 0 && !view.queued && !view.startedAt && !view.lastActivityAt &&
    !view.limitedCoverage && view.observations.length === 0
  if (view.state === 'unavailable') return view.stage === 0 && !view.queued && view.observations.length === 0
  if (view.state === 'ready') return view.stage === 3 && !view.queued
  return !view.queued || view.state === 'running' && view.stage === 0 && view.observations.length === 0
})

export type SiteResultsGateView = z.infer<typeof gate>
export type SiteResultsGateState = SiteResultsGateView['state']
export type SiteResultsGateStage = SiteResultsGateView['stage']

const previewResponse = z.discriminatedUnion('kind', [gate,
  z.object({ kind: z.literal('site_owned'), siteId: z.string().min(1) }).strict(),
])

export function readSitePreview(payload: unknown, siteId: string) {
  const parsed = previewResponse.safeParse(payload)
  if (!parsed.success || parsed.data.siteId !== siteId) return null
  return parsed.data
}
