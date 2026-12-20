import { escapeEmailHtml } from '@/lib/email/layout'
import { emailContent } from '@/lib/email/content'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { headers } from 'next/headers'
import { resend } from '@/lib/email/client'
import { WAITLIST_EMAILS } from '@/lib/email/templates'
import { BRAND, SITE_URL } from '@/lib/marketing/copy-barrel'
import { apiError, handleRouteError } from '@/lib/api/errors'
import { BRAND_HEX } from '@/lib/design/brand-spec'
import { enforceRateLimit, requestClientId } from '@/lib/security/rate-limit'
import { auth } from '@/lib/auth'
import * as waitlist from '@/lib/billing/waitlist'
import { TIER_PERCENT, type DiscountTier } from '@/lib/billing/discount-tiers'
import { logger } from '@/lib/logger'
import { recordSiteLifecycleEvent } from '@/lib/analytics/site-events'
import { PLANNED_PAID_PRICING } from '@/lib/billing/beta-policy'

async function recordInterest(id: string | undefined, plan: 'BUILDER' | 'TEAM' | 'AGENCY', userId?: string) {
  if (!id) return
  await recordSiteLifecycleEvent({
    name: 'waitlist_interest_recorded', idempotencyKey: `beta-waitlist:${id}:${plan}`,
    userId, properties: { plan, plannedPrice: PLANNED_PAID_PRICING[plan].price, period: 'account/month', offer: 'open-beta-v1' },
  }).catch(() => undefined)
}

const FROM_EMAIL =
  process.env.RESEND_FROM_EMAIL ?? `${BRAND.name} <hello@fixflags.com>`
const ADMIN_EMAIL = process.env.ADMIN_NOTIFICATION_EMAIL

const schema = z.object({
  email: z.string().email().optional(),
  plan: z.enum(['BUILDER', 'TEAM']),
  action: z.literal('link').optional(),
  name: z.string().max(100).optional(),
  source: z.string().max(64).optional(),
  campaign: z.string().max(100).optional(),
  /** One-time invite code from /waitlist/<plan>?code=...; redeeming grants access. */
  code: z.string().min(1).max(64).optional(),
})

function tierAdminLabel(tier: number | null): string {
  if (tier === 1 || tier === 2) {
    return `Tier ${tier} (${TIER_PERCENT[tier]}% off)`
  }
  return 'No tier (list price)'
}

function batchAdminLabel(batch: number | null): string {
  return batch == null ? 'Unassigned' : `Batch ${batch}`
}

// The join has committed. A delivery error must not prompt another submission.
async function confirmJoin(to: string, planLabel: string) {
  if (!resend) return
  const message = WAITLIST_EMAILS.joined(planLabel)
  try {
    const result = await resend.emails.send({
      from: FROM_EMAIL, to, subject: message.subject, ...emailContent(message.html()),
    })
    if (result.error) logger.warn('Waitlist confirmation rejected by provider')
  } catch {
    logger.warn('Waitlist confirmation delivery failed')
  }
}

/** Best-effort admin notification; never blocks the join. */
async function notifyAdmin(html: string): Promise<void> {
  if (!ADMIN_EMAIL || !resend) return
  try {
    await resend.emails.send({
      from: FROM_EMAIL,
      to: ADMIN_EMAIL,
      subject: `[${BRAND.name}] Waitlist: new join`,
      html,
    })
  } catch (error) {
    logger.warn('Could not send waitlist admin notification', error)
  }
}

