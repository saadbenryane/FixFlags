import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PricingRoute from '@/app/(marketing)/pricing/page'
import { PricingPage } from '@/components/pricing/PricingPage'
import { MeProvider } from '@/hooks/useMe'
import { PRICING } from '@/lib/marketing/copy/plans'
import { PRICING_PAGE_FAQ, PRICING_STORY } from '@/lib/marketing/copy/pricing-page'

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt?: string; src: string }) => (
    <span role="img" aria-label={alt || 'pricing visual'} data-src={src} />
  ),
}))

vi.mock('@/components/marketing/MarketingPageViewTracker', () => ({
  MarketingPageViewTracker: () => null,
}))

vi.mock('@/lib/analytics/events', () => ({
  trackEvent: vi.fn(),
}))

function renderPricing() {
  return render(
    <MeProvider initialUser={null}>
      <PricingPage />
    </MeProvider>,
  )
}

describe('/pricing', () => {
  it('keeps the public page a server component without session fetches', () => {
    const page = readFileSync(join(process.cwd(), 'components/pricing/PricingPage.tsx'), 'utf8')
    const route = readFileSync(join(process.cwd(), 'app/(marketing)/pricing/page.tsx'), 'utf8')
    expect(page).not.toMatch(/['"]use client['"]/)
    expect(page).not.toMatch(/useMe/)
    expect(page).toMatch(/PricingComparisonTable/)
    expect(page).not.toMatch(/shopifyNote/)
    expect(page).not.toMatch(/MarketingCompareSection/)
    expect(route).not.toMatch(/['"]use client['"]/)
    expect(route).toMatch(/faqPageSchema\(PRICING_PAGE_FAQ/)
    expect(route).toMatch(/PricingPage/)
  })

  it('shows the Pro launch price with a waitlist and keeps monitoring out of Free', () => {
    renderPricing()
    expect(screen.getByRole('heading', { level: 1, name: PRICING.headline })).toBeVisible()
    expect(screen.getAllByRole('article')).toHaveLength(2)
    const free = within(screen.getByRole('article', { name: 'Free' }))
    const pro = within(screen.getByRole('article', { name: 'Pro' }))
    expect(free.getByText('$0')).toBeVisible()
    expect(free.getByRole('link', { name: 'Check my website free' })).toHaveAttribute('href', '#pricing-website-check')
    expect(free.getByText('Manual website checks')).toBeVisible()
    expect(free.queryByText(/uptime|scheduled|deploy/i)).not.toBeInTheDocument()
    expect(pro.getByText('$29')).toBeVisible()
    expect(pro.getByText('USD per month at launch')).toBeVisible()
    expect(pro.queryByRole('link', { name: 'Get Pro' })).not.toBeInTheDocument()
    expect(pro.getByText('Weekly website checks')).toBeVisible()
    expect(pro.getByText('Uptime checks every 10 minutes')).toBeVisible()
    expect(pro.getByRole('link', { name: 'Get early access' })).toHaveAttribute('href', '/waitlist/pro')
    expect(screen.getByRole('link', { name: 'Join Team waitlist' })).toHaveAttribute('href', '/waitlist/team')
    expect(screen.getByRole('link', { name: 'Join Agency waitlist' })).toHaveAttribute('href', '/waitlist/agency')
    expect(screen.getByText('Early pricing')).toBeVisible()
    expect(document.querySelector('a[href="/billing"]')).toBeNull()
  })

  it('tells the Check. Flag. Fix. Verify. story across the eight areas', () => {
    renderPricing()
    const story = within(screen.getByRole('region', { name: PRICING_STORY.title }))
    for (const area of ['Uptime', 'Pages', 'Conversion', 'Security', 'Performance', 'Search', 'Tracking', 'Accessibility']) expect(story.getByText(area)).toBeVisible()
    expect(PRICING_STORY.title).toBe('Check. Flag. Fix. Verify.')
    expect(story.getByRole('link', { name: PRICING_STORY.link.label })).toHaveAttribute('href', '/coverage')
    expect(story.getByRole('link', { name: PRICING_STORY.compareLink.label })).toHaveAttribute('href', '/compare')
  })

  it('drops the competitor table and unsourced tool claims', () => {
    renderPricing()
    expect(screen.queryByRole('table', { name: 'FixFlags compared with other website tools' })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/AI fix prompt|npm CLI|UptimeRobot|Lovable Security Checker/)
  })

  it('offers a website check directly on pricing', () => {
    renderPricing()
    expect(screen.getByRole('textbox', { name: 'Website URL' })).toHaveAttribute('placeholder', 'Enter your website URL')
    expect(screen.getByRole('button', { name: 'Check my website free' })).toHaveAttribute('type', 'submit')
  })

  it('answers pricing questions with the new plans', () => {
    renderPricing()
    expect(screen.getByRole('button', { name: 'What do I get during open beta?' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'Can I buy monitoring now?' })).toBeInTheDocument()
    expect(JSON.stringify(PRICING_PAGE_FAQ)).not.toMatch(/Studio|\$99|per website per month/)
    expect(JSON.stringify(PRICING_PAGE_FAQ)).not.toMatch(/\u2014/)
  })

  it('embeds FAQPage structured data on the route', () => {
    const { container } = render(
      <MeProvider initialUser={null}>
        <PricingRoute />
      </MeProvider>,
    )
    const jsonLd = container.querySelector('script[type="application/ld+json"]')
    expect(jsonLd?.textContent).toContain('FAQPage')
    expect(jsonLd?.textContent).toContain('/pricing')
    expect(jsonLd?.textContent).toContain('Can I buy monitoring now?')
  })
})
