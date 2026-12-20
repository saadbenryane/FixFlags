'use client'

import { useId, useState } from 'react'
import Link from 'next/link'
import type { Route } from 'next'
import { ArrowRight, ArrowUpRight, CheckCircle2, ChevronDown, CircleHelp, Flag, RotateCcw, Wrench } from 'lucide-react'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { InteractiveButton } from '@/components/ui/interactive-controls'
import { SummitLandscape } from '@/components/marketing/homepage/SummitLandscape'
import { GETTING_STARTED as C } from '@/lib/marketing/copy/getting-started'
import s from './GettingStarted.module.css'

const icons = [Flag, Wrench, CheckCircle2]
type GuideProps = { paid: boolean, siteId?: string, flagId?: string, inputId?: string }

/** A self-contained example. Exploring it never dispatches a check or writes to a website. */
function RepairExample({ paid, siteId, flagId, inputId }: GuideProps) {
  const [index, setIndex] = useState(0)
  const id = useId()
  const step = C.steps[index]
  const Icon = icons[index]
  const site = siteId ? `/sites/${encodeURIComponent(siteId)}` : null
  const choices = C.steps.map(({ label }, i) => ({ label, value: String(i), id: `${id}-tab-${i}`, controls: id }))
  const last = index === C.steps.length - 1
  const Next = last ? RotateCcw : ArrowRight
  function focusEntry() {
    if (!inputId) return
    const field = document.getElementById(inputId)
    field?.focus({ preventScroll: true })
    field?.scrollIntoView({ block: 'center' })
  }

  return <div className={s.guide}>
    <div className={s.lesson}>
      <div className="min-w-0">
        <SegmentedControl className={s.tabs} items={choices} aria-label={C.stepsLabel} value={String(index)} onValueChange={value => setIndex(Number(value))} />
        <div id={id} role="tabpanel" aria-labelledby={choices[index].id} aria-live="polite" aria-atomic="true" className={s.explanation}>
          {C.steps.map((item, i) => <div key={item.label} aria-hidden={i !== index}>
            <h3>{item.title}</h3>
            <p>{item.description}</p>
          </div>)}
        </div>
        <div className="flex flex-wrap items-center gap-x-5">
          <InteractiveButton className={s.action} type="button" onClick={() => setIndex(last ? 0 : index + 1)}>
            {step.next}<Next size={15} aria-hidden />
          </InteractiveButton>
          {last && inputId && <InteractiveButton className={s.action} type="button" onClick={focusEntry}>
            {C.try}<ArrowUpRight size={16} aria-hidden />
          </InteractiveButton>}
        </div>
      </div>
      <div className={s.window} data-step={index}>
        <div className={s.chrome}><span>{C.example}</span><span className="tabular-nums">{step.time}</span></div>
        <div className={s.scene} data-summit-scene="" aria-hidden>
          <SummitLandscape className={s.landscape} />
          <span>{C.button}<ArrowUpRight size={15} /></span>
        </div>
        <div key={index} className={s.result}>
          <span><Icon aria-hidden size={16} /></span>
          <strong>{step.result}</strong>
        </div>
      </div>
    </div>
    {site && flagId && <Link className={s.action} href={`${site}/flags/${encodeURIComponent(flagId)}` as Route}>{C.openFlag}<ArrowRight size={15} aria-hidden /></Link>}
    {paid ? <div className={s.plan}>
      <p>{C.paid}</p><p>{C.paidBody}</p>
      <Link className={s.action} href={site ? `${site}/settings` as Route : '/billing'}>{site ? C.settings : C.plan}<ArrowRight size={15} aria-hidden /></Link>
    </div> : <div className={s.plans}>
      <div className={s.plan}><p>{C.free}</p><p>{C.manual}</p></div>
      <div className={s.plan}><p>{C.pro}</p><p>{C.auto}</p>
        <Link className={s.action} href="/pricing#plans">{C.compare}<ArrowRight size={15} aria-hidden /></Link>
      </div>
    </div>}
  </div>
}

export function GettingStarted(props: GuideProps) {
  if (!props.siteId) return <section className={s.intro} aria-label={C.title}><RepairExample {...props} /></section>
  return <details className={s.disclosure}>
    <summary><CircleHelp aria-hidden size={16} />{C.title}<ChevronDown size={16} aria-hidden /></summary>
    <RepairExample {...props} />
  </details>
}
