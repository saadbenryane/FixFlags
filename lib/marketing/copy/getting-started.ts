import { SIGNUP_EXAMPLE as example } from './signup-example'
import { PRO_MONITORING as pro } from './pro-monitoring'

export const GETTING_STARTED = {
  title: 'How to use FixFlags',
  example: 'Example · signup link',
  button: example.button,
  stepsLabel: 'Explore a repair',
  steps: [
    { label: 'Flag', title: example.failed.title, description: '“Get started” opens a missing page. Visitors can’t reach signup from this button.',
      result: example.failed.badge, time: example.events[2].time, next: example.failed.next },
    { label: 'Fix', title: example.fix.title, description: 'Ask your developer or AI builder to restore /signup. Publish the page and recheck the same link.',
      result: example.fix.badge, time: null, next: example.fix.next },
    { label: 'Verify', title: example.verified.title, description: 'The link opened /signup on recheck. Complete a test signup to verify the rest of the journey.',
      result: example.verified.badge, time: example.events[3].time, next: example.verified.next },
  ],
  try: 'Try my page',
  free: 'Free during beta · One website',
  manual: 'Check on demand, save results and verify fixes.',
  compare: 'Compare plans',
  pro: pro.priceLine,
  auto: 'Get an email when a weekly or deployment check finds a problem.',
  paid: 'Automatic checks',
  paidBody: 'Choose what to check, set the schedule and review where alerts go.',
  settings: 'Review settings',
  plan: 'Your plan',
  openFlag: 'Open the priority Flag',
} as const
