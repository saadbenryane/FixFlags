import { z } from 'zod'

export const releaseDirectory = z.string().max(160).regex(/^(?:[a-zA-Z0-9_@.-]+(?:\/[a-zA-Z0-9_@.-]+)*)?$/)
  .refine(value => !value.split('/').some(part => part === '.' || part === '..'))

export const revision = z.string().regex(/^[a-f\d]{40}$/)
const id = z.string().regex(/^[\w-]{1,100}$/)
export const compareRequest = z.object({ before: id, after: id, directory: releaseDirectory }).strict()
export const filename = z.string().min(1).max(500)
  .refine(value => !value.split('/').some(part => !part || part === '.' || part === '..'))

export const compareResult = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['stale', 'incomplete', 'ambiguous', 'different', 'noDestination', 'limited']) }),
  z.object({ status: z.literal('compared'), before: id, after: id, base: revision, head: revision,
    markersMatched: z.boolean(), files: z.array(filename).max(5) }),
])
export type CompareResult = z.infer<typeof compareResult>
