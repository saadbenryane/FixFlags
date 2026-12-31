import type { EditorMarkName } from '@/lib/integrations/editor-catalog'
import { AI_CONNECTION_PATH } from './ai-connection'
import { PRODUCT_STORY } from './product-story'

/**
 * For AI builders: one hub and one page per tool. Each page leads with the copy-and-paste
 * handoff; coding agents also get a short pointer to MCP. Tool steps stay generic enough to
 * remain true as tools change.
 */
export type AiBuilderTool = {
  slug: string
  name: string
  mark: EditorMarkName | null
  kind: 'builder' | 'agent'
  summary: string
  where: string
  publish: string
  example: { flag: string; page: string; observed: string; expected: string }
  tip: string
}

const SHARED_STOP = 'Stop before submitting payment or placing an order.'

export const AI_BUILDER_TOOLS: readonly AiBuilderTool[] = [
  {
    slug: 'lovable', name: 'Lovable', mark: 'Lovable', kind: 'builder',
    summary: 'Lovable builds and previews your app as you chat. FixFlags checks the site you published.',
    where: 'Open your project in Lovable and paste the fix instructions into the chat.',
    publish: 'Review the change in the preview, then publish the update from Lovable.',
    example: { flag: 'Signup button leads to a blank page', page: '/signup', observed: 'Selecting Sign up opens a page with no form.', expected: 'The signup form appears and can be submitted.' },
    tip: 'Lovable can check your preview. FixFlags checks what your visitors get after you publish.',
  },
  {
    slug: 'bolt', name: 'Bolt', mark: 'Bolt', kind: 'builder',
    summary: 'Bolt writes and runs your app in the browser. FixFlags checks the site people actually visit.',
    where: 'Open your project in Bolt and paste the fix instructions into the chat.',
    publish: 'Check the change in Bolt, then publish the update.',
    example: { flag: 'Pricing page is not loading', page: '/pricing', observed: 'The pricing page returned 404.', expected: 'The pricing page opens with its plans.' },
    tip: 'Paste one Flag at a time so the change stays small and easy to review.',
  },
  {
    slug: 'v0', name: 'v0', mark: null, kind: 'builder',
    summary: 'v0 generates your interface and deploys it. FixFlags checks the deployed site on desktop and mobile.',
    where: 'Open your chat in v0 and paste the fix instructions as a new message.',
    publish: 'Review the new version, then deploy it from v0.',
    example: { flag: 'Menu button does nothing on mobile', page: '/', observed: 'On a phone, selecting the menu button does not open the navigation.', expected: 'The navigation opens and its links can be selected.' },
    tip: 'Mobile layout Flags include the screen size we checked, so v0 can reproduce the problem.',
  },
  {
    slug: 'replit', name: 'Replit', mark: 'Replit', kind: 'builder',
    summary: 'Replit Agent builds and hosts your app. FixFlags checks the published app from outside.',
    where: 'Open your app in Replit and paste the fix instructions into Agent.',
    publish: 'Test the change, then republish your app from Replit.',
    example: { flag: 'Book a demo button leads to an error page', page: '/', observed: 'Selecting Book a demo opens a page that says Internal Server Error.', expected: 'The booking page opens with its form.' },
    tip: 'After you republish, select Recheck in FixFlags to check the same page and action again.',
  },
  {
    slug: 'cursor', name: 'Cursor', mark: 'Cursor', kind: 'agent',
    summary: 'Cursor edits your code with an agent. FixFlags tells it exactly what broke on the live site.',
    where: 'Open your project in Cursor and paste the fix instructions into the Agent chat.',
    publish: 'Review the diff, then deploy the change the way you normally ship.',
    example: {
      flag: 'The checkout page references a script over HTTP', page: '/checkout',
      observed: 'The published HTTPS page declares http://assets.example.com/cart.js in its HTML.',
      expected: 'Confirm the script is available over HTTPS and update the reference. Keep the cart working.',
    },
    tip: 'Fix instructions name the page, the action and the expected result, so the agent can find the code path.',
  },
  {
    slug: 'claude-code', name: 'Claude Code', mark: 'Claude Code', kind: 'agent',
    summary: 'Claude Code works in your terminal and repository. FixFlags hands it a recorded failure from production.',
    where: 'Start Claude Code in your project folder and paste the fix instructions into the session.',
    publish: 'Review the change, then deploy it the way you normally ship.',
    example: { flag: 'Add to cart didn’t add the product', page: '/products/canvas-tote', observed: 'The Add to cart button responds, but the cart stays empty.', expected: 'The product appears in the cart and checkout opens.' },
    tip: 'Claude Code can test locally. FixFlags rechecks the live site after you deploy, so the agent never marks its own work.',
  },
]

