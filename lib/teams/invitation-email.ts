import { resend } from '@/lib/email/client'
import { FROM_EMAIL } from '@/lib/email/from'
import { emailContent } from '@/lib/email/content'
import { emailButtonStyle, emailLayout, escapeEmailHtml } from '@/lib/email/layout'
import { isReservedEmailRecipient } from '@/lib/email/recipient'
import { notificationRecipientAllowed } from '@/lib/email/delivery-events'
import { sendNotificationEmail } from '@/lib/email/notification-delivery'
import { getAppUrl } from '@/lib/get-app-url'
import { TEAM_INVITE_EMAIL, TEAM_ROLE_LABELS } from '@/lib/marketing/copy/teams'
import { hashInvitationToken, recordInvitationEmail, type CreatedInvitation } from './service'

export function invitationUrl(token: string) {
  return `${getAppUrl().replace(/\/$/, '')}/join/${token}`
}

export function invitationEmailMessage(invitation: CreatedInvitation) {
  const role = TEAM_ROLE_LABELS[invitation.role]
  const url = invitationUrl(invitation.token)
  const html = emailLayout(`
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;">${escapeEmailHtml(TEAM_INVITE_EMAIL.heading(invitation.teamName))}</h1>
<p style="margin:0 0 24px;">${escapeEmailHtml(TEAM_INVITE_EMAIL.body(invitation.inviterName, invitation.teamName, role))}</p>
<p style="margin:0 0 24px;"><a href="${escapeEmailHtml(url)}" style="${emailButtonStyle}">${escapeEmailHtml(TEAM_INVITE_EMAIL.cta)}</a></p>
<p style="margin:0;font-size:13px;">${escapeEmailHtml(TEAM_INVITE_EMAIL.expiry)}</p>`,
  { preview: TEAM_INVITE_EMAIL.heading(invitation.teamName) })
  return { from: FROM_EMAIL, to: invitation.email, subject: TEAM_INVITE_EMAIL.subject(invitation.inviterName, invitation.teamName),
    ...emailContent(html), tags: [{ name: 'type', value: 'team_invitation' }] }
}

/**
 * Send the invitation once. Delivery is best effort: the invitation stays valid
 * and the inviter receives the link to share when email cannot be sent.
 */
export async function sendTeamInvitationEmail(invitation: CreatedInvitation): Promise<{ sent: boolean; reason?: string }> {
  const tokenHash = hashInvitationToken(invitation.token)
  const refuse = async (reason: string) => {
    await recordInvitationEmail(invitation.invitationId, tokenHash, { error: reason })
    return { sent: false, reason }
  }
  if (!resend) return refuse('Email delivery is not configured')
  if (isReservedEmailRecipient(invitation.email)) return refuse('Reserved recipient domain')
  if (!await notificationRecipientAllowed(invitation.email)) return refuse('Recipient suppressed')
  try {
    // The token hash changes on every re-invite, so each link gets its own provider key.
    const providerId = await sendNotificationEmail(resend, invitationEmailMessage(invitation),
      `fixflags-team-invite-${invitation.invitationId}-${tokenHash.slice(0, 16)}`)
    await recordInvitationEmail(invitation.invitationId, tokenHash, { providerId })
    return { sent: true }
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'Email delivery unavailable')
  }
}
