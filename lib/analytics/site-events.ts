import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { PUBLIC_PREVIEW_AVAILABLE, PUBLIC_PREVIEW_RETRY_STARTED } from './public-preview-event'

export const SITE_EVENT_VERSION = 1
export const PAGE_WATCH_SAVED = 'page_watch_saved'

export const SITE_LIFECYCLE_EVENTS = [
  'analyze_started',
  'first_useful_result',
  'analysis_completed',
  PUBLIC_PREVIEW_AVAILABLE,
  PUBLIC_PREVIEW_RETRY_STARTED,
  'flag_feedback_recorded',
  'site_claimed',
  'analysis_claimed',
  'flag_opened',
  'first_evidence_read',
  'fix_handoff',
  'verify_started',
  'verify_result',
  'watch_enabled',
  'pro_offer_viewed',
  PAGE_WATCH_SAVED,
  'notification_sent',
  'notification_returned',
  'agent_answered',
  'agent_escalated',
  'support_resolved',
  'site_capacity_reached',
  'agent_usage_recorded',
  'waitlist_interest_recorded',
  'outcome_created',
  'outcome_run_requested',
  'outcome_run_result',
  'outcome_recovered',
  'builder_reported',
] as const

export type SiteLifecycleEventName = (typeof SITE_LIFECYCLE_EVENTS)[number]

const PRIVATE_KEY = /(url|email|prompt|evidence|html|content|message|transcript)/i

function safeProperties(properties: Record<string, string | number | boolean | null | undefined> = {}) {
  return Object.fromEntries(
    Object.entries(properties)
      .filter(([key, value]) => !PRIVATE_KEY.test(key) && value !== undefined)
      .map(([key, value]) => [key, value ?? null])
  ) as Prisma.InputJsonObject
}

type SiteLifecycleEventInput = {
  name: SiteLifecycleEventName
  idempotencyKey: string
  userId?: string | null
  projectId?: string | null
  properties?: Record<string, string | number | boolean | null | undefined>
}

function eventData(input: SiteLifecycleEventInput) {
  return {
    name: input.name,
    version: SITE_EVENT_VERSION,
    idempotencyKey: input.idempotencyKey,
    userId: input.userId ?? null,
    projectId: input.projectId ?? null,
    properties: safeProperties(input.properties),
  }
}

/** Create the first event for a new entity in the transaction that owns its admission. */
export async function createSiteLifecycleEvent(input: SiteLifecycleEventInput, tx: Pick<Prisma.TransactionClient, 'siteLifecycleEvent'>) {
  return tx.siteLifecycleEvent.create({ data: eventData(input) })
}

/** Durable, idempotent lifecycle telemetry. Never stores customer content or raw URLs. */
export async function recordSiteLifecycleEvent(input: SiteLifecycleEventInput, db: Pick<Prisma.TransactionClient, 'siteLifecycleEvent'> = prisma) {
  return db.siteLifecycleEvent.upsert({
    where: { idempotencyKey: input.idempotencyKey },
    create: eventData(input),
    update: {},
  })
}
