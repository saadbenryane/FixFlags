import { z } from 'zod'
import { JsonResponseError, readBoundedJson } from '@/lib/http/read-json'
import { fieldPage } from './crux'
import { normalizeAuditUrl } from './url'

const endpoint = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord'
const metric = 'interaction_to_next_paint'
const requestTimeoutMs = 5000
const dateSchema = z.iso.date()

const fieldMeasurementSchema = z.object({ scope: z.enum(['page', 'origin']), url: z.string().url(),
  value: z.number().int().nonnegative(), firstDate: dateSchema, lastDate: dateSchema }).strict()
  .refine(value => value.firstDate <= value.lastDate)
export type FieldInpMeasurement = z.infer<typeof fieldMeasurementSchema>
const statusSchema = z.enum(['measured', 'no_data', 'not_configured', 'not_eligible', 'quota', 'access_denied', 'unavailable', 'invalid_response'])
type CruxStatus = z.infer<typeof statusSchema>
export const cruxArtifactSchema = z.object({ status: statusSchema, requests: z.number().int().min(0).max(2),
  measurement: fieldMeasurementSchema.optional(), httpStatus: z.number().int().min(100).max(599).optional() }).strict()
  .refine(result => (result.status === 'measured') === Boolean(result.measurement))
type CruxArtifact = z.infer<typeof cruxArtifactSchema>

const calendarDate = z.object({ year: z.number().int().min(2000).max(9999), month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31) }).transform(({ year, month, day }) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`).pipe(dateSchema)
const recordSchema = z.object({ record: z.object({ key: z.object({ formFactor: z.literal('PHONE'),
  url: z.string().max(8192).optional(), origin: z.string().max(8192).optional() }),
  collectionPeriod: z.object({ firstDate: calendarDate, lastDate: calendarDate }),
  metrics: z.object({ [metric]: z.object({ percentiles: z.object({ p75: z.number().int().nonnegative() }) }).optional() }),
}) })
const notFoundSchema = z.object({ error: z.object({ code: z.literal(404), status: z.literal('NOT_FOUND') }) })

async function readRecord(target: URL, scope: FieldInpMeasurement['scope'], apiKey: string, signal: AbortSignal | undefined,
  transport: typeof fetch): Promise<Omit<CruxArtifact, 'requests'>> {
  const address = scope === 'page' ? target.href : target.origin
  const timeout = AbortSignal.timeout(requestTimeoutMs)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    // Only the normalized public identity leaves FixFlags. No query values,
    // site credentials, redirects or unbounded response payloads are used.
    const response = await transport(endpoint, { method: 'POST', redirect: 'error', signal: requestSignal,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
      body: JSON.stringify({ [scope === 'page' ? 'url' : 'origin']: address, formFactor: 'PHONE', metrics: [metric] }) })
    const httpStatus = response.status
    if (!response.ok && httpStatus !== 404) {
      await response.body?.cancel().catch(() => undefined)
      const status: CruxStatus = httpStatus === 429 ? 'quota' : [401, 403].includes(httpStatus) ? 'access_denied' : 'unavailable'
      return { status, httpStatus }
    }
    const payload = await readBoundedJson(response, 16_384)
    if (httpStatus === 404) return { status: notFoundSchema.safeParse(payload).success ? 'no_data' : 'invalid_response', httpStatus }
    const parsed = recordSchema.safeParse(payload)
    if (!parsed.success) return { status: 'invalid_response', httpStatus }
    const { key, collectionPeriod, metrics } = parsed.data.record
    const reported = fieldPage(scope === 'page' ? key.url : key.origin)
    const matches = reported && (scope === 'page' ? key.origin === undefined && reported.href === address
      : key.url === undefined && reported.pathname === '/' && reported.origin === address)
    if (!matches || collectionPeriod.firstDate > collectionPeriod.lastDate) return { status: 'invalid_response', httpStatus }
    const data = metrics[metric]
    if (!data) return { status: 'no_data', httpStatus }
    return { status: 'measured', httpStatus, measurement: { scope, url: address, value: data.percentiles.p75, ...collectionPeriod } }
  } catch (error) {
    signal?.throwIfAborted()
    return { status: error instanceof JsonResponseError && error.code !== 'BODY_UNAVAILABLE' ? 'invalid_response' : 'unavailable' }
  }
}

/** A missing page record permits one separately labeled origin lookup. Errors
 * in provider access or scope do not authorize a different measurement. */
export async function collectFieldInp(pageUrl: string, options: { apiKey?: string; signal?: AbortSignal; transport?: typeof fetch }): Promise<CruxArtifact> {
  const target = fieldPage(pageUrl)
  if (!target || !normalizeAuditUrl(target.href).ok) return { status: 'not_eligible', requests: 0 }
  if (!options.apiKey) return { status: 'not_configured', requests: 0 }
  options.signal?.throwIfAborted()
  const transport = options.transport ?? fetch
  const page = await readRecord(target, 'page', options.apiKey, options.signal, transport)
  if (page.status !== 'no_data') return { ...page, requests: 1 }
  options.signal?.throwIfAborted()
  return { ...await readRecord(target, 'origin', options.apiKey, options.signal, transport), requests: 2 }
}

export function fieldInpMatches(pageUrl: string, measurement: FieldInpMeasurement): boolean {
  const target = fieldPage(pageUrl)
  return target !== null && measurement.url === (measurement.scope === 'page' ? target.href : target.origin)
}

export function describeFieldInp(measurement: FieldInpMeasurement): string {
  return `Mobile visitor responsiveness (75th percentile): ${measurement.value}ms. ${measurement.scope === 'page' ? 'Page' : 'Website origin'}: ${measurement.url}. Google’s collection window: ${measurement.firstDate} to ${measurement.lastDate}.`
}

export function fieldInpLimitation(status: CruxStatus | undefined): string {
  switch (status) {
    case 'no_data': return 'Google returned no mobile visitor responsiveness data for this page or its website origin.'
    case 'not_configured': return 'The visitor data source is not configured for this check.'
    case 'not_eligible': return 'Visitor data collection was not applicable to this page access scope.'
    case 'quota': return 'Google’s visitor data quota was reached. Mobile responsiveness remains unknown.'
    case 'access_denied': return 'Google did not authorize the visitor data request.'
    case 'invalid_response': return 'Google returned visitor data that did not match the requested scope or format.'
    default: return 'The visitor data request did not return a measurement.'
  }
}
