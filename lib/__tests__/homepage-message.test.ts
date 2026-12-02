import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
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
    expect(PUBLIC_SITE_COPY.howItWorks.steps[0].body).toMatch(/save your website.*monitoring schedule/i)
    expect(SEO.home.description).toBe(PRODUCT_STORY.description)
    expect(SEO.home.description).toMatch(/scheduled checks/i)
    expect(CARE_HOME.hero.body).toBe('More visitors. More customers. Fewer things going wrong. FixFlags helps your website perform better, every day.')
    expect(CARE_HOME.hero.cta).toBe('Check for free')
    expect(CARE_HOME.hero.placeholder).toBe('Enter your website')
    expect(CARE_HOME.hero.setup).toBe('No installation. No credit card.')
    expect(SEO.home.title).toBe(`FixFlags | ${PRODUCT_STORY.headline.join(" ")}`)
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
