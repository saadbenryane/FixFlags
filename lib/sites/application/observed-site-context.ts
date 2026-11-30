import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { observedJourneyFocusSchema, observedSiteNameSchema, type ObservedJourneyFocus, type ObservedSiteName } from '../settings-contract'
import { SITE_COVERAGE_MAX_AGE_MS } from '../evidence-freshness'
import { JOURNEY_FOCUS_OBSERVATION } from '@/lib/audit/flow/journey-focus-observation'
import { SITE_NAME_OBSERVATION } from '@/lib/audit/checks/site-name-observation'

export const JOURNEY_FOCUS_ADMISSION = 'intent:journey-focus'
const journeyReceiptSchema = observedJourneyFocusSchema.extend({ version: z.literal(1) })
const nameReceiptSchema = observedSiteNameSchema.extend({ version: z.literal(1) })
type ObservedJourneySource = ObservedJourneyFocus & { sourceAuditId: string; sourceReceiptId: string }
type ObservedSiteContext = { journey: ObservedJourneySource | null; siteName: ObservedSiteName | null }

/** Learn from the latest completed production Site check of this exact entry.
 * A newer review with missing or ambiguous evidence ends the earlier suggestion. */
export async function loadObservedSiteContext(
  db: Pick<Prisma.TransactionClient, 'audit'>,
  input: { projectId: string; userId: string; pageUrl: string; now: Date; journey: boolean; siteName?: boolean },
): Promise<ObservedSiteContext> {
  const { projectId, userId, pageUrl, now } = input
  const cutoff = new Date(now.getTime() - SITE_COVERAGE_MAX_AGE_MS)
  const scopes: Prisma.AuditVerificationReceiptWhereInput[] = [
    ...(input.journey ? [{ targetKey: JOURNEY_FOCUS_OBSERVATION, task: { workKind: 'flow', targetKey: 'task:p0:flow' } }] : []),
    ...(input.siteName ? [{ targetKey: SITE_NAME_OBSERVATION, scopeKey: 'product', task: { workKind: 'browser', targetKey: 'task:p0:browser' } }] : []),
  ]
  const audit = await db.audit.findFirst({
    where: { projectId, userId, url: pageUrl, status: 'COMPLETED',
      createdAt: { gte: cutoff }, completedAt: { lte: now },
      AND: [
        { executionSpec: { path: ['version'], equals: 1 } },
        { executionSpec: { path: ['scope'], equals: 'SITE' } },
        { executionSpec: { path: ['environment'], equals: 'production' } },
      ] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, createdAt: true, completedAt: true, verificationReceipts: {
      where: { status: 'COMPLETED', source: 'EXECUTION', pageUrl, OR: scopes },
      take: 4, select: { id: true, targetKey: true, scopeKey: true, detail: true },
    } },
  })

  if (!audit?.completedAt) return { journey: null, siteName: null }
  const first = audit.createdAt.getTime(), last = audit.completedAt.getTime()
  const belongsToAudit = (time: string) => Date.parse(time) >= first && Date.parse(time) <= last
  const journeys = audit.verificationReceipts.filter(receipt => receipt.targetKey === JOURNEY_FOCUS_OBSERVATION)
  const observation = journeyReceiptSchema.safeParse(journeys.length === 1 ? journeys[0].detail : null)
  const name = nameReceiptSchema.safeParse(audit.verificationReceipts.find(receipt => receipt.targetKey === SITE_NAME_OBSERVATION)?.detail)
  return {
    journey: observation.success && observation.data.focus === journeys[0].scopeKey && belongsToAudit(observation.data.observedAt)
      ? { focus: observation.data.focus, observedAt: observation.data.observedAt, sourceAuditId: audit.id, sourceReceiptId: journeys[0].id } : null,
    siteName: name.success && belongsToAudit(name.data.observedAt) ? { name: name.data.name, observedAt: name.data.observedAt } : null,
  }
}
