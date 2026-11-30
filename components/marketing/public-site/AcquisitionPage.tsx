import Image from 'next/image'
import Link from 'next/link'
import type { Route } from 'next'
import { ArrowRight } from 'lucide-react'
import { Container } from '@/components/ui/container'
import { Section } from '@/components/ui/section'
import { FaqSection } from '@/components/marketing/FaqSection'
import { ACQUISITION_COPY as C, type AcquisitionPage as Page } from '@/lib/marketing/copy/acquisition'
import { PublicPageIntro } from './PublicPage'
import { WebsiteCheckEntry } from './WebsiteCheckEntry'
import s from './AcquisitionPage.module.css'

export function AcquisitionPage({ page, path, campaign = false }: { page: Page; path: string; campaign?: boolean }) {
  const { evidence } = page
  return <>
    <PublicPageIntro page={path} label={page.label} title={page.title} body={page.description}>
      <WebsiteCheckEntry id="website-check" hint={page.fieldHint} />
      <p className="mt-2 max-w-xl leading-relaxed text-muted-foreground">{C.preview}</p>
    </PublicPageIntro>
    <Section spacing="overview"><Container variant="marketing" className={s.content}>
      <figure className={s.evidence}>
        <figcaption>{evidence.screenshot ? C.demo : C.example}</figcaption>
        <div>
          <h2 className="text-2xl font-semibold tracking-display md:text-3xl">{evidence.finding}</h2>
          <code className={s.path}>{evidence.page}</code>
          {evidence.screenshot && <Image className="mt-5" src={evidence.screenshot.src} alt={evidence.screenshot.alt} width={evidence.screenshot.width} height={evidence.screenshot.height} sizes="(max-width: 767px) 90vw, 40vw" />}
        </div>
        <dl className={s.facts}>
          <div><dt className="font-semibold">{C.observed}</dt><dd>{evidence.observed}</dd></div>
          <div><dt className="font-semibold">{C.impact}</dt><dd>{evidence.impact}</dd></div>
          <div><dt className="font-semibold">{C.next}</dt><dd>{evidence.next}</dd></div>
        </dl>
      </figure>
      {!campaign && <section aria-labelledby="acquisition-checks">
        <h2 className="text-3xl font-semibold tracking-display" id="acquisition-checks">{C.checks}</h2>
        <ul className={s.checks}>{page.checks.map(check => <li key={check.title}>
          <h3 className="text-lg font-semibold">{check.title}</h3>
          <p className="mt-2 leading-relaxed text-muted-foreground">{check.body}</p>
        </li>)}</ul>
      </section>}
      {!campaign && <FaqSection items={page.questions} title={C.questions} sectionLabel={null} />}
      <section aria-labelledby="acquisition-next">
        <h2 className="text-2xl font-semibold tracking-display" id="acquisition-next">{C.links}</h2>
        <ul className="mt-3 flex flex-wrap gap-x-6">{page.related.map(link => <li key={link.href}>
          <Link prefetch={false} className="inline-flex min-h-11 items-center gap-2 font-medium underline underline-offset-4" href={link.href as Route}>
            {link.label}<ArrowRight size={16} aria-hidden />
          </Link>
        </li>)}</ul>
      </section>
    </Container></Section>
  </>
}

type DirectoryItem = { href: string; title: string; description: string }

export function PublicDirectory({ items }: { items: readonly DirectoryItem[] }) {
  return <ul className={s.directory}>{items.map(item => <li key={item.href} className={s.directoryItem}>
    <h2 className="text-xl font-semibold tracking-display">
      <Link prefetch={false} className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4" href={item.href as Route}>{item.title}<ArrowRight size={16} aria-hidden /></Link>
    </h2>
    <p className="text-muted-foreground leading-relaxed">{item.description}</p>
  </li>)}</ul>
}
