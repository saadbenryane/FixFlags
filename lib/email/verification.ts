import { createHash } from 'node:crypto'
import { resend } from './client'
import { FROM_EMAIL } from './from'
import { emailButtonStyle, emailLayout, escapeEmailHtml } from './layout'
import { sendNotificationEmail } from './notification-delivery'
import { recordEmailAcceptance } from './delivery-events'
import { NOTIFICATION_EMAIL_COPY } from '@/lib/marketing/copy/notification-emails'
import { logger } from '@/lib/logger'

export async function sendVerificationEmail({ user, url }: { user: { id: string; email: string }; url: string }) {
  const copy = NOTIFICATION_EMAIL_COPY.verification
  const firstAttemptAt = new Date()
  let providerId: string
  try {
    if (!resend) throw new Error('Email client unavailable')
    // A repeated delivery of the same link has the same key. Keep the token
    // and destination out of the delivery ledger and diagnostic messages.
    const key = 'verification-' + createHash('sha256').update(url).digest('hex')
    providerId = await sendNotificationEmail(resend, {
      from: FROM_EMAIL, to: user.email, subject: copy.subject,
      html: emailLayout(`<p>${copy.body}</p><p><a href="${escapeEmailHtml(url)}" style="${emailButtonStyle}">${copy.action}</a></p>`),
      text: `${copy.body}\n\n${copy.action}: ${url}`,
    }, key)
  } catch {
    throw new Error('Verification email acceptance was not confirmed')
  }

  try {
    await recordEmailAcceptance({ providerId, userId: user.id, email: user.email, channel: 'verification',
      sourceId: user.id, acceptedAt: new Date(), firstAttemptAt })
  } catch {
    // The provider already accepted the message. Reporting a send failure
    // here would prompt a duplicate request for a link that may arrive.
    logger.error('Verification email acceptance could not be recorded', { providerId })
  }
}
