import { z } from 'zod'

export const discoveryScopeSchema = z.object({ limitReached: z.boolean(), sourceIncomplete: z.boolean() }).strict()
export const reviewDiscoveryCoverageSchema = discoveryScopeSchema.extend({
  limitReached: z.boolean().nullable(), sourceIncomplete: z.boolean().nullable(), unfinished: z.boolean(),
})
export type ReviewDiscoveryCoverage = z.infer<typeof reviewDiscoveryCoverageSchema>

export type ReviewCoverage = {
  reviewedPageCount: number
  linkedPageCount: number
  openCheckCount: number
  partial: boolean
  discovery?: ReviewDiscoveryCoverage
}

export function buildReviewCoverage(input: Omit<ReviewCoverage, 'linkedPageCount'>): ReviewCoverage {
  return { ...input, linkedPageCount: Math.max(0, input.reviewedPageCount - 1) }
}

export function parseReviewCoverage(value: unknown): ReviewCoverage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const reviewedPageCount = Number(record.reviewedPageCount)
  const linkedPageCount = Number(record.linkedPageCount)
  const openCheckCount = Number(record.openCheckCount)
  if (!Number.isFinite(reviewedPageCount) || !Number.isFinite(openCheckCount)) return null
  const discovery = reviewDiscoveryCoverageSchema.safeParse(record.discovery)
  return {
    reviewedPageCount,
    linkedPageCount: Number.isFinite(linkedPageCount)
      ? linkedPageCount
      : Math.max(0, reviewedPageCount - 1),
    openCheckCount,
    partial: Boolean(record.partial),
    ...(discovery.success ? { discovery: discovery.data } : {}),
  }
}

