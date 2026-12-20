import type { Page } from 'playwright'
import { auditPageObservation, captureObservationKey } from '../browser/observation-scope'
import { observeViewport } from '../browser/viewport-observation'
import { isBotInterstitialPage } from '../browser/page-capture'
import { readOnlyInteraction } from '../browser/read-only-interaction'
import { mobileLinkIdentity, mobileNavigationContext, type MobileNavigationObservation } from './mobile-navigation-evidence'

const OPEN_WINDOW_MS = 1500
const NAVIGATION_LIMIT = 4

/** Read declared navigation panels, including portals outside the header. */
function readNavigation(input: { selectors?: string[]; openedBy?: string }) {
  ;(globalThis as unknown as { __name?: (fn: unknown) => unknown }).__name ??= fn => fn
  function path(element: Element) {
    if (element.id && document.querySelectorAll('#' + CSS.escape(element.id)).length === 1) return '#' + CSS.escape(element.id)
    const parts: string[] = []
    for (let node: Element | null = element; node && parts.length < 8; node = node.parentElement) {
      const siblings = node.parentElement ? [...node.parentElement.children].filter(child => child.tagName === node!.tagName) : [node]
      parts.unshift(node.tagName.toLowerCase() + ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')')
      if (node.tagName === 'BODY') break
    }
    return parts.join(' > ')
  }
  function visible(element: Element) {
    const rect = element.getBoundingClientRect()
    if (!element.isConnected || rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.left >= innerWidth || element.closest('[hidden],[inert],[aria-hidden="true"]')) return false
    return element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && getComputedStyle(element).contentVisibility !== 'hidden'
  }
  const name = (element: Element) => (element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent || element.tagName)
    .replace(/\s+/g, ' ').trim().slice(0, 160)
  const buttonSelector = 'button,[role="button"],summary'
  const controls = (element: Element) => (element.getAttribute('aria-controls') ?? '').split(/\s+/).filter(Boolean).slice(0, 4)
  const declaresNavigation = (element: Element, panel?: Element) => /menu|navigation|hamburger/i.test(name(element)) || element.getAttribute('aria-haspopup') === 'menu' ||
    Boolean(panel?.matches('nav,[role="navigation"],[role="menu"]'))
  const toggleFor = (button: Element, binding: 'declared' | 'unbound' | 'dialog') => ({
    selector: path(button), binding, expanded: button.getAttribute('aria-expanded') === 'true' ||
      button.tagName === 'SUMMARY' && Boolean(button.closest('details')?.open), disabled: button.matches(':disabled,[aria-disabled="true"]'),
  })
  type Toggle = ReturnType<typeof toggleFor>
  const readPanel = (panel: Element | null, toggle: Toggle | null, selector: string, dialogSelector?: string) => {
    const anchors = panel ? [...panel.querySelectorAll<HTMLAnchorElement>('a[href]')] : []
    return { selector, label: (panel?.getAttribute('aria-label') || 'Mobile navigation').slice(0, 160),
      bounded: anchors.length <= 40 && selector.length <= 2000 && (!panel || !panel.querySelector('iframe,frame') &&
        ![panel, ...panel.querySelectorAll('*')].some(element => element.shadowRoot)), toggle, dialogSelector,
      links: anchors.slice(0, 40).map(anchor => ({ href: anchor.href, label: name(anchor) || 'Navigation link', selector: path(anchor), reachable: visible(anchor) })) }
  }
  const result = (panels: ReturnType<typeof readPanel>[], potentialNavigation: boolean, complete: boolean) => ({
    pageUrl: location.href, ready: document.readyState !== 'loading', touch: navigator.maxTouchPoints > 0,
    complete, potentialNavigation, panels: panels.slice(0, 4),
  })
  const hasDialogNavigation = (button: Element) => button.matches(buttonSelector) && declaresNavigation(button) && button.getAttribute('aria-haspopup') === 'dialog'
  if (input.openedBy) {
    const triggers = document.querySelectorAll(input.openedBy)
    const trigger = triggers.length === 1 ? triggers[0] : null
    const ids = trigger ? controls(trigger) : []
    // Confirm the relationship after activation. A modal may mount outside
    // the header and mark its original trigger aria-hidden while open.
    const dialogs = ids.length === 1 ? document.querySelectorAll('#' + CSS.escape(ids[0])) : []
    const dialog = dialogs.length === 1 ? dialogs[0] : null
    const navigations = dialog?.querySelectorAll('nav,[role="navigation"],[role="menu"]') ?? []
    if (!trigger?.matches(buttonSelector) || trigger.getAttribute('aria-haspopup') !== 'dialog' || trigger.getAttribute('aria-expanded') !== 'true' ||
      !dialog?.matches('dialog,[role="dialog"]') || !visible(dialog) || navigations.length !== 1)
      return result([], true, false)
    return result([readPanel(navigations[0], toggleFor(trigger, 'dialog'), input.openedBy, path(dialog))], true, true)
  }
  const buttons = [...document.querySelectorAll('header button,header [role="button"],header summary,button[aria-controls],[role="button"][aria-controls]')]
    .filter(element => visible(element) && (!element.closest('form') || element.matches('button[type="button"],[role="button"]')))
  const dialogTriggers = buttons.filter(button => hasDialogNavigation(button) && button.getAttribute('aria-expanded') === 'false' &&
    (input.selectors ? input.selectors.includes(path(button)) : controls(button).length === 0))
  const declaredPanels = buttons.flatMap(element => controls(element)
    .flatMap(id => { const panel = id && document.getElementById(id); return panel && declaresNavigation(element, panel) ? [panel] : [] }))
  const missingPanels = buttons.filter(button => declaresNavigation(button)).flatMap(button => controls(button)
    .flatMap(id => {
      const selector = '#' + CSS.escape(id)
      return !document.getElementById(id) && (!input.selectors || input.selectors.includes(selector))
        ? [{ ...readPanel(null, toggleFor(button, 'declared'), selector), label: 'Declared mobile navigation' }] : []
    }))
  const virtualPanels = [...new Map(missingPanels.map(panel => [panel.selector, panel])).values()]
  const declaredToggle = (panel: Element) => buttons.find(button => (panel.id && controls(button).includes(panel.id)) ||
    button.tagName === 'SUMMARY' && button.closest('details')?.contains(panel))
  const selected = input.selectors ? input.selectors.flatMap(selector => {
    try { const panel = document.querySelector(selector); return panel && !panel.matches(buttonSelector) ? [panel] : [] } catch { return [] }
  }) : [...new Set([...document.querySelectorAll('header nav,header [role="navigation"],nav[aria-label],[role="navigation"]'), ...declaredPanels])]
    .filter(element => !element.closest('footer') && !/pagination|breadcrumb/i.test(element.getAttribute('aria-label') ?? ''))
    // A button-only switcher can be a navigation landmark without being a link menu.
    .filter(element => element.querySelector('a[href]') || declaredToggle(element))
    .filter(element => dialogTriggers.length === 0 || visible(element) || declaredToggle(element))
    .filter((element, _, all) => !all.some(parent => parent !== element && parent.contains(element)))
  const dialogPanels = dialogTriggers.slice(0, 4).map(trigger => readPanel(null, toggleFor(trigger, 'dialog'), path(trigger)))
  const panels = selected.slice(0, 4).map(panel => {
    const declared = declaredToggle(panel)
    const toggle = declared ?? buttons.find(button => !dialogTriggers.includes(button) && /menu|navigation|hamburger/i.test(name(button)))
    return readPanel(panel, toggle ? toggleFor(toggle, declared ? 'declared' : 'unbound') : null, path(panel))
  })
  const potentialNavigation = buttons.some(button => declaresNavigation(button))
  const panelCount = selected.length + virtualPanels.length + dialogTriggers.length
  return result([...dialogPanels, ...panels, ...virtualPanels], potentialNavigation, panelCount <= 4 && (panelCount > 0 || !potentialNavigation))
}

