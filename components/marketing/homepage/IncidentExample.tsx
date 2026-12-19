'use client'

import Image from 'next/image'
import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Check, Flag, GitBranch, LockKeyhole, Mountain, MousePointer2, RotateCcw, Wrench } from 'lucide-react'
import { InteractiveButton } from '@/components/ui/interactive-controls'
import { CARE_HOME } from '@/lib/marketing/copy/care-homepage'
import s from './IncidentExample.module.css'

const C = CARE_HOME.hero.example
type EventId = typeof C.events[number]['id']
type Scene = EventId | 'fix'
const next: Record<Scene, Scene> = {
  passed: 'release', release: 'failed', failed: 'fix', fix: 'verified', verified: 'passed',
}
const icons = { passed: Check, release: GitBranch, failed: Flag, fix: Wrench, verified: Check }

/** A repair is guidance attached to a failure. Only the recheck is a new observation. */
export function IncidentExample() {
  const [scene, setScene] = useState<Scene>('failed')
  const current = scene === 'fix' ? 'failed' : scene
  const step = C[scene]
  const Icon = icons[scene]
  const NextIcon = scene === 'verified' ? RotateCcw : ArrowRight
  return <aside className={s.example} data-scene={scene} aria-label={C.label}>
    <div className={s.chrome}>
      <span className={s.dots} aria-hidden><i /><i /><i /></span>
      <span className={s.url}><LockKeyhole size={12} aria-hidden />{C.site}</span>
      <span className={s.sample}>{C.sample}</span>
    </div>
    <div className={s.preview} aria-hidden="true">
      <Image src="/marketing/visuals/summit-example.svg" alt="" fill preload unoptimized className={s.landscape} />
      <div className={s.summit}><Mountain strokeWidth={2.25} />{C.name}</div>
      <div className={s.target}>
        <span>{C.button}<ArrowUpRight size={16} /></span>
        <MousePointer2 className={s.pointer} strokeWidth={1.6} />
        <span key={scene} className={s.badge}><Icon size={15} strokeWidth={2.5} />{step.badge}</span>
      </div>
    </div>
    <div className={s.body}>
      <div className={s.event}>
        <div role="status" aria-atomic="true">
          <h2>{step.title}</h2>
          <p><span className="sr-only">{step.badge}. </span>{step.body}</p>
        </div>
        <InteractiveButton className={s.next} type="button" onClick={() => setScene(next[scene])}>
          {step.next}<NextIcon size={15} strokeWidth={2.2} aria-hidden />
        </InteractiveButton>
      </div>
      <div className={s.timeline} role="group" aria-label={C.timeline}>
        {C.events.map(({ id, time, label }) => {
          const Mark = icons[id]
          return <InteractiveButton key={id} type="button" aria-pressed={current === id} data-event={id}
            onClick={() => setScene(id)}>
            <span className={s.marker}><Mark size={14} aria-hidden strokeWidth={2.6} /></span>
            <span>{label}</span>
            <time dateTime={time}>{time}</time>
          </InteractiveButton>
        })}
      </div>
    </div>
    <span className={s.date}>{C.date}</span>
  </aside>
}