export async function POST(req: NextRequest) {
  try {
    await enforceRateLimit({
      scope: 'waitlist_join',
      identifier: requestClientId(req.headers),
      limit: 5,
      windowSeconds: 60,
    })

    const session = await auth.api.getSession({ headers: await headers() })

    const body = await req.json().catch(() => ({}))
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return apiError('Select a valid plan', 400, { code: 'INVALID_PLAN' })
    }

    const { plan, source, campaign, code } = parsed.data
    if (parsed.data.action === 'link') {
      if (!session?.user?.id) return apiError('Sign in to link early access', 401)
      if (plan !== 'BUILDER' || code || parsed.data.email) return apiError('Invalid early access request', 400)
      if (!await waitlist.linkProAccess(session.user.id)) return apiError('Refresh Billing to check your early access.', 409)
      return NextResponse.json({ ok: true, mode: 'linked' })
    }
    const offer = plan === 'TEAM' && source === 'waitlist-agency' && !code ? 'AGENCY' : plan
    const planLabel = offer === 'AGENCY' ? 'Agency' : plan === 'TEAM' ? 'Team' : 'Pro'

    // One-time invite redeem (signed-in or email-only). Grants immediate access.
    if (code) {
      const sessionEmail = session?.user?.email
      const redeemEmail = sessionEmail || parsed.data.email?.trim()
      const redeemed = await waitlist.redeemInvite({
        code,
        plan,
        userId: session?.user?.id,
        email: redeemEmail,
      })
      if (!redeemed.ok) {
        const message: Record<waitlist.RedeemInviteFailure, string> = {
          NOT_FOUND: 'This invite link is not valid. Join the waitlist to hold your spot.',
          PLAN_MISMATCH:
            'This invite link is for the other plan. Open the invite for the plan you chose.',
          REVOKED: 'This invite link has been revoked. Join the waitlist to hold your spot.',
          ALREADY_REDEEMED:
            'This invite link has already been used. Checkout may already be open for you.',
          EMAIL_REQUIRED: 'Sign in with the invited account to accept this invitation.',
          ACCOUNT_MISMATCH: 'Sign in with the verified account that received this invitation.',
        }
        return apiError(message[redeemed.reason], 400, {
          code: 'INVITE_REDEEM_FAILED',
        })
      }

      const to = redeemEmail
      await notifyAdmin(`
        <p><strong>${escapeEmailHtml(to ?? 'unknown')}</strong> redeemed an invite for <strong>${planLabel}</strong>.</p>
        <p>Batch: ${batchAdminLabel(redeemed.batch)}. Access granted.</p>
        <p style="font-size: 13px; color: ${BRAND_HEX.mutedForeground};">
          <a href="${SITE_URL}/admin/waitlist">Open waitlist admin</a>
        </p>
      `)
      return NextResponse.json({ ok: true, mode: 'redeemed', account: redeemed.mode === 'entry' })
    }

    // Email-only pre-account capture: no session, email required.
    if (!session?.user?.id || !session.user.email) {
      const email = parsed.data.email?.trim()
      if (!email) {
        return apiError('Sign in to join the waitlist', 401, {
          code: 'UNAUTHORIZED',
          action: 'sign_in',
        })
      }
      const lead = await waitlist.upsertWaitlistLead({ email, plan, source, campaign })
      await recordInterest(lead?.id, offer)
      await confirmJoin(email, planLabel)
      await notifyAdmin(`
        <p><strong>${escapeEmailHtml(email)}</strong> joined the <strong>${planLabel}</strong> waitlist (email only, pre-account).</p>
        ${source ? `<p>Source: ${escapeEmailHtml(source)}</p>` : ''}
        ${campaign ? `<p>Campaign: ${escapeEmailHtml(campaign)}</p>` : ''}
        <p>Email-only interest recorded.</p>
        <p style="font-size: 13px; color: ${BRAND_HEX.mutedForeground};">
          <a href="${SITE_URL}/admin/waitlist">Open waitlist admin</a>
        </p>
      `)
      return NextResponse.json({ ok: true, mode: 'lead', email })
    }

    const capturedEmail = parsed.data.email?.trim() || session.user.email

    const entry = await waitlist.upsertPaidPlanWaitlistEntry({
      userId: session.user.id,
      plan,
      email: capturedEmail,
      source,
      campaign,
    })
    await recordInterest(entry.id, offer, session.user.id)
    await confirmJoin(capturedEmail, planLabel)

    await notifyAdmin(`
      <p><strong>${escapeEmailHtml(capturedEmail)}</strong> joined the <strong>${planLabel}</strong> waitlist.</p>
      ${source ? `<p>Source: ${escapeEmailHtml(source)}</p>` : ''}
      ${campaign ? `<p>Campaign: ${escapeEmailHtml(campaign)}</p>` : ''}
      <p>Discount tier: ${tierAdminLabel(entry.discountTier as DiscountTier | null)}</p>
      <p>Batch: ${batchAdminLabel(entry.batch)}</p>
      <p style="font-size: 13px; color: ${BRAND_HEX.mutedForeground};">
        <a href="${SITE_URL}/admin/waitlist">Open waitlist admin</a>
      </p>
    `)

    return NextResponse.json({ ok: true })
  } catch (error) {
    return handleRouteError(error, 'Could not join the waitlist')
  }
}
