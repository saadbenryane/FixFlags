import Link from 'next/link'
import type { Route } from 'next'
import { Container } from '@/components/ui/container'
import { Section } from '@/components/ui/section'
import { PublicPageIntro } from '@/components/marketing/public-site/PublicPage'
import { WebsiteCheckEntry } from '@/components/marketing/public-site/WebsiteCheckEntry'
import { FaqSection } from '@/components/marketing/FaqSection'
import { AGENCIES_PAGE as C } from '@/lib/marketing/copy/agencies'
import { buildPageMetadata } from '@/lib/marketing/metadata'
import s from '@/components/marketing/public-site/AiBuilders.module.css'

export const metadata = buildPageMetadata('agencies', '/for-agencies')

export default function ForAgenciesPage() {
  return <>
    <PublicPageIntro page="/for-agencies" label={C.label} title={C.title} body={C.body}><WebsiteCheckEntry id="agency-website-check" /></PublicPageIntro>
    <Section spacing="overview"><Container variant="marketing" className={s.stack}>
      <section className={s.why} aria-labelledby="agency-example-title">
        <h2 id="agency-example-title" className={s.heading}>{C.example.title}</h2>
        <p>{C.example.body}</p>
      </section>
      <section aria-labelledby="agency-steps-title">
        <h2 id="agency-steps-title" className={s.heading}>{C.stepsTitle}</h2>
        <ol className={s.loop}>{C.steps.map((step) => <li key={step.title}>
          <p className={s.loopHead}>{step.title}</p>
          <p>{step.body}</p>
        </li>)}</ol>
      </section>
      <section className={s.why} aria-labelledby="agency-limits-title">
        <h2 id="agency-limits-title" className={s.heading}>{C.limits.title}</h2>
        <p>{C.limits.body}</p>
        <Link href={C.limits.href as Route} className={s.back}>{C.limits.action}</Link>
      </section>
      <FaqSection items={C.questions} title={C.questionsTitle} sectionLabel={null} />
    </Container></Section>
  </>
}
