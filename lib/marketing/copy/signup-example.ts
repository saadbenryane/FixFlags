/** The same illustrative incident follows a visitor into the dashboard. */
export const SIGNUP_EXAMPLE = {
  label: 'Example website check',
  site: 'summit.example/pricing',
  name: 'Summit',
  button: 'Get started',
  sample: 'Example',
  date: '14 Sep · UTC',
  timeline: 'Explore the example timeline',
  events: [
    { id: 'passed', label: 'Working', time: '09:15' },
    { id: 'release', label: 'Deployed', time: '10:22' },
    { id: 'failed', label: 'Flagged', time: '10:30' },
    { id: 'verified', label: 'Verified', time: '10:47' },
  ],
  passed: {
    badge: '200 · Page opened', title: 'The signup link worked',
    body: '“Get started” opened /signup at the last successful check.',
    next: 'See change',
  },
  release: {
    badge: 'GitHub · 7ad2c9e', title: 'GitHub reported a deployment',
    body: 'Deployed 8 minutes before the failed check. The cause is still unknown.',
    next: 'See issue',
  },
  failed: {
    badge: '404 · Page not found', title: 'The signup link is broken',
    body: '“Get started” led to /signup. Visitors couldn’t reach the signup page.',
    next: 'See the fix',
  },
  fix: {
    badge: '/signup', title: 'Restore the signup page',
    body: 'Restore the page at /signup. Publish it, then recheck “Get started” on the pricing page.',
    next: 'See recheck',
  },
  verified: {
    badge: '200 · Page opened', title: 'The link works again',
    body: '“Get started” opened /signup again. Signup itself wasn’t tested.',
    next: 'Replay',
  },
} as const
