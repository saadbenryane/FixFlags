import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { PRO_MONITORING as offer } from '@/lib/marketing/copy/pro-monitoring'

export function EarlyPricing() {
  if (offer.available) return null
  return <details className="group mx-auto mt-4 max-w-xl rounded-card bg-muted/40 px-4 text-sm">
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium">
      {offer.launchLabel}<ChevronDown size={16} className="group-open:rotate-180" aria-hidden />
    </summary>
    <p className="pb-4 text-muted-foreground">{offer.launchTerms}{' '}
      <Link href="/terms" className="underline underline-offset-4">{offer.launchTermsLink}</Link>
    </p>
  </details>
}