export function getAiBuilderTool(slug: string) {
  return AI_BUILDER_TOOLS.find(tool => tool.slug === slug) ?? null
}

export function aiBuilderExamplePrompt(tool: AiBuilderTool) {
  const { example } = tool
  return [
    `Fix this FixFlags Flag: ${example.flag}.`,
    `Page: ${example.page}`,
    `What happened: ${example.observed}`,
    `What should happen: ${example.expected}`,
    'Find the cause, make the smallest change that fixes it, and explain what you changed.',
    SHARED_STOP,
  ].join('\n')
}

const securityScope = 'The free preview checks HTTPS, certificates and insecure resource links in the page HTML. It can’t verify account permissions or database access.'

export const AI_BUILDERS_PAGE = {
  securityScope,
  label: 'For AI builders',
  sample: 'Try the interactive sample',
  title: 'Built with AI? Check the security basics.',
  titleLines: ['Built with AI?', 'Check the security basics.'] as const,
  body: 'A browser warning can stop visitors before they sign up. Check your published page and take the fix back to your builder.',
  tools: { label: 'Your tool', lines: ['Pick your tool.', 'Get the fix shaped for it.'] as const },
  kinds: { builder: 'App builder', agent: 'Coding agent' },
  open: (name: string) => `FixFlags for ${name}`,
  loopHeader: { label: 'The loop', lines: ['Four steps.', 'The same in every tool.'] as const },
  loop: [
    { label: PRODUCT_STORY.loop[0], title: 'Check the live site', body: 'Enter your published URL for a free preview. Save your website to keep the evidence and run broader checks.' },
    { label: PRODUCT_STORY.loop[1], title: 'See what’s broken', body: 'Each Flag shows the page, what happened, what should happen, and the evidence.' },
    { label: PRODUCT_STORY.loop[2], title: 'Share the fix instructions', body: 'Copy the fix instructions into the tool you build with. Review the change and publish.' },
    { label: PRODUCT_STORY.loop[3], title: 'Prove it worked', body: 'Select Recheck. FixFlags checks the same page and action on the live site.' },
  ],
  why: {
    label: 'Independent', lines: ['After you publish,', 'check what changed.'] as const,
    body: 'Your preview can work while the published page still has a problem. After you deploy, recheck the live page in FixFlags and compare the evidence.',
  },
  tool: {
    back: 'All AI tools',
    label: (name: string) => `FixFlags for ${name}`,
    title: (name: string) => `Built with ${name}? Check the live site.`,
    titleLines: (name: string) => [`Built with ${name}?`, 'Check the live site.'] as const,
    stepsTitle: 'How it works',
    steps: (tool: AiBuilderTool) => [
      { title: 'Check your live site', body: 'Paste your published URL into FixFlags for a free preview.' },
      { title: 'Open a Flag and copy the fix', body: 'Save the check to see the full report. Open a Flag, review the evidence and copy the fix instructions.' },
      { title: `Paste it into ${tool.name}`, body: tool.where },
      { title: 'Publish, then prove it', body: `${tool.publish} Then select Recheck in FixFlags to check the same page and action again.` },
    ],
    exampleTitle: 'Example fix instructions',
    exampleNote: 'Sample Flag. Your instructions come from your own check.',
    copy: 'Copy example',
    copied: 'Example copied.',
    tipTitle: 'Tip',
    /** Coding agents can skip the copy and paste. */
    mcp: {
      title: 'Or connect over MCP',
      body: (name: string) => `${name} can also connect to FixFlags over MCP. It reads your Flags directly and asks FixFlags to recheck after you deploy.`,
      action: 'Connect with MCP',
      href: AI_CONNECTION_PATH,
    },
    cta: 'Check your website',
    other: 'Other tools',
  },
  seo: {
    title: 'Website security basics for AI builders | FixFlags',
    description: 'Check your AI-built website for HTTPS certificate problems and insecure resource links. Get fix instructions and recheck after publishing.',
    tool: (name: string) => ({
      title: `FixFlags for ${name} | Check your live site and hand ${name} the fix`,
      description: `Check your ${name} site for HTTPS certificate problems and insecure resource links. Bring the fix back to ${name} and recheck the published page.`,
    }),
  },
} as const
