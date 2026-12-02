import { z } from 'zod'
import { apiError } from '@/lib/api/errors'
import { TEAM_JOIN } from '@/lib/marketing/copy/teams'
import { enforceRateLimit, requestClientId } from '@/lib/security/rate-limit'
import { acceptInvitation, declineInvitation } from '@/lib/teams/service'
import { teamJson, teamRouteError, teamSessionUserId, teamSignIn } from '@/lib/teams/http'

// The token travels in the body, not the URL, so it stays out of request logs.
const joinSchema = z.object({ token: z.string().min(1).max(128), action: z.enum(['accept', 'decline']) }).strict()

export async function POST(request: Request) {
  try {
    const body = joinSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return apiError(TEAM_JOIN.failed, 400)
    await enforceRateLimit({ scope: 'team-join', identifier: requestClientId(request.headers), limit: 60, windowSeconds: 600, onRedisDown: 'reject' })
    if (body.data.action === 'decline') {
      await declineInvitation({ token: body.data.token })
      return teamJson({ ok: true, declined: true })
    }
    const userId = await teamSessionUserId()
    if (!userId) return teamSignIn()
    return teamJson({ ok: true, ...(await acceptInvitation({ token: body.data.token, userId })) })
  } catch (error) {
    return teamRouteError(error)
  }
}
