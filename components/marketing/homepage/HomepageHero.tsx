import { PublicLink } from '@/components/marketing/public-site/PublicInteraction'
import { ArrowRight } from 'lucide-react'
import { CARE_HOME as C } from '@/lib/marketing/copy-barrel'
import type { SiteCardArea } from '@/lib/sites/card-areas'
import { HomepageUrlEntry } from './HomepagePrimitives'
import s from './HomepageHero.module.css'

export type HomepageDetailCard = SiteCardArea

/** The promise, one line, and the URL box. The product itself follows as the visitor scrolls. */
export function HomepageHero() {
  const [lead, follow] = C.hero.headline
  return <section className={s.hero}>
    <div className={s.atmosphere} aria-hidden="true"><span /><span /><span /></div>
    <div className={s.copy}>
      <strong className={s.category}>{C.hero.category}</strong>
      <h1><span>{lead}</span>{' '}<span>{follow.slice(0, -1)}<span className={s.period}>{follow.slice(-1)}</span></span></h1>
      <p className={s.description}>{C.hero.body}</p>
      <HomepageUrlEntry className={s.entry} />
      <p className={s.note}>{C.hero.setup}<PublicLink href={C.hero.sampleHref} target="sample">{C.hero.sampleAction}<ArrowRight size={14} aria-hidden="true" /></PublicLink></p>
      <p className={s.schedule}>{C.hero.monitoring}</p>
    </div>
    <aside className={s.example} aria-label={C.hero.example.label}>
      <div className={s.exampleHeader}>
        <span>{C.hero.example.label}</span>
        <span className={s.online}>{C.hero.example.status}</span>
      </div>
      <h2>{C.hero.example.issue}</h2>
      <p>{C.hero.example.evidence}</p>
      <dl className={s.observations}>
        {C.hero.example.times.map(({ label, time }) => <div key={label}><dt>{label}</dt><dd>{time} {C.hero.example.timeZone}</dd></div>)}
      </dl>
      <details>
        <summary>{C.hero.example.action}</summary>
        <p>{C.hero.example.fix}</p>
        <p className={s.recovery}>{C.hero.example.recovery}</p>
        <p>{C.hero.example.scope}</p>
      </details>
    </aside>
  </section>
}
