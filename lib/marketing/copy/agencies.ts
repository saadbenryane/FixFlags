/**
 * For agencies: what works for client sites today. Shared client workspaces and
 * multi-website plans are not shipped, so the page says so once and links the waitlist.
 */
export const AGENCIES_PAGE = {
  label: 'For agencies',
  title: 'Look after every client website. Without the busywork.',
  body: 'Use observable evidence to look after client websites. Hand off clear fixes, verify what changed and keep the sites you manage under scheduled care as multi-site plans open.',
  seo: {
    title: 'Website checks for agencies and freelancers | FixFlags',
    description: 'Check client websites without installing anything, hand off fix instructions and confirm published fixes with a fresh check. See beta access and planned multi-site care.',
  },
  stepsTitle: 'How agencies use it today',
  steps: [
    { title: 'Check without touching the site', body: 'Paste the client’s URL. FixFlags opens the live site in a real browser and tries its pages and main actions. No tag, plugin, or client access is needed for public pages.' },
    { title: 'Hand off the fix', body: 'Each Flag has its evidence and fix instructions. Send them to the person who maintains the site, or use them in the tool where you make changes.' },
    { title: 'Confirm the fix', body: 'After the fix is published, Recheck runs the same check on the same page. When it passes, the Flag shows a Verified receipt: the page, when the problem was found, and when the fix was confirmed.' },
    { title: 'Catch the next break', body: 'Save the Site to keep watching it. Add one request to the deploy pipeline to check after every release, and get an email when a fixed problem comes back.' },
  ],
  example: {
    title: 'A release leaves a client’s pricing page unavailable',
    body: 'A check records the affected page and the server response. The person maintaining the site can reproduce the issue from that evidence. After the fix goes live, request a recheck and share the new result with the client.',
  },
  questionsTitle: 'Agency questions',
  questions: [
    { question: 'Can I save more than one client website?', answer: 'Open beta covers one saved website per account. Multi-site plans are on the paid waitlist.' },
    { question: 'Can I send white-label reports?', answer: 'You can hand off fix instructions and evidence from your checks. Client reporting is planned. White-label reporting is unavailable.' },
  ],
  limits: {
    title: 'Beta access and multi-site plans',
    body: 'During the open beta each account saves one website. Plans for more websites are coming soon, and shared client workspaces are not available yet. Only check websites you have permission to test.',
    action: 'Join the waitlist',
    href: '/waitlist/agency',
  },
} as const
