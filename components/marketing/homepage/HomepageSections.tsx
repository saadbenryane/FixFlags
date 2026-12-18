'use client'

import { InteractiveButton } from '@/components/ui/interactive-controls'
import Link from 'next/link'
import { MONITORING_COPY } from '@/lib/marketing/copy/monitoring'
import { NOTIFICATION_EMAIL_COPY as EMAIL } from '@/lib/marketing/copy/notification-emails'
import { WEBSITE_GOALS } from '@/lib/marketing/copy/website-goals'
import { ArrowUpRight, CalendarDays, CodeXml, FolderKanban, Megaphone, MessageSquare, WandSparkles, Activity, ArrowRight, Bell, Check, ChevronDown, Flag, Search, ShoppingCart } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { BrandClosing } from '@/components/marketing/BrandClosing'
import { CARE_HOME as C } from '@/lib/marketing/copy-barrel'
import { HomepageUrlEntry } from './HomepagePrimitives'
import { MarketingSectionHeader } from '../MarketingSectionHeader'
import s from './CareHomepage.module.css'
import t from './HomepageSections.module.css'

export type HomepageCopySource = 'read' | 'handoff' | 'all'
export type HomepageCopyResult = { source: HomepageCopySource; message: string } | null

const N = C.notifications

const outcomeIcons = { search: Search, cart: ShoppingCart, availability: Activity }

export function HomepageOutcomes() {
  return <ul className={t.outcomes}>
    {C.outcomes.map(({ id, href, title, example }) => {
      const Icon = outcomeIcons[id]
      return <li key={id}>
        <Link href={href} className={t.outcomeLink}>
          <span><Icon size={21} aria-hidden /></span>
          <div><h2>{title}</h2><p>{example}</p></div>
          <ArrowRight size={16} aria-hidden />
        </Link>
      </li>
    })}
  </ul>
}

export function HomepageQuestions() {
  return <section className={t.questions} aria-labelledby="homepage-questions">
    <h2 id="homepage-questions">{C.questions.title}</h2>
    {C.questions.items.map(item => <details key={item.question}>
      <summary>{item.question}<ChevronDown size={16} aria-hidden="true" /></summary>
      <p>{item.answer}</p>
    </details>)}
    <div className="flex flex-wrap gap-x-5"><Link href="/help#faq" className={s.textLink}>{C.questions.help}<ArrowRight size={16} aria-hidden /></Link><Link href="/security" className={s.textLink}>{C.questions.privacy}<ArrowRight size={16} aria-hidden /></Link></div>
  </section>
}

const goalIcons = {
  '/solutions/paid-traffic': Megaphone, '/solutions/ecommerce': ShoppingCart, '/solutions/services': MessageSquare,
  '/solutions/bookings': CalendarDays, '/solutions/saas': CodeXml, '/for-agencies': FolderKanban, '/ai-builders': WandSparkles,
}

export function HomepageBusiness() {
  return <section className={s.section} aria-labelledby="homepage-goals">
    <div className={t.business}>
      <MarketingSectionHeader id="homepage-goals" lines={C.business.heading} />
      <ul>
        {WEBSITE_GOALS.map(({ href, question, label }) => {
          const Icon = goalIcons[href]
          return <li key={href}>
            <Link href={href} prefetch={false}>
              <Icon size={20} aria-hidden />
              <span><small>{label}</small>{' '}{question}</span>
              <ArrowUpRight size={16} aria-hidden />
            </Link>
          </li>
        })}
        <li><Link href="/solutions" prefetch={false}>{C.business.action}<ArrowRight size={16} aria-hidden /></Link></li>
      </ul>
    </div>
  </section>
}

export function HomepageLoopSection({ onOpenFlag }: { onOpenFlag: (trigger: HTMLButtonElement) => void }) {
  return <section className={s.section} aria-labelledby="homepage-loop-heading">
    <MarketingSectionHeader id="homepage-loop-heading" label={N.label} lines={N.titleLines} lede={N.body} align="center" />
    <figure className={t.watch}>
      <figcaption>{N.sampleLabel}</figcaption>
      <div className={t.watchBoard}>
        <div className={t.watchHead}><Logo variant="mark" size="sm" /><strong>{N.host}</strong><span>{N.watch.schedule}</span></div>
        <ol className={t.ticks} aria-hidden="true">{N.watch.checks.map((state, index) => <li key={index} data-state={state} style={{ '--i': index } as React.CSSProperties} />)}</ol>
        <p className={t.axis} aria-hidden="true"><span>{N.watch.from}</span><span>{N.watch.to}</span></p>
        <ul className={t.events}>{N.watch.events.map(event => <li key={event.text} data-kind={event.kind}><i aria-hidden="true">{event.kind === 'flag' ? <Flag size={12} strokeWidth={2.6} /> : <Check size={12} strokeWidth={3} />}</i><span>{event.when}</span><strong>{event.text}</strong></li>)}</ul>
      </div>
      <div className={t.emailCard}>
        <div className={t.emailSender}><Logo variant="mark" size="md" /><strong>{N.sender}</strong><Bell size={16} aria-hidden="true" /></div>
        <h3>{EMAIL.subject(N.host, 1)}</h3>
        <div className={t.emailFinding}><span aria-hidden="true" /><strong>{N.flag}</strong><span>/pricing</span></div>
        <InteractiveButton type="button" onClick={event => onOpenFlag(event.currentTarget)} className={t.emailAction}>{N.action}<ArrowRight size={16} aria-hidden="true" /></InteractiveButton>
      </div>
    </figure>
    <div className={t.offer}>
      <span>{N.offer}</span>
      <Link className={s.textLink} href={MONITORING_COPY.paidHref}>{MONITORING_COPY.paidLink}<ArrowRight size={16} aria-hidden /></Link>
    </div>
    <details className={t.monitoringDetails}>
      <summary>{N.detailTitle}<ChevronDown size={16} aria-hidden="true" /></summary>
      <p>{N.detailBody}</p>
      <Link href="/product/website-monitoring" className={s.textLink}>{N.actionLabel}<ArrowRight size={16} aria-hidden /></Link>
    </details>
  </section>
}

export function HomepageFinalSection() {
  return <section className={`${s.section} ${s.final}`} id="plans" aria-labelledby="final-title"><BrandClosing>
    <h2 id="final-title" className={s.finalTitle}><span>{C.close.titleLines[0]}</span> <span>{C.close.titleLines[1]}</span></h2><p className={s.finalBody}>{C.close.body}</p><HomepageUrlEntry final />
    <Link href="/pricing" className={s.textLink}>{C.close.pricing}<ArrowRight size={16} aria-hidden="true" /></Link>
  </BrandClosing></section>
}
