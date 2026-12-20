import { Check, ChevronDown } from 'lucide-react'
import type { FlagProofNote } from '@/lib/sites/flag-resolution'
import { SITE_DASHBOARD_COPY } from '@/lib/marketing/copy/site-dashboard'
import s from './VerifiedReceipt.module.css'
import { formatEvidenceTimestamp } from '@/lib/time/format'

const C = SITE_DASHBOARD_COPY.verifiedReceipt

/** Time between observations, independent of when a change was made. Null when either time is missing or out of order. */
export function fixedInLabel(foundAt: string | null, verifiedAt: string | null): string | null {
  if (!foundAt || !verifiedAt) return null
  const minutes = Math.round((Date.parse(verifiedAt) - Date.parse(foundAt)) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 1) return null
  if (minutes < 60) return C.duration(minutes, 'minute')
  if (minutes < 48 * 60) return C.duration(Math.round(minutes / 60), 'hour')
  return C.duration(Math.round(minutes / (24 * 60)), 'day')
}

function pathOf(url: string | null) {
  if (!url) return null
  try {
    const path = new URL(url, 'https://example.invalid').pathname
    return path === '/' ? SITE_DASHBOARD_COPY.homepage : path
  } catch { return null }
}

/** The receipt for a proven fix: what, where, when it was found and when an independent recheck confirmed it. */
export function VerifiedReceipt({ heading, proof, page, foundAt }: { heading: string; proof: FlagProofNote; page: string | null; foundAt: string | null }) {
  const path = pathOf(page)
  const fixedIn = fixedInLabel(foundAt, proof.observedAt)
  const rows: { label: string; value: React.ReactNode }[] = []
  if (path) rows.push({ label: C.page, value: path })
  const observed = formatEvidenceTimestamp(foundAt, 'second')
  const verified = formatEvidenceTimestamp(proof.observedAt, 'second')
  if (observed && foundAt) rows.push({ label: C.found, value: <time dateTime={foundAt}>{observed}</time> })
  if (verified && proof.observedAt) rows.push({ label: C.verified, value: <time dateTime={proof.observedAt}>{verified}</time> })
  if (fixedIn) rows.push({ label: C.fixedIn, value: fixedIn })
  return <section className={s.receipt} aria-labelledby="flag-proof-heading">
    <div role="status" className={s.status}>
      <span aria-hidden><Check size={19} strokeWidth={3} /></span>
      <div>
        <h2 id="flag-proof-heading">{heading}</h2>
        <p>{proof.observation}</p>
      </div>
    </div>
    {rows.length ? <dl>
      {rows.map(row => <div key={row.label}>
        <dt>{row.label}</dt>
        <dd>{row.value}</dd>
      </div>)}
    </dl> : null}
    {proof.showAuditId ? <details>
      <summary>{SITE_DASHBOARD_COPY.checkDetails}<ChevronDown size={14} aria-hidden /></summary>
      <p>{C.reference(proof.auditId)}</p>
    </details> : null}
  </section>
}
