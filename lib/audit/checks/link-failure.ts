import { z } from 'zod'
import { linkActions, type LinkAction } from './link-action'
import type { OpenCheckObservation } from '../open-check'

// The visitor sees an allowlisted label and the agreed result of two GETs.
// The source, destination and diagnostic strings stay in the private receipt.
export const linkFailureSchema = z.object({
  action: z.enum(linkActions),
  response: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('not_found'), status: z.union([z.literal(404), z.literal(410)]) }).strict(),
    z.object({ kind: z.literal('server_error'), status: z.number().int().min(500).max(599).refine(code => code !== 511) }).strict(),
    z.object({ kind: z.literal('redirect_loop') }).strict(),
    z.object({ kind: z.literal('render_error'), status: z.literal(200) }).strict(),
  ]),
}).strict()
export type LinkFailure = z.infer<typeof linkFailureSchema>

export function repeatedLinkFailure(result?: OpenCheckObservation, action?: LinkAction): LinkFailure | undefined {
  const repeat = result?.repeat
  if (!action || !result?.shouldFlagDead || !repeat || repeat.initial !== result.outcome ||
    repeat.outcome !== result.outcome || repeat.initialStatus !== result.status || repeat.status !== result.status) return
  const response = result.outcome === 'redirect_loop' ? { kind: result.outcome } : { kind: result.outcome, status: result.status }
  const fact = linkFailureSchema.safeParse({ action, response })
  return fact.success ? fact.data : undefined
}
