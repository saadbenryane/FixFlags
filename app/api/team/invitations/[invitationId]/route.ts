import { revokeInvitation } from '@/lib/teams/service'
import { teamJson, teamRouteError, teamSessionUserId, teamSignIn } from '@/lib/teams/http'

/** Cancel a pending invitation. Its link stops working immediately. */
export async function DELETE(_request: Request, context: { params: Promise<{ invitationId: string }> }) {
  try {
    const userId = await teamSessionUserId()
    if (!userId) return teamSignIn()
    await revokeInvitation({ actorUserId: userId, invitationId: (await context.params).invitationId })
    return teamJson({ ok: true })
  } catch (error) {
    return teamRouteError(error)
  }
}
