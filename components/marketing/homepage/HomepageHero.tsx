import { Activity, ArrowRight } from 'lucide-react'
import { PublicLink } from '@/components/marketing/public-site/PublicInteraction'
import { CARE_HOME as C } from '@/lib/marketing/copy/care-homepage'
import { HomepageUrlEntry } from './HomepagePrimitives'
import { IncidentExample } from './IncidentExample'
import s from './HomepageHero.module.css'

export type { SiteCardArea as HomepageDetailCard } from '@/lib/sites/card-areas'

export function HomepageHero() {
  const [lead, follow] = C.hero.headline
  return <section className={s.hero}>
    <div className={s.atmosphere} aria-hidden="true"><span /><span /><span /></div>
    <div className={s.layout}>
      <div className={s.copy}>
        <p className={s.category}><Activity size={20} strokeWidth={2.4} aria-hidden />{C.hero.category}</p>
        <h1><span>{lead}</span>{' '}<span>{follow.slice(0, -1)}<span className={s.period}>{follow.slice(-1)}</span></span></h1>
        <p className={s.description}>{C.hero.body}</p>
        <HomepageUrlEntry className={s.entry} />
        <p className={s.note}>{C.hero.setup}</p>
      </div>
      <div className={s.demo}>
        <IncidentExample />
        <PublicLink className={s.sample} href={C.hero.sampleHref} target="sample">{C.hero.sampleAction}<ArrowRight size={15} aria-hidden /></PublicLink>
      </div>
    </div>
  </section>
}
