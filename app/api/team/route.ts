import { z } from 'zod'
import { apiError } from '@/lib/api/errors'
import { TEAM_ERRORS } from '@/lib/marketing/copy/teams'
import { ensureOwnedTeam, loadTeamSettings, renameTeam } from '@/lib/teams/service'
import { teamJson, teamRouteError, teamSessionUserId, teamSignIn } from '@/lib/teams/http'

/** Team settings for the signed-in account: its own team and teams it belongs to. */
export async function GET() {
  try {
    const userId = await teamSessionUserId()
    if (!userId) return teamSignIn()
    return teamJson(await loadTeamSettings(userId))
  } catch (error) {
    return teamRouteError(error)
  }
}

const renameSchema = z.object({ teamId: z.string().min(1).max(64).optional(), name: z.string() }).strict()

/** Rename a team. Without a teamId this names (and creates) the viewer's own team. */
export async function PATCH(request: Request) {
  try {
    const userId = await teamSessionUserId()
    if (!userId) return teamSignIn()
    const body = renameSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return apiError(TEAM_ERRORS.invalidName, 400)
    const teamId = body.data.teamId ?? (await ensureOwnedTeam(userId)).id
    return teamJson({ team: await renameTeam({ teamId, actorUserId: userId, name: body.data.name }) })
  } catch (error) {
    return teamRouteError(error)
  }
}
