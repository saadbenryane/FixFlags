import { z } from 'zod'
import { apiError } from '@/lib/api/errors'
import { TEAM_ERRORS } from '@/lib/marketing/copy/teams'
import { enforceRateLimit } from '@/lib/security/rate-limit'
import { inviteToTeam, teamRoleSchema } from '@/lib/teams/service'
import { invitationUrl, sendTeamInvitationEmail } from '@/lib/teams/invitation-email'
import { teamJson, teamRouteError, teamSessionUserId, teamSignIn } from '@/lib/teams/http'

const inviteSchema = z.object({
  teamId: z.string().min(1).max(64).optional(),
  email: z.string().max(320),
  role: teamRoleSchema.default('MEMBER'),
}).strict()

/**
 * Invite someone to a team the viewer owns or administers. The link is returned
 * once so the inviter can share it when email is unavailable; acceptance still
 * requires the invited, verified address.
 */
export async function POST(request: Request) {
  try {
    const userId = await teamSessionUserId()
    if (!userId) return teamSignIn()
    const body = inviteSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return apiError(TEAM_ERRORS.invalidEmail, 400)
    // Invitations send email to arbitrary addresses, so a counter outage refuses them.
    await enforceRateLimit({ scope: 'team-invite', identifier: userId, limit: 30, windowSeconds: 3600, onRedisDown: 'reject' })
    const invitation = await inviteToTeam({ actorUserId: userId, teamId: body.data.teamId, email: body.data.email, role: body.data.role })
    const delivery = await sendTeamInvitationEmail(invitation)
    return teamJson({
      invitation: { invitationId: invitation.invitationId, teamId: invitation.teamId, email: invitation.email,
        role: invitation.role, expiresAt: invitation.expiresAt.toISOString() },
      emailSent: delivery.sent,
      link: invitationUrl(invitation.token),
    }, 201)
  } catch (error) {
    return teamRouteError(error)
  }
}
