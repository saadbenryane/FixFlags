import { isPaidOpenClient } from '@/lib/billing/paid-open'
import { OPEN_BETA_ACCESS } from '@/lib/billing/beta-policy'
/** Supporting pages, Terms and Help read the pricing owner's public beta policy from here. */
export const PUBLIC_OFFER = {
  manual: 'Save one website and verify fixes for free. Monitoring requires a paid plan.',
  setup: 'With a paid plan, turn on weekly monitoring in Overview or choose a schedule in Settings. Saving a website leaves monitoring off.',
  free: OPEN_BETA_ACCESS
    ? 'During open beta, check one website manually with no monthly check quota. Scheduled checks, uptime monitoring and email alerts require a paid plan.'
    : 'Free includes manual checks on one website. Monitoring requires a paid plan.',
  model: 'Paid plans are priced per account. The first monitoring offer covers one website.',
  paid: 'Paid monitoring adds scheduled website checks, uptime checks and email alerts.',
  availability: isPaidOpenClient() ? 'Subscribe to Pro in Billing. Turn on monitoring from your website overview.' : 'Paid plans are coming soon and open by waitlist only. Joining the waitlist does not add a website, start a subscription, or charge you.',
  noCharge: 'Free checks have no automatic charge. Pro renews monthly after you confirm payment. Cancel in Billing to stop renewal.',
  usage: OPEN_BETA_ACCESS
    ? 'This is a temporary beta offer. We will tell you before the beta offer changes.'
    : 'See Pricing for current plans and monitoring schedules.',
} as const
