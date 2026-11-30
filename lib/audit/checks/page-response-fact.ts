import { z } from 'zod'
import { isSuccessfulPublicGetStatus } from '../http-evidence'

const httpStatus = z.number().int().min(100).max(599)

/** Bounded evidence from a conclusive public GET, safe to project without response content. */
export const pageResponseFactSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('success'), status: httpStatus.refine(isSuccessfulPublicGetStatus) }).strict(),
  z.object({ kind: z.literal('http_error'), status: httpStatus.refine(
    status => status === 404 || status === 410 || (status >= 500 && status !== 511),
  ) }).strict(),
  z.object({ kind: z.literal('missing_page') }).strict(),
  z.object({ kind: z.literal('redirect_loop') }).strict(),
])

export type PageResponseFact = z.infer<typeof pageResponseFactSchema>
