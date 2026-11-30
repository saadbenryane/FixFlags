'use client'

import { Check, Copy, FileText, Share2 } from 'lucide-react'
import { InteractiveButton, InteractiveTextarea } from '@/components/ui/interactive-controls'
import { CARE_HOME as C } from '@/lib/marketing/copy-barrel'
import { HOMEPAGE_SAMPLE as S } from '@/lib/marketing/copy/care-homepage'
import { MarketingSectionHeader } from '../MarketingSectionHeader'
import type { HomepageCopyResult, HomepageCopySource } from './HomepageSections'
import s from './CareHomepage.module.css'
import t from './HomepageStorySections.module.css'

const H = C.fixHandoff
const WAY_ICONS = { share: Share2, verify: Check } as const

export function HomepageFixHandoff({ onCopy, copyResult, manualPrompt }: {
  onCopy: (source: HomepageCopySource, prompt: string) => void
  copyResult: HomepageCopyResult
  manualPrompt: string | null
}) {
  const prompt = C.workflow.instructions
  return <section className={s.section} aria-labelledby="fix-handoff-title">
    <MarketingSectionHeader id="fix-handoff-title" label={H.label} lines={H.titleLines} lede={H.body} align="center" />
    <div className={t.handoff}>
      <div className={t.fixCard}>
        <p className={t.fixLabel}><FileText size={15} aria-hidden="true" />{H.cardLabel}<small>{H.sampleLabel}</small></p>
        <p className={t.fixText}>{prompt}</p>
        <InteractiveButton type="button" className={t.copyButton} onClick={() => onCopy('handoff', prompt)}><Copy size={16} aria-hidden="true" />{H.copy}</InteractiveButton>
        {copyResult?.source === 'handoff' ? <p className={t.copyStatus} role="status">{copyResult.message}</p> : null}
        {manualPrompt && copyResult?.source === 'handoff' ? <div className={t.manualCopy}><label htmlFor="handoff-guidance">{S.guidanceLabel}</label><InteractiveTextarea id="handoff-guidance" readOnly value={manualPrompt} onFocus={event => event.currentTarget.select()} rows={6} /></div> : null}
      </div>
      <ol className={t.ways}>{H.ways.map(way => {
          const Icon = WAY_ICONS[way.id]
          return <li key={way.id}>
            <span className={t.wayIcon} aria-hidden="true"><Icon size={18} strokeWidth={1.9} /></span>
            <div>
              <h3>{way.title}</h3>
              <p>{way.body}</p>
            </div>
          </li>
        })}</ol>
    </div>
  </section>
}
