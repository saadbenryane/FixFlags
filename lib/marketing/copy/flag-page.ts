/** Flag detail page. The page and device appear once, beside the back link. */
export const FLAG_PAGE_COPY = {
  devices: { mobile: 'on a phone', phone: 'on a phone', tablet: 'on a tablet', desktop: 'on desktop' } as Record<string, string>,
  where: (page: string, device: string | null) => device ? `${page} ${device}` : page,
  pages: (count: number) => `${count} pages`,
  viewAll: (count: number) => `See all ${count} pages`,
  observed: 'What happened',
  response: (path: string, status: number) => status === 200
    ? `${path} returned HTTP 200, but the page showed a missing-page message.`
    : `${path} returned HTTP ${status} (${status === 410 ? 'gone' : 'page not found'}).`,
  lastPassed: 'Last passed',
  deployed: 'Deployment reported',
  detected: 'Failure observed',
  checkGap: (ms: number) => {
    if (ms < 60_000) return 'Less than a minute between checks.'
    const minutes = Math.floor(ms / 60_000)
    const hours = Math.floor(minutes / 60)
    const days = Math.floor(hours / 24)
    const parts = [days && `${days}d`, hours % 24 && `${hours % 24}h`, minutes % 60 && `${minutes % 60}m`]
    return `${parts.filter(Boolean).join(' ')} between checks.`
  },
  deploymentContext: 'GitHub reported a deployment between checks. The timing alone can’t confirm what broke the link.',
  observationWindow: 'The link worked at the earlier check. We can’t tell exactly when or why it stopped working.',
  singleObservation: 'We saw the failure at this check. There’s no comparable earlier success to show when it started.',
  nextStep: 'Check the address. If it’s correct, restore the page or redirect the link.',
  expected: 'What should happen',
  reviewReleases: 'Review the deployment in Timeline',
  criteria: 'How to verify the fix',
  details: 'Technical details',
  foundBy: 'Found by',
  recorded: 'Flag recorded',
  elements: 'Elements',
  connectedTitle: 'Connected context',
  connectedBody: 'These numbers come from an account connected to this Site. They sit beside the Flag.',
  affects: 'Affects',
  rechecked: 'Rechecked',
  attemptSaved: 'Attempt recorded',
  timeNotRecorded: 'Time not recorded',
  lighthouse: (version: string) => `Lighthouse ${version}`,
} as const

/** "on a phone" for a recorded device word; a raw size such as 390x844 reads "at 390x844". */
export function flagDeviceLabel(viewport: string | null | undefined): string | null {
  const value = viewport?.trim()
  if (!value) return null
  return FLAG_PAGE_COPY.devices[value.toLowerCase()] ?? `at ${value}`
}
