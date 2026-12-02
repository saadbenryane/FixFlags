/** Free tools index. Each tool checks one thing on one page; the full check covers the Site. */
export const FREE_TOOLS_PAGE = {
  label: 'Free tools',
  websiteChecker: {
    title: 'Free website checker.',
    body: 'Enter a public page you own or have permission to check. FixFlags will show what it can confirm before you sign up. Save your website to check more pages, get fix instructions and set up monitoring.',
    scope: 'What FixFlags checks',
    privacy: 'How we protect your results',
  },
  title: 'Small checks. No signup.',
  titleLines: ['Small checks.', 'No signup.'] as const,
  body: 'Each tool checks one thing on one page and answers in seconds. When you want the whole site tried like a visitor, run a full check.',
  seo: {
    title: 'Free website tools | FixFlags',
    description: 'Free single-page checks from FixFlags: link previews, broken links, and placeholder copy. No signup. Start a broader check when you’re ready.',
  },
  open: (name: string) => `Open ${name}`,
  tools: [
    { href: '/tools/meta-preview', name: 'Link preview checker', summary: 'See the image, title, and description people get when you share a page.' },
    { href: '/tools/broken-link-checker', name: 'Broken link checker', summary: 'See which links on a page open, return errors or need another look.' },
    { href: '/tools/placeholder-detector', name: 'Placeholder copy detector', summary: 'Find lorem ipsum, TODOs, and leftover template text before visitors do.' },
  ],
  fullCheck: {
    title: 'What the full check adds',
    body: 'Start with a useful preview from a public page. Save your website to check more pages and supported customer actions, get clear fix instructions and request a fresh check after you publish a change.',
  },
} as const