/** Observe local menu opening only. Links are never followed. */
export async function collectMobileNavigation(page: Page, deadline: number, options: { selectors?: string[]; refusalCount?: () => number } = {}) {
  const source = auditPageObservation(page), pageUrl = page.url()
  const observations: MobileNavigationObservation[] = []
  const boundary = await readOnlyInteraction(page, pageUrl)
  const priorRefusals = options.refusalCount?.() ?? 0
  let complete = true
  try {
    const [initial, viewport, title] = await Promise.all([
      page.evaluate(readNavigation, { selectors: options.selectors }),
      observeViewport(page, { profile: 'mobile-navigation', includeActions: false }), page.title(),
    ])
    const activate = (selector: string, timeout: number) => initial.touch
      ? page.locator(selector).tap({ timeout }) : page.locator(selector).click({ timeout })
    const available = Boolean(source && captureObservationKey(source.scope) !== 'unknown' && !source.restricted && viewport.content && viewport.pageUrl === pageUrl &&
      page.viewportSize()?.width === 375 && initial.ready && initial.pageUrl === pageUrl && !isBotInterstitialPage({ title }))
    complete = initial.complete && (!options.selectors || options.selectors.length > 0 && initial.panels.length === new Set(options.selectors).size) &&
      (available || initial.panels.length === 0 && !options.selectors)
    for (const [index, original] of initial.panels.slice(0, NAVIGATION_LIMIT).entries()) {
      if (!source || Date.now() >= deadline) { complete = false; break }
      if (original.selector.length > 2000) { complete = false; continue }
      const visibleBefore = original.links.filter(link => link.reachable).length
      const dialogTrigger = original.toggle?.binding === 'dialog' ? original.toggle.selector : undefined
      let clicked = false
      let current = original, opened = false, observed = true, reason = 'navigation_observed'
      if (!original.bounded || !available) { observed = false; reason = 'navigation_evidence_unavailable' }
      else if (!original.toggle && original.links.length === 0) {
        // A targeted recheck cannot verify links that disappeared.
        observed = false; reason = 'navigation_evidence_unavailable'
      } else if (!original.toggle) {
        // A responsive row can wrap and still expose every link without a toggle.
        opened = visibleBefore > 0 && visibleBefore === original.links.length
        reason = opened ? 'compact_navigation_visible' : 'mobile_menu_control_missing'
      } else if (original.toggle.expanded && original.links.length > 0 && visibleBefore === original.links.length) {
        opened = true; reason = 'declared_navigation_already_open'
      } else if (original.toggle.disabled) {
        observed = !dialogTrigger
        reason = 'mobile_menu_control_disabled'
      } else {
        try {
          await activate(original.toggle.selector, Math.max(1, Math.min(1000, deadline - Date.now())))
          clicked = true
        } catch { reason = 'menu_activation_unavailable'; observed = false }
        if (clicked) {
          const until = Math.min(deadline, Date.now() + OPEN_WINDOW_MS)
          do {
            const frame = await page.evaluate(readNavigation, dialogTrigger ? { openedBy: dialogTrigger } : { selectors: [original.selector] })
            const panel = frame.panels[0]
            if (frame.pageUrl !== pageUrl || !panel && !dialogTrigger ||
              current.dialogSelector && panel?.dialogSelector && current.dialogSelector !== panel.dialogSelector) {
              observed = false; reason = 'original_navigation_missing'; break
            }
            if (panel) {
              current = panel
              opened = current.links.length > 0 && current.links.every(link => link.reachable) &&
                (original.toggle.binding === 'unbound' || current.toggle?.expanded === true || visibleBefore < current.links.length)
            }
            if (opened) break
            if (Date.now() >= until) break
            await page.waitForTimeout(Math.min(75, until - Date.now()))
          } while (Date.now() < until)
          if (dialogTrigger && !current.dialogSelector) { observed = false; reason = 'undeclared_navigation_scope' }
          else if (!opened && original.toggle.binding === 'unbound') { observed = false; reason = 'undeclared_navigation_scope' }
          else if (observed) reason = opened ? 'original_navigation_links_visible' : 'declared_menu_did_not_reveal_links_within_1500ms'
        }
      }
      const stable = auditPageObservation(page)?.scope.finalUrl === source.scope.finalUrl && page.url() === pageUrl &&
        !auditPageObservation(page)?.restricted && boundary.refusals() === 0 && (options.refusalCount?.() ?? 0) === priorRefusals
      const links = current.links.filter(link => link.selector.length <= 2000).map(link => ({ selector: link.selector, label: link.label,
        reachable: link.reachable, identity: mobileLinkIdentity(link.href, link.label) }))
      observations.push({ context: mobileNavigationContext(source.scope, original.selector), selector: original.selector, label: original.label,
        complete: observed && stable && current.bounded && links.length === current.links.length, opened, reason: stable ? reason : 'scanner_boundary_or_page_change', links })
      // Avoid altering a later menu through an earlier open drawer or overlay.
      if (dialogTrigger && clicked && index + 1 < initial.panels.length) {
        if (!current.dialogSelector || Date.now() >= deadline) { complete = false; break }
        try {
          await page.keyboard.press('Escape')
          await page.locator(current.dialogSelector).waitFor({ state: 'hidden', timeout: Math.max(1, Math.min(500, deadline - Date.now())) })
        } catch { complete = false; break }
      } else if (!dialogTrigger && current.toggle && !original.toggle?.expanded && opened) {
        try { await activate(current.toggle.selector, Math.max(1, Math.min(500, deadline - Date.now()))) }
        catch { complete = false; break }
      }
    }
    return { observations, complete: complete && observations.every(item => item.complete),
      applicable: initial.panels.length > 0 || initial.potentialNavigation || options.selectors !== undefined }
  } finally { await boundary.dispose() }
}
