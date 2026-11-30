import { PRODUCT_STORY } from './product-story'

/**
 * Compare: what each kind of tool needs from you and what it can prove.
 * Vendor facts come from each vendor's own pages, checked on `checkedOn`.
 * Re-check every vendor line before changing it; prices and claims move.
 */
export const COMPARE_PAGE = {
  label: 'Compare',
  title: 'Where FixFlags fits.',
  body: 'Choose a tool based on the question you need to answer, from whether a page loads to whether customers can take the next step.',
  checkedOn: 'Vendor details checked on November 30, 2026, against each vendor’s own pages.',
  seo: {
    title: 'Compare website care, SEO, uptime and browser testing tools | FixFlags',
    description: 'Compare FixFlags with search platforms, performance diagnostics, uptime monitoring, scripted browser checks and real user analytics.',
  },
  fixflags: {
    title: 'FixFlags in one line',
    body: `${PRODUCT_STORY.description} No install, no scripts, no visitors needed.`,
  },
  entries: [
    {
      id: 'semrush',
      name: 'Semrush Site Audit',
      theyDo: 'Semrush crawls a site for technical SEO issues and can inspect accessibility for AI search crawlers.',
      difference: 'FixFlags brings public search signals together with evidence about customer actions and scheduled site care.',
      choose: 'Choose a dedicated SEO platform when you need deep crawl analysis and related keyword or competitive research.',
      source: { label: 'Semrush Site Audit', href: 'https://www.semrush.com/features/site-audit/' },
    },
    {
      id: 'contentsquare',
      name: 'Contentsquare',
      theyDo: 'Contentsquare brings customer experience data together through session replay, journeys, funnels and conversion analysis.',
      difference: 'FixFlags checks what it can reproduce on your site independently. You can get useful evidence before the first real customer session.',
      choose: 'Choose experience analytics when you need to measure where actual visitors drop off or how they use a page.',
      source: { label: 'Contentsquare platform', href: 'https://contentsquare.com/platform/' },
    },
    {
      id: 'elu',
      name: 'Elu',
      theyDo: 'Elu watches real user behavior to surface bugs and friction, and gives product teams a path to the fix. Its website offers a CLI and a product demo.',
      difference: 'FixFlags does not wait for visitors to struggle. It tries the live site itself, so it works on launch day and on sites with little traffic, and you can request an independent recheck of a supported fix.',
      choose: 'Choose Elu when you have steady traffic and want to learn from real sessions.',
      source: { label: 'elu.dev', href: 'https://elu.dev/' },
    },
    {
      id: 'lighthouse',
      name: 'Lighthouse and PageSpeed Insights',
      theyDo: 'Lighthouse audits a single page load in a lab browser. PageSpeed Insights adds field data from real Chrome users. Both are free and excellent for speed and best practices.',
      difference: 'They measure how a page loads. Trying an action such as adding to cart means scripting it yourself, and neither tracks a problem from found to fixed. FixFlags uses PageSpeed Insights for its speed results and adds journeys, fix instructions, and recorded rechecks.',
      choose: 'Use them for a quick speed read on one page.',
      source: { label: 'developers.google.com', href: 'https://developers.google.com/speed/docs/insights/v5/about' },
    },
    {
      id: 'uptime',
      name: 'uptime monitors',
      theyDo: 'UptimeRobot checks endpoints on a schedule and can use HTTP response codes or expected keywords to detect a problem.',
      difference: 'A page can answer and still have a cart that does nothing. FixFlags includes public uptime probes every ten minutes and also tries the pages and actions behind them.',
      choose: 'Choose a dedicated uptime monitor when endpoint availability, alert intervals or status pages are the main requirement.',
      source: { label: 'UptimeRobot availability monitoring', href: 'https://uptimerobot.com/availability-monitoring/' },
    },
    {
      id: 'checkly',
      name: 'Checkly',
      theyDo: 'Checkly runs Playwright browser checks. Teams can define browser steps and assertions in scripts and configure how and where those checks run.',
      difference: 'Checkly is strongest when you write and maintain tests. FixFlags needs no scripts: it finds what to try on your site, flags what fails, and writes the fix instructions.',
      choose: 'Choose Checkly when your team already writes Playwright tests.',
      source: { label: 'Checkly browser checks', href: 'https://www.checklyhq.com/docs/detect/synthetic-monitoring/browser-checks/overview/' },
    },
  ],
  labels: { theyDo: 'What it does', difference: 'How FixFlags differs', source: 'Source' },
  entryTitle: (name: string) => `FixFlags vs ${name}`,
} as const
