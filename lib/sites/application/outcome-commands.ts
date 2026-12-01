import { Prisma } from '@prisma/client'
import type { SiteRecord } from '@/lib/sites/types'
import { createHash } from 'node:crypto'
import { SiteRunRefusal } from './run-refusal'
import type { SiteOutcomeView } from '@/lib/sites/presentation/outcome-view'
import type { SiteOutcomeDetailView } from '@/lib/sites/presentation/outcome-detail-view'
import { expectationForKind, nameForConfirmedOutcomeKind, type ConfirmableOutcomeKind } from '@/lib/sites/outcome-kinds'
import { bindingForConfirmedKind, pageAvailabilityTarget } from './outcome-bindings'
import { toOutcomeView, loadSiteOutcomeDetail, outcomePageProjection, outcomeRunRequestSelect } from './outcome-queries'
import { canonicalIntent } from '@/lib/sites/domain/execution-spec'
import { fenceOutcomeBindingTasks, withOutcomeAuthority } from './outcome-authorization'
import { exactSitePageUrl, MAX_ADDITIONAL_PAGE_CHECKS, WATCHABLE_RECORDED_PAGE_STATUSES } from '../domain/page-availability'
import { analysisEnvironmentWhere, includeLegacySiteAnalyses } from './analysis-scope'
import { loadLegacySiteAnalysisIds } from './legacy-analysis'
import { MONITORING_COPY as C } from '@/lib/marketing/copy/monitoring'
import { PAGE_WATCH_SAVED, recordSiteLifecycleEvent } from '@/lib/analytics/site-events'

/** Confirm that the walked page should stay available. Does not invent a purchase path. */
export async function confirmPageAvailability(site: SiteRecord): Promise<SiteOutcomeView | null> {
  if (!site.projectId && !site.provisionalSiteId) return null
  const slug = 'page-loads'
  const where: Prisma.SiteOutcomeWhereUniqueInput = site.projectId
    ? { projectId_slug: { projectId: site.projectId, slug } }
    : { provisionalSiteId_slug: { provisionalSiteId: site.provisionalSiteId!, slug } }
  const owner = site.projectId
    ? { projectId: site.projectId }
    : { provisionalSiteId: site.provisionalSiteId! }
  return withOutcomeAuthority(site, async tx => {
    const row = await tx.siteOutcome.upsert({
      where,
      create: {
        ...owner,
        name: 'This page loads',
        slug,
        description: 'The public page responds successfully.',
        kind: 'AVAILABILITY',
        criticality: 'IMPORTANT',
        expectation: expectationForKind('AVAILABILITY'),
        inferenceSource: 'browser',
      },
      update: {},
    })
    return confirmOutcomeInTransaction(tx, {
      site,
      outcomeId: row.id,
      confirmed: true,
      kind: 'AVAILABILITY',
      name: row.inferenceSource === 'user' ? row.name : 'This page loads',
    })
  })
}

type OutcomeConfirmation = {
  site: SiteRecord
  outcomeId: string
  name?: string
  confirmed: boolean
  kind?: ConfirmableOutcomeKind
  fixtureId?: string
  targetUrl?: string
}

export function confirmSiteOutcome(input: OutcomeConfirmation): Promise<SiteOutcomeView | null> {
  return withOutcomeAuthority(input.site, tx => confirmOutcomeInTransaction(tx, input))
}

