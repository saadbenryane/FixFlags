export type SiteActionAvailability = 'available' | 'sign_in' | 'claim'
export type SiteViewerActions = {
  /** 'owner' means the viewer works on this Site: its owner or a team member. */
  ownership: 'owner' | 'provisional'
  /** Owner-only Site management: settings, monitoring, integrations, Site questions.
   * Absent on older projections, where it follows ownership. */
  manage?: boolean
  check: SiteActionAvailability
  copy: SiteActionAvailability
  monitoring: SiteActionAvailability
  integrations: SiteActionAvailability
  history: SiteActionAvailability
}

/** Presentation only. Commands still independently authorize every operation. */
export function siteViewerActions(owner: boolean, authenticated = false, options: { member?: boolean } = {}): SiteViewerActions {
  const availability = owner ? 'available' : authenticated ? 'claim' : 'sign_in'
  return { ownership: owner ? 'owner' : 'provisional', manage: owner && !options.member, check: availability, copy: availability,
    monitoring: availability, integrations: availability, history: availability }
}

export function siteViewerManages(actions: Pick<SiteViewerActions, 'ownership' | 'manage'>): boolean {
  return actions.ownership === 'owner' && actions.manage !== false
}

export function siteContinuationHref(action: Exclude<SiteActionAvailability, 'available'>, destination: string): string {
  return `${action === 'claim' ? '/post-login' : '/sign-in'}?next=${encodeURIComponent(destination)}`
}
