import type { RepairGuidanceState } from '@/lib/improvements/repair-guidance'
import type { ReactNode } from 'react'
import { CheckCircle2, CircleAlert, CircleDashed, LoaderCircle } from 'lucide-react'
import { SiteFlagActions } from '@/components/sites/SiteFlagActions'
import { SITE_BOARD_COPY } from '@/lib/marketing/copy/terminology'
import type { FlagProofNote, FlagResolution, FlagVerificationFeedback } from '@/lib/sites/flag-resolution'
import { FlagVerificationNotice } from './FlagVerificationNotice'
import { VerifiedReceipt } from './VerifiedReceipt'
import { formatEvidenceTimestamp } from '@/lib/time/format'
import { cn } from '@/lib/utils'
import type { SiteHomeView } from '@/lib/sites/application/queries'

function ProofNote({ heading, proof, note, current = false }: { heading: string; proof: FlagProofNote; note?: string; current?: boolean }) {
  return (
    <section className="mt-4 rounded-board-panel bg-background p-5 shadow-board" aria-labelledby="flag-proof-heading">
      <h2 id="flag-proof-heading" className={current ? 'font-medium text-success' : 'font-medium'}>
        {heading}
      </h2>
      {note ? <p className="mt-2 text-sm text-muted-foreground">{note}</p> : null}
      <p className="mt-2 text-sm text-muted-foreground">
        {proof.observedAt ? <>{SITE_BOARD_COPY.flagProofLead} <time dateTime={proof.observedAt}>{formatEvidenceTimestamp(proof.observedAt)}</time>. </> : null}{proof.observation}
      </p>
      {proof.showAuditId ? <details className="mt-2 text-xs text-muted-foreground"><summary className="min-h-11 cursor-pointer py-3">Check details</summary><p className="break-all">Check reference: {proof.auditId}</p></details> : null}
    </section>
  )
}

/** Status, recorded proof, or the honest missing-proof next step for one Flag. */
export function FlagResolutionPanel({ resolution, siteId, flagId, referenceFlagId, initial, children, repairGuidance, verificationFeedback, receipt }: { resolution: FlagResolution; siteId: string; flagId: string; referenceFlagId?: string; initial: SiteHomeView; children?: ReactNode; repairGuidance: RepairGuidanceState; verificationFeedback?: FlagVerificationFeedback | null; receipt?: { page: string | null; foundAt: string | null } }) {
  if (resolution.kind === 'proven' && receipt) return <>
    <VerifiedReceipt heading={SITE_BOARD_COPY.flagRecovered} proof={resolution.proof} page={receipt.page} foundAt={receipt.foundAt} />
    {children}
  </>

  return (
    <>
      <p role="status" className={cn('inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-sm font-medium', resolution.kind === 'proven' ? 'bg-success-muted text-success' : resolution.kind === 'unproven' ? 'bg-muted text-muted-foreground' : 'bg-brand/10 text-foreground')}>
        {resolution.kind === 'proven' ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : resolution.kind === 'verifying' ? <LoaderCircle className="h-4 w-4 animate-spin text-brand motion-reduce:animate-none" aria-hidden="true" /> : resolution.kind === 'open' ? <CircleAlert className="h-4 w-4 text-brand" aria-hidden="true" /> : <CircleDashed className="h-4 w-4" aria-hidden="true" />}
        {resolution.statusLabel}
      </p>
      {resolution.kind === 'open' && verificationFeedback ? <div className="mt-4"><FlagVerificationNotice feedback={verificationFeedback} /></div> : null}
      {children}
      {resolution.kind === 'proven' ? <ProofNote heading={SITE_BOARD_COPY.flagRecovered} proof={resolution.proof} current /> : null}
      {resolution.kind === 'verifying' && resolution.proof ? <ProofNote heading={SITE_BOARD_COPY.flagProofLastCheck} proof={resolution.proof} note={resolution.runningNote} /> : null}
      {resolution.kind === 'unproven' ? (
        <section className="mt-4 rounded-board-panel bg-background p-5 shadow-board" aria-labelledby="flag-proof-missing-heading">
          <h2 id="flag-proof-missing-heading" className="font-medium">
            {resolution.statusLabel}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">{resolution.body}</p>
          <div className="mt-5">
            <SiteFlagActions repairGuidance={repairGuidance} siteId={siteId} flagId={flagId} referenceFlagId={referenceFlagId} initial={initial} />
          </div>
        </section>
      ) : null}
    </>
  )
}
