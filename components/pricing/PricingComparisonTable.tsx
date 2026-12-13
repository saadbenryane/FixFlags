import type { Route } from 'next'
import Link from 'next/link'
import { Building2, Check, Clock3, Flag, ShieldCheck, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PRICING_TIERS, type PlanFeature, type PricingTier } from '@/lib/marketing/copy/pricing-page'
import { PlanPrice } from './PlanPrice'
import s from './PricingComparisonTable.module.css'

const TIER_ICONS = { free: ShieldCheck, pro: Flag, team: Users, agency: Building2 } as const

function FeatureList({ features }: { features: readonly PlanFeature[] }) {
  return <ul className={s.features}>{features.map(feature => <li key={feature.label} data-planned={feature.planned ? 'true' : undefined}>
    {feature.planned ? <Clock3 aria-hidden size={16} /> : <Check aria-hidden size={16} />}
    <span>{feature.label}</span>
    {feature.planned ? <span className={s.planned}>Planned</span> : null}
  </li>)}</ul>
}

function TierHeading({ tier }: { tier: PricingTier }) {
  const Icon = TIER_ICONS[tier.id]
  return <header className={s.planHeading}>
    <div className={s.top}><h3 id={`pricing-${tier.id}`}><Icon aria-hidden size={22} strokeWidth={1.5} />{tier.name}</h3></div>
    <div className={s.price}><PlanPrice price={tier.available ? tier.price : tier.status} /></div>
    {tier.available && <p className={s.priceLabel}>{tier.priceLabel}</p>}
  </header>
}

function TierAction({ tier }: { tier: PricingTier }) {
  return <Button asChild variant="outline" className="w-full"><Link prefetch={false} href={tier.cta.href as Route}>{tier.cta.label}</Link></Button>
}

export function PricingComparisonTable() {
  const [free, pro] = PRICING_TIERS
  return <div className={s.columns} id="compare-plans">
    {[free, pro].map(tier => <article key={tier.id} aria-labelledby={`pricing-${tier.id}`} className={s.plan} data-featured={tier.available}>
      <TierHeading tier={tier} />
      <p className={s.summary}>{tier.summary}</p>
      <FeatureList features={tier.features} />
      <div className={s.action}><TierAction tier={tier} /></div>
    </article>)}
  </div>
}
