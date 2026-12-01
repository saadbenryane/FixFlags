import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { executeSiteCommand } from '@/lib/sites/application/commands'
import { CONFIRMABLE_OUTCOME_KINDS } from '@/lib/sites/outcome-kinds'
import { requireSiteAccess } from '@/lib/sites/request-access'
import { createSiteOutcome, OutcomeFixtureRequiredError } from '@/lib/sites/outcomes'
import { handleRouteError, apiError } from '@/lib/api/errors'
import { watchRecordedPage } from '@/lib/sites/application/outcome-commands'

const schema = z.union([
  z.object({ action: z.literal('watch-recorded-page'), auditId: z.string().min(1).max(128), pageUrl: z.string().url().max(2048) }),
  z.object({ action: z.literal('create'), kind: z.enum(['AVAILABILITY', 'SIGNUP']), targetUrl: z.string().url().max(2048), fixtureId: z.string().min(1).optional() }),
  z.object({ watchPage: z.literal(true) }),
  z.object({
    action: z.literal('rename'),
    outcomeId: z.string().min(1),
    name: z.string().trim().min(1).max(120),
  }),
  z.object({
    outcomeId: z.string().min(1),
    confirmed: z.boolean(),
    name: z.string().max(120).optional(),
    kind: z.enum(CONFIRMABLE_OUTCOME_KINDS).optional(),
    fixtureId: z.string().min(1).optional(),
  }),
])

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ siteId: string }> }
) {
  try {
    const { siteId } = await context.params
    const access = await requireSiteAccess(siteId)
    if (!access.ok) return apiError(access.message, access.status)

    const body = schema.safeParse(await req.json().catch(() => ({})))
    if (!body.success) return apiError('Invalid outcome update', 400)

    if ('action' in body.data && body.data.action === 'create') {
      if (access.decision.role !== 'owner') return apiError('Sign in and claim this Site first.', 403)
      try {
        const outcome = await createSiteOutcome({ site: access.decision.site, ...body.data })
        return NextResponse.json({ ok: true, outcome })
      } catch (error) {
        if (error instanceof OutcomeFixtureRequiredError) return apiError(error.message, 400, { code: 'OUTCOME_FIXTURE_REQUIRED' })
        throw error
      }
    }

    if (access.decision.role !== 'owner') return apiError('Sign in and claim this Site first.', 403)
    const userId = access.decision.site.userId
    if (!userId) return apiError('Sign in and claim this Site first.', 403)

    if ('action' in body.data && body.data.action === 'watch-recorded-page') {
      const { auditId, pageUrl } = body.data
      const outcome = await watchRecordedPage({ site: access.decision.site, auditId, pageUrl })
      if (!outcome) return apiError('Site not found', 404)
      return NextResponse.json({ ok: true, outcome }, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    const result = await executeSiteCommand(
      'watchPage' in body.data
        ? { type: 'CONFIRM_PAGE_AVAILABILITY', siteId: access.decision.site.siteId, userId }
        : 'action' in body.data
          ? {
              type: 'RENAME_OUTCOME',
              userId,
              siteId: access.decision.site.siteId,
              outcomeId: body.data.outcomeId,
              name: body.data.name,
            }
        : {
            type: 'CONFIRM_OUTCOME',
            userId,
            siteId: access.decision.site.siteId,
            outcomeId: body.data.outcomeId,
            confirmed: body.data.confirmed,
            name: body.data.name,
            kind: body.data.kind,
            fixtureId: body.data.fixtureId,
          },
    )
    if (!result.ok) {
      // A refused confirmation is a client mistake, not a missing Outcome, and
      // the customer needs the reason rather than "not found".
      if (
        result.code === 'OUTCOME_KIND_REQUIRED'
        || result.code === 'OUTCOME_KIND_UNWATCHABLE'
        || result.code === 'OUTCOME_KIND_MISMATCH'
        || result.code === 'OUTCOME_FIXTURE_REQUIRED'
      ) {
        return apiError(result.error, 400, { code: result.code })
      }
      return apiError(result.error, 404)
    }
    return NextResponse.json(result)
  } catch (error) {
    return handleRouteError(error)
  }
}
