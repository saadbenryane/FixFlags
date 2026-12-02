import { repairGuidanceState, type RepairGuidanceInput, type RepairGuidanceState } from '@/lib/improvements/repair-guidance'
import type { SiteHomeView } from './site-home'
import { readSiteHomeView } from './site-view-contract'
import { siteViewerManages } from './viewer-actions'

/** Reading a scan does not grant access to its owner-only repair instructions. */
export function viewerRepairGuidance(flag: RepairGuidanceInput & { repairGuidance?: RepairGuidanceState }, owner: boolean) {
  return {
    fix: owner ? flag.fix ?? '' : '',
    repairGuidance: owner ? flag.repairGuidance ?? repairGuidanceState(flag) : 'unavailable' as const,
  }
}

/** Both the initial render and refresh publish the same allowlisted wire model. */
export function projectSiteHomeForViewer(view: SiteHomeView): SiteHomeView {
  const owner = view.actions.ownership === 'owner'
  const manages = siteViewerManages(view.actions)
  const flags = (items: SiteHomeView['flags']) => items.map(flag => ({ ...flag,
    ...(!owner ? { repairDefinition: null, repairEvidenceRevision: undefined } : {}), ...viewerRepairGuidance(flag, owner) }))
  return readSiteHomeView({ ...view,
    recentVerifiedFix: owner && view.readScope !== 'settings' ? view.recentVerifiedFix : undefined,
    watch: { ...view.watch, priorityChecks: manages ? view.watch.priorityChecks : undefined },
    checkedPages: manages ? view.checkedPages : view.checkedPages?.map(page => ({ ...page, watchEligible: undefined, watch: undefined })),
    settings: { ...view.settings, github: manages ? view.settings.github : undefined,
      scheduledOutcomeIds: manages && view.readScope === 'settings' ? view.settings.scheduledOutcomeIds : undefined,
      journeyFocus: manages && view.readScope === 'settings' ? view.settings.journeyFocus : undefined,
      observedJourneyFocus: manages && view.readScope === 'settings' ? view.settings.observedJourneyFocus : undefined,
      observedSiteName: manages && view.readScope === 'settings' ? view.settings.observedSiteName : undefined },
    flags: flags(view.flags), recommendations: flags(view.recommendations), resolvedFlags: flags(view.resolvedFlags),
    cards: view.cards.map(card => ({ ...card, flagChips: card.flagChips.map(chip => {
      if (owner) return chip
      // An access gate is not evidence that the finding has no guidance.
      const { repairGuidance: _repairGuidance, ...visible } = chip
      void _repairGuidance
      return { ...visible, repairGuidanceReady: false }
    }) })),
  }, view.site.siteId)
}
