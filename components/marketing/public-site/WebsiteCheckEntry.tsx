import { AuditInput } from '@/components/audit/AuditInput'
import { CARE_HOME } from '@/lib/marketing/copy/care-homepage'

export function WebsiteCheckEntry({ id, hint = CARE_HOME.hero.setup }: { id: string; hint?: string }) {
  return <div className="mt-6 w-full max-w-xl scroll-mt-[var(--header-offset)]" id={id}>
    <AuditInput variant="landing" idSuffix={`-${id}`} showLandingExtras={false} submitLabel={CARE_HOME.hero.cta} urlPlaceholder={CARE_HOME.hero.placeholder} />
    <p className="mt-3 leading-relaxed text-muted-foreground">{hint}</p>
  </div>
}
