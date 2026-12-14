'use client'

import Image from 'next/image'
import Link from 'next/link'
import type { Route } from 'next'
import { useEffect, useRef, useState } from 'react'
import { InteractiveButton } from '@/components/ui/interactive-controls'
import { ArrowRight, BadgeCheck, Check, FileText, Flag, ScanSearch, Sparkles } from 'lucide-react'
import { SIGNATURE_SEQUENCE as C } from '@/lib/marketing/copy/signature-sequence'
import s from './SignatureSequence.module.css'

const STEPS = C.steps

const STEP_ICONS = { check: ScanSearch, flag: Flag, fix: Sparkles, verify: BadgeCheck } as const

type Step = typeof STEPS[number]['id']

function Layers({ active }: { active: Step }) {
  return <>
    <div className={s.layer} data-for="check" aria-hidden={active !== 'check'}>
      <div className={s.card}>
        <p className={s.cardHead}><span className={s.live} aria-hidden="true" />{C.check.title}<small>{C.check.state}</small></p>
        <ol className={s.log}>{C.check.log.map((entry, index) => {
          const last = index === C.check.log.length - 1
          return <li key={entry} style={{ '--i': index } as React.CSSProperties} data-pending={last || undefined}>
            {last ? <span className={s.spinner} aria-hidden="true" /> : <Check size={13} strokeWidth={2.6} aria-hidden="true" />}{entry}
          </li>
        })}</ol>
      </div>
    </div>
    <div className={s.layer} data-for="flag" aria-hidden={active !== 'flag'}>
      <article className={s.card} aria-label={C.flag.label}>
        <p className={s.flagLabel}><Flag size={13} strokeWidth={2.4} aria-hidden="true" />{C.flag.label}</p>
        <p className={s.cardTitle}>{C.flag.title}</p>
        <dl className={s.facts}>{C.flag.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
      </article>
    </div>
    <div className={s.layer} data-for="fix" aria-hidden={active !== 'fix'}>
      <div className={s.terminal}>
        <p className={s.terminalBar}><FileText size={13} aria-hidden="true" />{C.fix.title}</p>
        <div className={s.terminalBody}>
          <p className={s.command}>{C.fix.command}</p>
          <ul>{C.fix.lines.map((line, index) => <li key={line} style={{ '--i': index } as React.CSSProperties}>{line}</li>)}</ul>
        </div>
      </div>
    </div>
    <div className={s.layer} data-for="verify" aria-hidden={active !== 'verify'}>
      <article className={s.card} aria-label={C.receipt.stamp}>
        <p className={s.stamp}><Check size={14} strokeWidth={3} aria-hidden="true" />{C.receipt.stamp}</p>
        <p className={s.cardTitle}>{C.receipt.title}</p>
        <dl className={s.receipt}>{C.receipt.rows.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>
      </article>
    </div>
  </>
}

export function SignatureSequence() {
  const [step, setStep] = useState<Step>('check')
  const [seen, setSeen] = useState(false)
  const stage = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!stage.current || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setSeen(true); observer.disconnect() }
    })
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [])

  return <section className={s.story} data-story aria-labelledby="story-title">
    <div className={s.walkthrough}>
      <h2 id="story-title">{C.heading}</h2>
      <ol className={s.steps}>
        {STEPS.map(item => {
          const Icon = STEP_ICONS[item.id]
          return <li key={item.id}>
            <InteractiveButton type="button" aria-pressed={step === item.id}
              aria-controls="story-preview" onClick={() => setStep(item.id)}>
              <Icon size={20} aria-hidden />
              <span>{item.tab}</span>
              <span className={s.detail}>{item.caption}</span>
            </InteractiveButton>
          </li>
        })}
      </ol>
      <p className={s.mobileCaption} aria-live="polite">{STEPS.find(item => item.id === step)?.caption}</p>
      <Link href={C.verifyAction.href as Route} className={s.link}>{C.verifyAction.label}<ArrowRight size={16} aria-hidden /></Link>
    </div>
    <figure id="story-preview" ref={stage} className={s.stage} data-step={step} data-seen={seen || undefined} aria-label={C.label}>
      <div className={s.phone}>
        <div className={s.screen}>
          <Image src={C.phone.before} alt={step === 'verify' ? '' : C.phone.beforeAlt} width={780} height={1520} sizes="(max-width: 899px) 250px, 320px" quality={82} className={s.before} />
          <Image src={C.phone.ready} alt="" width={780} height={1520} sizes="(max-width: 899px) 250px, 320px" quality={82} className={s.ready} />
          <Image src={C.phone.home} alt="" width={780} height={1520} sizes="(max-width: 899px) 250px, 320px" quality={82} className={s.home} />
          <Image src={C.phone.after} alt={step === 'verify' ? C.phone.afterAlt : ''} width={780} height={1520} sizes="(max-width: 899px) 250px, 320px" quality={82} className={s.after} />
          <span className={s.tap} aria-hidden="true" />
          <span className={s.ring} aria-hidden="true" />
          <span className={s.marker} aria-hidden="true"><Flag size={12} strokeWidth={2.6} /></span>
        </div>
      </div>
      <Layers active={step} />
      <figcaption className={s.caption}>{C.label}</figcaption>
    </figure>
  </section>
}