async function confirmOutcomeInTransaction(tx: Prisma.TransactionClient, input: OutcomeConfirmation): Promise<SiteOutcomeView | null> {
  const ownerFilter =
    input.site.kind === 'project'
      ? { projectId: input.site.projectId! }
      : { provisionalSiteId: input.site.provisionalSiteId! }

  let safeFixture: { id: string; targetUrl: string } | undefined

  if (input.confirmed && input.kind === 'SIGNUP') {
    if (!input.site.projectId || !input.site.userId || !input.fixtureId) throw new OutcomeFixtureRequiredError()
    const fixture = await tx.outcomeFixture.findFirst({
      where: { id: input.fixtureId, projectId: input.site.projectId, configuredByUserId: input.site.userId,
        enabled: true, authorizedAt: { not: null } },
      select: { id: true, targetUrl: true, version: true, lastDryRunVersion: true },
    })
    if (!fixture || fixture.lastDryRunVersion !== fixture.version || input.targetUrl !== undefined && fixture.targetUrl !== input.targetUrl)
      throw new OutcomeFixtureRequiredError()
    safeFixture = { id: fixture.id, targetUrl: fixture.targetUrl }
  }
  // Every confirmation, reconfirmation and withdrawal for one Outcome must
  // observe the previous mutation after it commits. Without this row lock, a
  // withdrawal can scan bindings before a concurrent confirmation inserts
  // one, then win the confirmedAt write while leaving that binding enabled.
  const ownerPredicate = input.site.kind === 'project'
    ? Prisma.sql`"projectId" = ${input.site.projectId!}`
    : Prisma.sql`"provisionalSiteId" = ${input.site.provisionalSiteId!}`
  const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "site_outcomes"
    WHERE "id" = ${input.outcomeId}
      AND ${ownerPredicate}
    FOR UPDATE
  `)
  if (locked.length === 0) return null
  const outcome = await tx.siteOutcome.findFirst({
    where: { id: input.outcomeId, ...ownerFilter },
    select: { id: true, name: true, kind: true, confirmedAt: true, enabled: true, environment: true, slug: true,
      bindings: { select: { key: true, config: true, scope: true, mechanism: true, required: true, enabled: true } } },
  })
  if (!outcome) return null

  if (input.confirmed && input.kind) {
    if (outcome.kind !== 'GENERIC' && outcome.kind !== input.kind) {
      throw new OutcomeKindMismatchError(outcome.kind, input.kind)
    }

    const binding = bindingForConfirmedKind(input.kind, input.targetUrl ?? input.site.url, safeFixture)
    if (!binding) throw new OutcomeFixtureRequiredError()
    if (input.kind === 'AVAILABILITY' && input.site.projectId && outcome.enabled && outcome.environment === 'production' &&
      outcome.slug !== 'page-loads' && !outcome.bindings.some(existing => existing.enabled && existing.required && existing.mechanism === 'HTTP_AVAILABILITY'))
      await assertPageCheckCapacity(tx, input.site.projectId)
    const previous = outcome.bindings.find(candidate => candidate.key === binding.key)
    // Reconfirming an agreement preserves its recorded executable intent.
    // Signup instead uses the explicitly authorized current fixture.
    const preserve = previous && outcome.kind === input.kind && previous.mechanism === binding.mechanism &&
      input.targetUrl === undefined && input.kind !== 'SIGNUP'
    const config = preserve ? previous.config : binding.config
    const scope = preserve ? previous.scope : binding.scope ?? null
    const changed = previous && (previous.required !== binding.required ||
      previous.mechanism !== binding.mechanism || canonicalIntent(previous.config) !== canonicalIntent(config) ||
      canonicalIntent(previous.scope) !== canonicalIntent(scope))
    // One Outcome has one active semantic identity. Legacy or interrupted
    // writes may have left another binding enabled, so retire it in the same
    // transaction that installs the binding matching the agreed kind.
    await tx.outcomeExecutionBinding.updateMany({
      where: { outcomeId: outcome.id, key: { not: binding.key }, enabled: true },
      data: { enabled: false },
    })
    await tx.outcomeExecutionBinding.upsert({
      where: { outcomeId_key: { outcomeId: outcome.id, key: binding.key } },
      create: { outcomeId: outcome.id, ...binding },
      update: {
        enabled: true,
        required: binding.required,
        mechanism: binding.mechanism,
        config: config as Prisma.InputJsonValue,
        scope: scope ?? Prisma.DbNull,
        ...(changed ? { version: { increment: 1 } } : {}),
      },
    })
    if (changed) await fenceOutcomeBindingTasks(tx, input.site, outcome.id, 'BINDING_CHANGED')
  } else if (!input.confirmed) {
    // Withdrawing the agreement also stops its execution. Leaving an enabled
    // binding behind would let unattended Watch keep exercising an Outcome
    // the customer explicitly stopped confirming.
    await tx.outcomeExecutionBinding.updateMany({
      where: { outcomeId: outcome.id, enabled: true },
      data: { enabled: false },
    })
    await fenceOutcomeBindingTasks(tx, input.site, outcome.id, 'OUTCOME_AUTHORIZATION_CHANGED')
  }

  const semanticWhere: Prisma.SiteOutcomeWhereInput = input.confirmed && input.kind
    ? { kind: { in: ['GENERIC', input.kind] } }
    : {}
  const changed = await tx.siteOutcome.updateMany({
    where: { id: outcome.id, ...ownerFilter, ...semanticWhere },
    data: {
      // Classification gives a generic inference its canonical executable
      // meaning once. A repeated same-kind request is stale/idempotent input,
      // not permission to erase the customer's later rename.
      ...(input.confirmed && input.kind && outcome.kind === 'GENERIC'
        ? { name: nameForConfirmedOutcomeKind(input.kind) }
        : !input.confirmed && input.name?.trim()
          ? { name: input.name.trim() }
          : {}),
      inferenceSource: 'user',
      confirmedAt: input.confirmed ? outcome.confirmedAt ?? new Date() : null,
      ...(!input.confirmed && outcome.confirmedAt ? { authorizationRevision: { increment: 1 } } : {}),
      ...(input.confirmed && input.kind
        ? {
            kind: input.kind,
            criticality: input.kind === 'CHECKOUT' ? 'CRITICAL' as const : 'IMPORTANT' as const,
            expectation: expectationForKind(input.kind),
          }
        : {}),
    },
  })
  // This also closes the concurrent reclassification race: if another writer
  // changed the kind after our read, throwing rolls back the binding writes.
  if (changed.count !== 1) {
    throw new OutcomeKindMismatchError(outcome.kind, input.kind ?? outcome.kind)
  }

  const updated = await tx.siteOutcome.findUniqueOrThrow({
    where: { id: outcome.id },
    include: {
      pages: outcomePageProjection,
      bindings: { where: { enabled: true }, select: { key: true, required: true, scope: true, mechanism: true, version: true, config: true } },
      assessments: { orderBy: [{ runRequest: { requestedAt: 'desc' } }, { assessedAt: 'desc' }], take: 1 },
      runSelections: { select: { runRequest: { select: outcomeRunRequestSelect } }, orderBy: { runRequest: { requestedAt: 'desc' } }, take: 1 },
    },
  })

  return toOutcomeView(updated)
}

/** Owner creation uses the same confirmation and binding contract as inferred Outcomes. */
export async function createSiteOutcome(input: {
  site: SiteRecord; kind: 'AVAILABILITY' | 'SIGNUP'; targetUrl: string; fixtureId?: string
}): Promise<SiteOutcomeView | null> {
  if (!input.site.projectId) throw new SiteRunRefusal('Claim this Site first.', 403)
  const targetUrl = exactSitePageUrl(input.site.url, input.targetUrl)
  if (!targetUrl) {
    throw new SiteRunRefusal('Choose a page on this website’s exact origin.', 400)
  }
  return withOutcomeAuthority(input.site, tx => createOutcomeAtTarget(tx, { ...input, targetUrl }))
}

async function createOutcomeAtTarget(tx: Prisma.TransactionClient, input: {
  site: SiteRecord; kind: 'AVAILABILITY' | 'SIGNUP'; targetUrl: string; fixtureId?: string; name?: string
}) {
  const slug = `${input.kind.toLowerCase()}-${createHash('sha256').update(input.targetUrl).digest('hex').slice(0, 24)}`
  const projectId = input.site.projectId!
  const row = await tx.siteOutcome.upsert({
    where: { projectId_slug: { projectId, slug } },
    create: { projectId, slug, name: input.name ?? nameForConfirmedOutcomeKind(input.kind), kind: input.kind,
      expectation: expectationForKind(input.kind), inferenceSource: 'user' },
    update: {},
  })
  return confirmOutcomeInTransaction(tx, { site: input.site, outcomeId: row.id, confirmed: true, kind: input.kind, fixtureId: input.fixtureId, targetUrl: input.targetUrl })
}

/** The parent Site lock serializes new checks and re-enables at the same limit. */
async function assertPageCheckCapacity(tx: Prisma.TransactionClient, projectId: string) {
  const active = await tx.siteOutcome.count({ where: { projectId, kind: 'AVAILABILITY', environment: 'production',
    enabled: true, slug: { not: 'page-loads' }, bindings: { some: { enabled: true, required: true, mechanism: 'HTTP_AVAILABILITY' } } } })
  if (active >= MAX_ADDITIONAL_PAGE_CHECKS) {
    throw new SiteRunRefusal(C.pageWatch.limit(MAX_ADDITIONAL_PAGE_CHECKS), 409, 'PAGE_CHECK_LIMIT_REACHED')
  }
}

export async function watchRecordedPage(input: { site: SiteRecord; auditId: string; pageUrl: string }) {
  const { site, auditId, pageUrl } = input
  const projectId = site.projectId
  if (!projectId) return null
  const targetUrl = exactSitePageUrl(site.url, pageUrl)
  if (!targetUrl) throw new SiteRunRefusal(C.pageWatch.unavailable, 400)
  return withOutcomeAuthority(site, async tx => {
    const legacy = await loadLegacySiteAnalysisIds([projectId], tx)
    const page = await tx.auditPage.findFirst({ where: {
      auditId, url: pageUrl, status: { in: [...WATCHABLE_RECORDED_PAGE_STATUSES] },
      audit: { projectId, AND: [includeLegacySiteAnalyses(legacy), analysisEnvironmentWhere('production')] },
    }, select: { id: true } })
    if (!page) throw new SiteRunRefusal(C.pageWatch.unavailable, 404)
    const checks = await tx.siteOutcome.findMany({ where: { projectId, kind: 'AVAILABILITY', environment: 'production' },
      orderBy: [{ enabled: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, enabled: true, kind: true, environment: true, bindings: { where: { enabled: true },
        select: { required: true, mechanism: true, config: true } } } })
    const existing = checks.find(check => pageAvailabilityTarget(check) === targetUrl)
    if (existing) return { id: existing.id, enabled: existing.enabled }
    const outcome = await createOutcomeAtTarget(tx, { site, kind: 'AVAILABILITY', targetUrl, name: C.pageWatch.name(new URL(targetUrl).pathname) })
    const binding = outcome?.bindings.find(item => item.required && item.mechanism === 'HTTP_AVAILABILITY')
    if (outcome?.enabled && binding) await recordSiteLifecycleEvent({
      name: PAGE_WATCH_SAVED, idempotencyKey: `${PAGE_WATCH_SAVED}:${outcome.id}`, projectId, userId: site.userId,
      properties: { outcomeId: outcome.id, bindingKey: binding.key, bindingVersion: binding.version },
    }, tx)
    return outcome && { id: outcome.id, enabled: outcome.enabled }
  })
}

export class OutcomeKindMismatchError extends Error {
  constructor(readonly existingKind: string, readonly requestedKind: string) {
    super(`Outcome kind ${existingKind} cannot be changed to ${requestedKind}`)
    this.name = 'OutcomeKindMismatchError'
  }
}

export class OutcomeFixtureRequiredError extends Error {
  constructor() {
    super('A current, authorized Safe Form fixture is required for Signup.')
    this.name = 'OutcomeFixtureRequiredError'
  }
}

/** Rename only the customer-visible label; preserve the agreement and proof. */
export async function renameSiteOutcome(input: {
  site: SiteRecord
  outcomeId: string
  name: string
}): Promise<SiteOutcomeView | null> {
  const ownerFilter =
    input.site.kind === 'project'
      ? { projectId: input.site.projectId! }
      : { provisionalSiteId: input.site.provisionalSiteId! }
  return withOutcomeAuthority(input.site, async tx => {
    const outcome = await tx.siteOutcome.findFirst({
      where: { id: input.outcomeId, ...ownerFilter },
      select: { id: true },
    })
    if (!outcome) return null

    const updated = await tx.siteOutcome.update({
      where: { id: outcome.id },
      data: { name: input.name.trim(), inferenceSource: 'user' },
      include: {
        pages: outcomePageProjection,
        bindings: { where: { enabled: true }, select: { key: true, required: true, scope: true, mechanism: true, version: true, config: true } },
        assessments: { orderBy: [{ runRequest: { requestedAt: 'desc' } }, { assessedAt: 'desc' }], take: 1 },
        runSelections: { select: { runRequest: { select: outcomeRunRequestSelect } }, orderBy: { runRequest: { requestedAt: 'desc' } }, take: 1 },
      },
    })
    return toOutcomeView(updated)
  })
}

export async function setSiteOutcomeEnabled(input: {
  site: SiteRecord
  outcomeId: string
  enabled: boolean
}): Promise<SiteOutcomeDetailView | null> {
  if (!input.site.projectId) return null
  const projectId = input.site.projectId
  const found = await withOutcomeAuthority(input.site, async tx => {
    const outcome = await tx.siteOutcome.findFirst({ where: { id: input.outcomeId, projectId },
      select: { enabled: true, slug: true, kind: true, environment: true,
        bindings: { where: { enabled: true, required: true, mechanism: 'HTTP_AVAILABILITY' }, select: { id: true }, take: 1 } } })
    if (!outcome) return false
    if (outcome.enabled !== input.enabled) {
      if (input.enabled && outcome.slug !== 'page-loads' && outcome.kind === 'AVAILABILITY' &&
        outcome.environment === 'production' && outcome.bindings.length) await assertPageCheckCapacity(tx, projectId)
      await tx.siteOutcome.updateMany({ where: { id: input.outcomeId, projectId: input.site.projectId },
        data: { enabled: input.enabled, ...(!input.enabled ? { authorizationRevision: { increment: 1 } } : {}) } })
      if (!input.enabled) await fenceOutcomeBindingTasks(tx, input.site, input.outcomeId, 'OUTCOME_AUTHORIZATION_CHANGED')
    }
    return true
  })
  if (!found) return null
  return loadSiteOutcomeDetail(input.site, input.outcomeId)
}
