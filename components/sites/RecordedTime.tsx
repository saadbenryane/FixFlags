import { Clock3 } from 'lucide-react'
import { formatEvidenceTimestamp } from '@/lib/time/format'

/** Only render a known, persisted instant. The caller names the event it proves. */
export function RecordedTime({ label, value }: { label: string; value?: string | null }) {
  const time = formatEvidenceTimestamp(value)
  if (!value || !time) return null
  return <p className="mt-2 flex items-start gap-2 text-caption tabular-nums text-muted-foreground">
    <Clock3 className="mt-0.5 shrink-0" size={14} aria-hidden />
    <span>{label} <time dateTime={value}>{time}</time></span>
  </p>
}
