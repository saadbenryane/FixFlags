import { ChevronDown } from 'lucide-react'
import { EDITOR_EVIDENCE_COPY } from '@/lib/marketing/copy/verification-evidence'
import type { ReactNode } from 'react'
import type { publicSupportingObservations } from '@/lib/audit/flag-observations'
import { SITE_ACTION_COPY } from '@/lib/marketing/copy/site-actions'
import { presentObservedEvidence, presentOverlayEvidence, type ObservedPage } from '@/lib/sites/observed-evidence'
import { SITE_DASHBOARD_COPY } from '@/lib/marketing/copy/site-dashboard'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { includesRepairAlternatives } from '@/lib/audit/evidence-presentation'
import { RecordedPageLink } from './RecordedPageLink'

function ObservedPageRow({ page }: { page: ObservedPage }) {
  return <li className="min-w-0 rounded-control bg-muted/50 px-3 py-1">
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <RecordedPageLink url={page.url} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 break-all underline decoration-border underline-offset-4 hover:decoration-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{page.label}</RecordedPageLink>
      {page.valueLabel ? <span className="shrink-0 font-medium tabular-nums">{page.valueLabel}</span> : null}
    </div>
    {page.share != null ? <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true"><span className="block h-full rounded-full bg-brand" style={{ width: `${Math.round(page.share * 1000) / 10}%` }} /></span> : null}
    {page.valueLabel ? null : <p className="mb-2 whitespace-pre-wrap break-words text-muted-foreground">{page.note}</p>}
  </li>
}

function ObservedFact({ text, diagnosis }: { text: string; diagnosis?: string }) {
  const overlay = presentOverlayEvidence(text)
  if (overlay) return <div className="space-y-2">
    <p className="leading-relaxed">{SITE_DASHBOARD_COPY.overlayObservation(overlay.coverage, overlay.target)}</p>
    <details><summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{SITE_ACTION_COPY.flagEvidence.technicalDiagnostic}</summary>
      <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed">{text}</p>
    </details>
  </div>
  if (includesRepairAlternatives(text)) return <div className="space-y-3">
    {diagnosis ? <p className="leading-relaxed">{diagnosis}</p> : null}
    <details><summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{SITE_ACTION_COPY.flagEvidence.technicalDiagnostic}</summary>
      <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed">{text}</p>
    </details>
  </div>
  const presented = presentObservedEvidence(text)
  if (presented.kind === 'text') return <p className="whitespace-pre-wrap break-words leading-relaxed">{text}</p>
  const visible = presented.pages.slice(0, 4)
  const rest = presented.pages.slice(4)
  return <div className="space-y-3">
    {presented.summary ? <p className="leading-relaxed">{presented.summary}</p> : null}
    <ul className="space-y-3">{visible.map((page, index) => <ObservedPageRow key={`${page.url}:${index}`} page={page} />)}</ul>
    {presented.trailing ? <p className="text-xs text-muted-foreground">{presented.trailing}</p> : null}
    {rest.length ? <details>
      <summary className="flex min-h-11 cursor-pointer items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{SITE_ACTION_COPY.flagEvidence.viewAllPages(presented.pages.length)}</summary>
      <ul className="mt-2 space-y-2">{rest.map((page, index) => <ObservedPageRow key={`${page.url}:${index}`} page={page} />)}</ul>
    </details> : null}
  </div>
}

/** Presentation is shared; sample actions and owner-authorized actions stay with their callers. */
export function FlagEvidenceDetails({ hideObservation = false, observed, expected, diagnosis, supportingObservations = [], supportingEvidenceUnreadable = false, factsClassName,
  observedLabel = SITE_ACTION_COPY.flagEvidence.observed, expectedLabel = SITE_ACTION_COPY.expected, children }: {
  hideObservation?: boolean; observed: string | null; expected: string; diagnosis?: string; supportingObservations?: ReturnType<typeof publicSupportingObservations>;
  supportingEvidenceUnreadable?: boolean; factsClassName?: string; observedLabel?: string; expectedLabel?: string; children?: ReactNode;
}) {
  const hasSupportingDetail = supportingObservations.length > 1 || supportingObservations.some(item =>
    item.pageUrl || item.recordedAt || item.references.length || item.evidence !== observed)
  return <>
    <dl className={factsClassName ?? 'space-y-5 text-sm'}>
      {!hideObservation && <div><dt className="text-xs font-medium text-muted-foreground">{observedLabel}</dt>
        <dd className="mt-1">{observed ? <ObservedFact text={observed} diagnosis={diagnosis} /> : <p className="leading-relaxed">{SITE_ACTION_COPY.flagEvidence.missing}</p>}</dd></div>}
      <div><dt className="text-xs font-medium text-muted-foreground">{expectedLabel}</dt>
        <dd className="mt-1 whitespace-pre-wrap break-words leading-relaxed">{expected}</dd></div>
    </dl>
    {supportingEvidenceUnreadable ? <p className="mt-5 text-sm text-muted-foreground">{EDITOR_EVIDENCE_COPY.unreadable}</p> : null}
    {hasSupportingDetail ? <details className="group/observations mt-4 rounded-control bg-muted/40 px-3 text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{SITE_ACTION_COPY.flagEvidence.supporting}<ChevronDown aria-hidden size={15} className="ml-auto motion-safe:transition-transform group-open/observations:rotate-180" /></summary>
      <ul className="mt-1 space-y-3 pb-3">{supportingObservations.map((item, index) => <li key={index} className="space-y-1 rounded-control bg-muted/30 p-4">
        {item.pageUrl ? <p className="break-words text-xs text-muted-foreground">{item.pageUrl}</p> : null}
        <ObservedFact text={item.evidence} />
        {item.recordedAt ? <time className="text-xs text-muted-foreground" dateTime={item.recordedAt}>{formatEvidenceTimestamp(item.recordedAt)}</time> : null}
        {item.references.length ? <p className="break-words text-xs text-muted-foreground">{item.references.map(reference => [reference.label, reference.selector, reference.device].filter(Boolean).join(', ')).join('; ')}</p> : null}
      </li>)}</ul>
    </details> : null}
    {children}
  </>
}
