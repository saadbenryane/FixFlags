import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { SEO } from '@/lib/marketing/copy/seo'
import { LLMS_SECTIONS } from '@/lib/marketing/seo-routes'

const FEATURE_FLAG_INFRA = /feature[- ]flags? infra|openfeature/i

describe('pre-publish brand discovery copy', () => {
  it('keeps FixFlags first on the official homepage snippet', () => {
    assert.match(SEO.home.title, /^FixFlags/)
    assert.match(SEO.home.title, /Know what broke\. Know how to fix it\./)
    assert.match(SEO.home.description, /Check your website for free/)
    assert.match(SEO.home.description, /scheduled checks/)
    assert.doesNotMatch(SEO.home.description, FEATURE_FLAG_INFRA)
  })

  it('uses the homepage description in discovery and keeps builder guides in their own section', () => {
    const [product] = LLMS_SECTIONS
    assert.equal(product.links[0]?.path, '/')
    assert.equal(product.links[0]?.note, SEO.home.description)
    assert.ok(LLMS_SECTIONS.find(section => section.title === 'For AI builders')?.links.some(link => link.path === '/ai-builders'))
    assert.ok(!product.links.some(link => link.path.startsWith('/ai-builders')))
  })

  it('names FixFlags on pricing and use-case sitelinks', () => {
    assert.match(SEO.pricing.title, /FixFlags/)
    assert.match(SEO.pricing.description, /open beta/i)
    assert.match(SEO.pricing.description, /one website/i)
    assert.match(SEO.pricing.description, /no monthly check quota/i)
    assert.match(SEO.waitlist.description, /Pro adds deployment checks.*email alerts/i)
    assert.match(SEO.waitlist.description, /early access to paid plans/i)
    assert.doesNotMatch(SEO.waitlist.description, /\$[1-9]/)
    assert.doesNotMatch(SEO.waitlist.description, /\$99|Studio|per website/)
    assert.match(SEO.pricing.description, /uptime monitoring.*require a paid plan/i)
    assert.doesNotMatch(SEO.pricing.title, /^Pricing$/)
    assert.doesNotMatch(SEO.pricing.description, /24\/7/i)
    assert.doesNotMatch(SEO.pricing.description, /free on shopify/i)
    assert.doesNotMatch(SEO.pricing.description, /\$69|\$199/)
  })

  it('does not advertise Shopify-only pricing in llms notes', () => {
    const productNotes = LLMS_SECTIONS.flatMap((section) => section.links)
      .map((link) => `${link.path} ${link.note ?? ''}`)
      .join('\n')
    assert.match(productNotes, /\/pricing[^\n]*open beta/i)
    assert.doesNotMatch(productNotes, /free on shopify/i)
  })
})
