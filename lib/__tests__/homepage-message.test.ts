import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { PUBLIC_OFFER } from '@/lib/marketing/copy/public-offer'
import { FREE_TOOLS_PAGE } from '@/lib/marketing/copy/free-tools'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { PRODUCT_PAGES } from '@/lib/marketing/copy/acquisition'
import { FAQ } from '@/lib/marketing/copy/faq'
import { CARE_HOME, SEO } from '@/lib/marketing/copy-barrel'
import { PUBLIC_SITE_COPY } from '@/lib/marketing/copy/public-site'
import { REVIEW_ENTRY } from '@/lib/marketing/copy/terminology'
import { BRAND, SOCIAL_CARD } from '@/lib/marketing/copy/brand'
import { PRODUCT_STORY } from '@/lib/marketing/copy/product-story'
import { SIGNATURE_SEQUENCE } from '@/lib/marketing/copy/signature-sequence'
import { AI_BUILDERS_PAGE } from '@/lib/marketing/copy/ai-builders'

/** Rendered narrative coverage lives in PublicPages and CareHomepage component tests. */
describe('shared product story contracts', () => {
  it('names one loop, in one order, on every surface that shows its steps', () => {
    expect(PRODUCT_STORY.loop).toEqual(['Check', 'Flag', 'Fix', 'Verify'])
    expect(SIGNATURE_SEQUENCE.steps.map(step => step.tab)).toEqual(PRODUCT_STORY.loop)
    expect([...PUBLIC_SITE_COPY.howItWorks.steps.map(step => step.label), PUBLIC_SITE_COPY.howItWorks.repeat.label]).toEqual(PRODUCT_STORY.loop)
    expect(AI_BUILDERS_PAGE.loop.map(step => step.label)).toEqual(PRODUCT_STORY.loop)
    expect(PUBLIC_SITE_COPY.howItWorks.steps[0].body).toMatch(/save your website.*paid plan adds scheduled checks/i)
    expect(SEO.home.description).toBe(PRODUCT_STORY.description)
    expect(SEO.home.description).toMatch(/scheduled checks/i)
    expect(CARE_HOME.hero.body).toBe('FixFlags checks your website for broken links, downtime and SEO issues. See the evidence, fix the problem and verify the result.')
    expect(CARE_HOME.hero.cta).toBe('Check my website free')
    expect(CARE_HOME.hero.placeholder).toBe('Enter your website URL')
    expect(CARE_HOME.hero.setup).toBe('No installation. No credit card.')
    expect(SEO.home.title).toBe(`FixFlags | ${PRODUCT_STORY.headline.join(" ")}`)
  })
  it('distinguishes a free saved check from monitoring at every entry to setup', () => {
    expect(PUBLIC_OFFER.manual).toMatch(/monitoring requires a paid plan/i)
    for (const copy of [SEO.websiteChecker.description, FREE_TOOLS_PAGE.websiteChecker.body,
      PRODUCT_PAGES['website-monitoring'].fieldHint, SITE_ACTION_COPY.signupPrompt.body,
      FAQ.find(item => item.question === 'How do I start?')?.answer]) expect(copy).toContain(PUBLIC_OFFER.manual)
    expect(FAQ.find(item => item.question === 'When does monitoring start?')?.answer).toBe(PUBLIC_OFFER.setup)
  })
  it('keeps the hero and social artwork on the same product promise', () => {
    expect(CARE_HOME.hero.headline.join(' ')).toBe(BRAND.tagline)
    expect(SOCIAL_CARD.headline.join(' ')).toBe(BRAND.tagline)
  })
  it('uses the shared product promise in the installable web app description', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8'))
    expect(manifest.description).toBe(PRODUCT_STORY.summary)
  })
  it('keeps the first analysis and public evidence destinations reachable before signup', () => {
    expect(REVIEW_ENTRY.href).toBe('/new')
    expect(PUBLIC_SITE_COPY.sample).toBe('Try the sample')
  })
})
