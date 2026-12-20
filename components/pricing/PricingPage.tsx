import { WebsiteCheckEntry } from '@/components/marketing/public-site/WebsiteCheckEntry'
import { EarlyPricing } from './EarlyPricing'
import { PricingViewTracker } from '@/components/pricing/PricingViewTracker'
import { PricingComparisonTable } from '@/components/pricing/PricingComparisonTable'
import Link from 'next/link'
import { PricingStory } from '@/components/pricing/PricingSections'
import { FaqSection } from '@/components/marketing/FaqSection'
import { MarketingPageHeader } from '@/components/marketing/MarketingPageHeader'
import { MarketingSectionHeader } from '@/components/marketing/MarketingSectionHeader'
import { Container } from '@/components/ui/container'
import { Section } from '@/components/ui/section'
import { PRICING } from '@/lib/marketing/copy/plans'
import { PRICING_PAGE_FAQ, PRICING_TIERS } from '@/lib/marketing/copy/pricing-page'
import s from './PricingPage.module.css'

export function PricingPage() {
  return <Section spacing="overview" className={s.page}>
    <PricingViewTracker />
    <Container variant="marketing" className={s.container}>
      <MarketingPageHeader lines={[PRICING.headlineLead, PRICING.headlineAccent]} description={PRICING.subhead}>
        <WebsiteCheckEntry id="pricing-website-check" hint={PRICING.signupNote} />
      </MarketingPageHeader>
      <div className={s.sections}>
        <section aria-labelledby="pricing-plans-heading" className={s.plans} id="plans">
          <h2 className="sr-only" id="pricing-plans-heading">{PRICING.plansTitle}</h2>
          <PricingComparisonTable />
          <EarlyPricing />
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 text-sm">
            <p className="text-muted-foreground">{PRICING.paidOptionsTitle}</p>
            {PRICING_TIERS.slice(2).map(plan => <Link key={plan.id} href={plan.cta.href}
              className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">{plan.cta.label}</Link>)}
          </div>
        </section>
        <PricingStory />
        <section className={s.faq} aria-labelledby="pricing-faq-title"><MarketingSectionHeader id="pricing-faq-title" lines={PRICING.faqLines} align="center" /><FaqSection items={PRICING_PAGE_FAQ} title="" sectionLabel={null} /></section>
      </div>
    </Container>
  </Section>
}
