import { z } from 'zod'
import { apiError } from '@/lib/api/errors'
import { TEAM_ERRORS } from '@/lib/marketing/copy/teams'
import { changeMemberRole, removeMembership, teamRoleSchema } from '@/lib/teams/service'
import { teamJson, teamRouteError, teamSessionUserId, teamSignIn } from '@/lib/teams/http'

const roleSchema = z.object({ role: teamRoleSchema }).strict()

export async function PATCH(request: Request, context: { params: Promise<{ membershipId: string }> }) {
  try {
    const userId = await teamSessionUserId()
    if (!userId) return teamSignIn()
    const body = roleSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return apiError(TEAM_ERRORS.invalidRole, 400)
    return teamJson({ membership: await changeMemberRole({ actorUserId: userId,
      membershipId: (await context.params).membershipId, role: body.data.role }) })
  } catch (error) {
    return teamRouteError(error)
  }
}

/** Remove a person (owner or admin), or leave the team when it is your own membership. */
export async function DELETE(_request: Request, context: { params: Promise<{ membershipId: string }> }) {
  try {
    const userId = await teamSessionUserId()
    if (!userId) return teamSignIn()
    return teamJson(await removeMembership({ actorUserId: userId, membershipId: (await context.params).membershipId }))
  } catch (error) {
    return teamRouteError(error)
  }
}
