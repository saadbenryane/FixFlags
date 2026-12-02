import type { Page } from 'playwright'
import { z } from 'zod'
import { readOnlyInteraction } from './read-only-interaction'
import { auditPageObservation, captureObservationScopeSchema } from './observation-scope'

export const KEYBOARD_STEP_LIMIT = 80
export const KEYBOARD_INTERACTION_LIMIT = 4
export const KEYBOARD_FOCUS_POLICY = 'painted-properties-v12'
const INTERACTION_STEP_LIMIT = 16
const MAX_FOCUS_SETTLE_MS = 250
const FOCUS_SETTLE_BUDGET_MS = 2_000
const targetSchema = z.object({
  id: z.number().int().positive(), selector: z.string().min(1).max(2000), label: z.string().max(160),
  domOrder: z.number().int().nonnegative(), tabIndex: z.number().int(),
  indicator: z.enum(['styled', 'missing', 'unknown']),
  rect: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite(), height: z.number().finite() }).strict(),
}).strict()
const identitySchema = targetSchema.pick({ selector: true, label: true, rect: true })
export const keyboardInteractionSchema = z.object({
  kind: z.enum(['menu', 'dialog', 'disclosure']), trigger: identitySchema, popup: identitySchema.nullable(),
  openedBy: z.enum(['enter', 'space', 'pointer', 'none']), reason: z.string().min(1).max(160),
  entry: z.enum(['inside', 'outside', 'unknown', 'not_applicable']),
  arrows: z.enum(['moved', 'stuck', 'unknown', 'not_applicable']),
  containment: z.enum(['contained', 'escaped', 'unknown', 'not_applicable']),
  escape: z.enum(['closed', 'remained', 'unknown', 'not_applicable']),
  restoration: z.enum(['trigger', 'lost', 'other', 'removed', 'unknown']),
  complete: z.boolean(), steps: z.array(targetSchema).max(INTERACTION_STEP_LIMIT),
}).strict()
export type KeyboardInteraction = z.infer<typeof keyboardInteractionSchema>
export const keyboardEvidenceSchema = z.object({
  version: z.literal(1), pageUrl: z.string().url(), collectedAt: z.string().datetime(),
  focusPolicy: z.enum(['painted-properties-v2', 'painted-properties-v3', 'painted-properties-v4', 'painted-properties-v5', 'painted-properties-v6',
    'painted-properties-v7', 'painted-properties-v8', 'painted-properties-v9', 'painted-properties-v10', 'painted-properties-v11', KEYBOARD_FOCUS_POLICY]).optional(),
  scope: captureObservationScopeSchema.optional(),
  complete: z.boolean(), reason: z.string().min(1).max(160), candidateCount: z.number().int().nonnegative(),
  steps: z.array(targetSchema).max(KEYBOARD_STEP_LIMIT),
  trap: z.enum(['not_observed', 'blocked', 'escaped', 'unknown']),
  limitations: z.array(z.string().min(1).max(160)).max(12),
  navigationComplete: z.boolean().optional(), interactionCount: z.number().int().nonnegative().optional(),
  interactions: z.array(keyboardInteractionSchema).max(KEYBOARD_INTERACTION_LIMIT).optional(),
}).strict()
export type KeyboardEvidence = z.infer<typeof keyboardEvidenceSchema>

/** Only declared local UI openers are activated. Mutation requests, subsequent
 * navigations and popup windows are refused through the existing route boundary. */
export async function collectKeyboardEvidence(page: Page, deadline: number,
  options: { refusalCount?: () => number } = {}): Promise<KeyboardEvidence> {
  const pageUrl = page.url(), collectedAt = new Date().toISOString()
  const priorRefusals = options.refusalCount?.() ?? 0
  let boundary: Awaited<ReturnType<typeof readOnlyInteraction>> | undefined
  const refusalCount = () => (boundary?.refusals() ?? 0) + Math.max(0, (options.refusalCount?.() ?? 0) - priorRefusals)
  let disposeState: (() => Promise<void>) | undefined
  try {
    boundary = await readOnlyInteraction(page, pageUrl)
    const state = await page.evaluateHandle(() => {
      ;(globalThis as unknown as { __name?: (fn: unknown) => unknown }).__name ??= fn => fn
      const focusableSelector = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable="true"],iframe'
      const limitations: string[] = []
      function parent(el: Element): Element | null {
        const root = el.getRootNode()
        return el.assignedSlot ?? el.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
      }
      function closest(el: Element | null, selectors: string): Element | null {
        for (let current = el; current; current = parent(current)) if (current.matches(selectors)) return current
        return null
      }
      function contains(root: Element, el: Element) {
        for (let current: Element | null = el; current; current = parent(current)) if (current === root) return true
        return false
      }
      function activeElement(): HTMLElement | null {
        let active = document.activeElement
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
        return active as HTMLElement | null
      }
      function opaque(el: Element) { return el.matches('iframe,frame') || el.tagName.includes('-') && !el.shadowRoot }
      function byId(el: Element, id: string) {
        const root = el.getRootNode()
        return root instanceof Document || root instanceof ShadowRoot ? root.getElementById(id) : null
      }
      function elements(root: Element | Document | ShadowRoot = document, limit = 20_000) {
        const pending: Array<{ children: ArrayLike<Element>; index: number }> = [{ children: root instanceof Element ? [root] : root.children, index: 0 }]
        const nodes: HTMLElement[] = [], seen = new Set<Element>()
        while (pending.length && nodes.length < limit) {
          const branch = pending[pending.length - 1]
          if (branch.index >= branch.children.length) { pending.pop(); continue }
          const current = branch.children[branch.index++]
          if (seen.has(current)) continue
          seen.add(current); nodes.push(current as HTMLElement)
          const assigned = current instanceof HTMLSlotElement ? current.assignedElements({ flatten: true }) : []
          const children = current.shadowRoot ? current.shadowRoot.children : assigned.length ? assigned : current.children
          if (children.length) pending.push({ children, index: 0 })
        }
        return { nodes, truncated: pending.some(branch => branch.index < branch.children.length) }
      }
      function sequential(el: HTMLElement) {
        if (el.tabIndex < 0 || !el.matches(focusableSelector) || el.matches(':disabled,[hidden],input[type="hidden"]') || closest(el, '[inert]')) return false
        if (el.shadowRoot?.delegatesFocus) return false
        for (let ancestor = parent(el); ancestor; ancestor = parent(ancestor)) {
          if (ancestor instanceof HTMLDetailsElement && !ancestor.open) {
            const summary = [...ancestor.children].find(child => child.tagName === 'SUMMARY')
            if (!summary || !contains(summary, el)) return false
          }
          if ((ancestor.shadowRoot || ancestor instanceof HTMLSlotElement) && ancestor.hasAttribute('tabindex') && (ancestor as HTMLElement).tabIndex < 0) return false
        }
        return el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
      }
      function tabTargets(nodes: HTMLElement[]) {
        const eligible = nodes.filter(sequential)
        // Native radio groups contribute one forward Tab stop. Their grouping
        // follows tree, form owner and name, independently of component labels.
        const groups = new Map<Node, Map<HTMLFormElement | null, Map<string, HTMLInputElement>>>()
        const groupFor = (radio: HTMLInputElement) => {
          const root = radio.getRootNode()
          if (!groups.has(root)) groups.set(root, new Map())
          const forms = groups.get(root)!
          if (!forms.has(radio.form)) forms.set(radio.form, new Map())
          return forms.get(radio.form)!
        }
        for (const el of eligible) {
          if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) continue
          const group = groupFor(el), previous = group.get(el.name)
          if (!previous || el.checked || !previous.checked && el.tabIndex > 0 && (previous.tabIndex === 0 || el.tabIndex < previous.tabIndex))
            group.set(el.name, el)
        }
        return eligible.filter(el => !(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name || groupFor(el).get(el.name) === el)
      }
      function candidatesNow() {
        const inventory = elements()
        if (inventory.truncated && !limitations.includes('document_tree_limit')) limitations.push('document_tree_limit')
        return tabTargets(inventory.nodes)
      }
      const candidates = candidatesNow()
      if (elements().nodes.some(el => el.matches('iframe,frame'))) limitations.push('embedded_frame_uninspected')
      if (candidates.length > 200) limitations.push('candidate_limit')
      const inspected = candidates.slice(0, 200)
      const properties = ['backgroundColor', 'color', 'textDecoration', 'opacity', 'transform'] as const
      const colorCanvas = document.createElement('canvas')
      colorCanvas.width = colorCanvas.height = 1
      const colorContext = colorCanvas.getContext('2d', { willReadFrequently: true })
      const colorSamples = new Map<string, number[] | null>()
      function sampleColor(color: string): number[] | null {
        if (colorSamples.has(color)) return colorSamples.get(color)!
        let sampled: number[] | null = null
        if (colorContext && CSS.supports('color', color)) {
          colorContext.clearRect(0, 0, 1, 1)
          colorContext.fillStyle = color
          colorContext.fillRect(0, 0, 1, 1)
          sampled = [...colorContext.getImageData(0, 0, 1, 1).data]
        }
        colorSamples.set(color, sampled)
        return sampled
      }
      function paintedColor(color: string): boolean | null {
        const sampled = sampleColor(color)
        return sampled ? sampled[3] > 0 : null
      }
      type Paint = { color: string; sample: number[] }
      function compositeColor(backdrop: number[], layers: Paint[]): string | null {
        if (layers[0].sample[3] === 255) return layers[0].sample.join(':')
        if (!colorContext) return null
        colorContext.fillStyle = `rgb(${backdrop[0]} ${backdrop[1]} ${backdrop[2]})`
        colorContext.fillRect(0, 0, 1, 1)
        for (let index = layers.length - 1; index >= 0; index--) {
          colorContext.fillStyle = layers[index].color
          colorContext.fillRect(0, 0, 1, 1)
        }
        return colorContext.getImageData(0, 0, 1, 1).data.join(':')
      }
      function paintedInDocument(el: Element) {
        if (!el.isConnected || !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') return false
        for (let node: Element | null = el; node; node = parent(node)) {
          const style = getComputedStyle(node)
          if (style.display === 'none' || parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden') return false
        }
        return true
      }
      function hasPaintClip(style: CSSStyleDeclaration) {
        return style.clipPath !== 'none' || style.clip !== 'auto' || style.maskImage !== 'none'
      }
      function runningAnimations(node: Element) {
        return node.getAnimations().filter(animation => animation.pending || animation.playState === 'running')
      }
      function preservesBackdropGeometry(node: Element, style: CSSStyleDeclaration) {
        if (style.transform === 'none') return true
        if (style.translate !== 'none' || style.transformStyle !== 'flat' || runningAnimations(node).length) return false
        try {
          const matrix = new DOMMatrixReadOnly(style.transform)
          // The measured boxes already share viewport coordinates. A settled
          // two-dimensional translation changes position, with unit distances.
          return matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1
        } catch { return false }
      }
      function clippedToBorderBox(node: Element, style: CSSStyleDeclaration) {
        // A rectangular inset can leave shadow paint in rounded corners or
        // between inline fragments. Only a single square-cornered box is exact.
        return /^inset\(0(?:px|%)\)$/.test(style.clipPath) && style.filter === 'none' &&
          (style.borderRadius === '0px' || style.borderRadius === '0%') && node instanceof HTMLElement && node.getClientRects().length === 1
      }
      function overlapsRoundedCorner(style: CSSStyleDeclaration, bounds: DOMRect, rect: DOMRect, outset: number) {
        const left = rect.left - outset - bounds.left, right = bounds.right - rect.right - outset
        const top = rect.top - outset - bounds.top, bottom = bounds.bottom - rect.bottom - outset
        const corners = [
          { radius: style.borderTopLeftRadius, x: left, y: top },
          { radius: style.borderTopRightRadius, x: right, y: top },
          { radius: style.borderBottomRightRadius, x: right, y: bottom },
          { radius: style.borderBottomLeftRadius, x: left, y: bottom },
        ]
        function extent(value: string, size: number) {
          if (/^\d*\.?\d+px$/.test(value)) return parseFloat(value)
          if (/^\d*\.?\d+%$/.test(value)) return size * parseFloat(value) / 100
          return Infinity
        }
        // The corner rectangles bound the curved areas before CSS scales
        // overlapping radii down. Outside those rectangles the box is filled.
        return corners.some(({ radius, x, y }) => {
          const [horizontal, vertical = horizontal] = radius.split(' ')
          return x < extent(horizontal, bounds.width) && y < extent(vertical, bounds.height)
        })
      }
      function containsFocusBand(ancestor: Element, style: CSSStyleDeclaration, bounds: DOMRect, rect: DOMRect, outset: number) {
        return ancestor.getClientRects().length === 1 && bounds.left + parseFloat(style.borderLeftWidth) <= rect.left - outset &&
          bounds.top + parseFloat(style.borderTopWidth) <= rect.top - outset &&
          bounds.right - parseFloat(style.borderRightWidth) >= rect.right + outset &&
          bounds.bottom - parseFloat(style.borderBottomWidth) >= rect.bottom + outset &&
          !overlapsRoundedCorner(style, bounds, rect, outset)
      }
      function uniformBackdrop(node: Element, outset: number): number[] | null {
        const rect = node.getBoundingClientRect()
        let backdrop: number[] | null = null
        for (let ancestor = parent(node); ancestor; ancestor = parent(ancestor)) {
          const surrounding = getComputedStyle(ancestor)
          if (hasPaintClip(surrounding) || parseFloat(surrounding.opacity) !== 1 || surrounding.filter !== 'none' || surrounding.backdropFilter !== 'none' ||
            surrounding.mixBlendMode !== 'normal' || !preservesBackdropGeometry(ancestor, surrounding) || surrounding.rotate !== 'none' ||
            surrounding.scale !== 'none' || surrounding.perspective !== 'none') return null
          const bounds = ancestor.getBoundingClientRect()
          const containsPaint = /(?:^| )(paint|strict|content)(?: |$)/.test(surrounding.contain) || surrounding.contentVisibility === 'auto'
          if ((containsPaint || surrounding.overflowX !== 'visible') && (bounds.left > rect.left - outset || bounds.right < rect.right + outset) ||
            (containsPaint || surrounding.overflowY !== 'visible') && (bounds.top > rect.top - outset || bounds.bottom < rect.bottom + outset)) return null
          if (backdrop) continue
          if (surrounding.backgroundImage !== 'none') return null
          // An outer shadow cannot intersect an outline entirely inside the
          // ancestor's border. Inset shadows can paint into that band.
          if (surrounding.boxShadow !== 'none' &&
            (/\binset\b/.test(surrounding.boxShadow) || !containsFocusBand(ancestor, surrounding, bounds, rect, outset))) return null
          const background = sampleColor(surrounding.backgroundColor)
          if (!background || background[3] !== 0 && background[3] !== 255) return null
          if (background[3] === 255) {
            if (surrounding.backgroundClip !== 'border-box' || !containsFocusBand(ancestor, surrounding, bounds, rect, outset)) return null
            backdrop = background
          }
        }
        if (!backdrop && (matchMedia('(prefers-color-scheme: dark)').matches ||
          getComputedStyle(document.documentElement).colorScheme.includes('dark') || getComputedStyle(document.body).colorScheme.includes('dark'))) return null
        // The default light browser canvas is white when ancestors are transparent.
        return backdrop ?? [255, 255, 255, 255]
      }
      function comparableBackdrop(style: CSSStyleDeclaration, node: Element, outset: number, pseudo = false): number[] | null {
        if (parseFloat(style.opacity) !== 1 ||
          style.filter !== 'none' || style.mixBlendMode !== 'normal') return null
        if (hasPaintClip(style) || pseudo && hasPaintClip(getComputedStyle(node))) return null
        return uniformBackdrop(node, outset)
      }
      function outlineSignature(style: CSSStyleDeclaration, node: Element, shadow: string, pseudo: boolean): string | null {
        const width = parseFloat(style.outlineWidth), offset = parseFloat(style.outlineOffset)
        if (['none', 'hidden'].includes(style.outlineStyle) || !(width > 0)) return 'none'
        const sample = sampleColor(style.outlineColor)
        if (!sample) return null
        if (sample[3] === 0) return 'none'
        if (offset < 0) return null
        if (!pseudo && style.outlineStyle !== 'auto' && parseFloat(style.opacity) === 1 &&
          style.mixBlendMode === 'normal' && clippedToBorderBox(node, style)) return shadow === 'none' ? 'none' : null
        // Outline overlap with another painted layer needs its own geometry.
        if (sample[3] !== 255 && (shadow !== 'none' || pseudo || style.outlineStyle === 'auto')) return null
        const backdrop = comparableBackdrop(style, node, width + offset, pseudo)
        if (!backdrop) return null
        const color = compositeColor(backdrop, [{ color: style.outlineColor, sample }])
        if (!color) return null
        if (color === backdrop.join(':')) return shadow === 'none' ? 'none' : null
        return [style.outlineStyle, width, offset, color].join(':')
      }
      function profile(el: Element, wrapperRingOnly = false) {
        const descendants = wrapperRingOnly ? { nodes: [el], truncated: false } : elements(el, 13)
        const nodes = descendants.nodes.filter(paintedInDocument)
        const styles = nodes.flatMap(node => [{ style: getComputedStyle(node), node, pseudo: false },
          ...(wrapperRingOnly ? [] : ['::before', '::after'].map(pseudo => ({ style: getComputedStyle(node, pseudo), node, pseudo: true })))
            .filter(({ style }) => !['none', 'normal'].includes(style.content) && style.display !== 'none' && style.visibility === 'visible' && parseFloat(style.opacity) !== 0)])
        let uncertainPaint = false
        function colorSignature(color: string) {
          const painted = paintedColor(color)
          if (painted === null) uncertainPaint = true
          return painted === false ? 'transparent' : color
        }
        function hasText(style: CSSStyleDeclaration, node: Element, pseudo: boolean) {
          if (!(parseFloat(style.fontSize) > 0)) return false
          const generated = /^['"](.*)['"]$/.exec(style.content)?.[1]?.trim()
          const directText = [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())
          const valueText = node instanceof HTMLInputElement ? Boolean(node.value) || ['submit', 'reset'].includes(node.type)
            : node instanceof HTMLTextAreaElement ? Boolean(node.value)
              : node instanceof HTMLSelectElement && [...node.selectedOptions].some(option => option.textContent?.trim())
          return Boolean(pseudo ? generated : node instanceof HTMLElement && (directText || valueText))
        }
        function shadowSignature(shadow: string) {
          if (shadow === 'none') return 'none'
          const colors = shadow.match(/(?:rgba?|hsla?|color|lab|lch|oklab|oklch)\([^)]*\)/g)
          if (!colors || colors.some(color => paintedColor(color) === null)) uncertainPaint = true
          else if (colors.every(color => paintedColor(color) === false)) return 'none'
          return shadow
        }
        function boxShadowSignature(style: CSSStyleDeclaration, node: Element, pseudo: boolean) {
          const shadow = shadowSignature(style.boxShadow)
          if (shadow === 'none' || pseudo) return shadow
          // A sharp, centered outer shadow paints outside its border box only.
          const layers = shadow.split(/,(?![^()]*\))/).map(layer => layer.trim()).filter(layer => shadowSignature(layer) !== 'none')
          if (clippedToBorderBox(node, style)) {
            const inset = layers.filter(layer => /\binset\b/.test(layer)).join(', ')
            if (inset && wrapperRingOnly) uncertainPaint = true
            return inset || 'none'
          }
          const rings = layers.map(layer => /^([a-z]+\([^()]*\))\s+0px 0px 0px (-?[\d.]+)px$/i.exec(layer))
          if (!rings.every(ring => ring !== null)) {
            if (wrapperRingOnly) uncertainPaint = true
            return shadow
          }
          // Only sharp, centered shadows have constant paint within these bands.
          const paints: Array<Paint & { spread: number }> = []
          let opaqueCoverage = 0
          for (const ring of rings) {
            const spread = Number(ring[2])
            if (spread <= opaqueCoverage) continue
            const sample = sampleColor(ring[1])
            if (!sample) { uncertainPaint = true; return shadow }
            paints.push({ spread, color: ring[1], sample })
            if (sample[3] === 255) opaqueCoverage = spread
          }
          if (!paints.length) return 'none'
          const translucent = paints.some(paint => paint.sample[3] !== 255)
          if (translucent && paints.length > 12) { uncertainPaint = true; return shadow }
          const spreads = paints.map(paint => paint.spread)
          const edges = translucent ? [...new Set(spreads)].sort((left, right) => left - right) : spreads
          const backdrop = comparableBackdrop(style, node, edges[edges.length - 1])
          if (!backdrop) { uncertainPaint = true; return shadow }
          const bands: Array<{ end: number; color: string }> = []
          for (const [index, end] of edges.entries()) {
            const color = translucent ? compositeColor(backdrop, paints.filter(paint => paint.spread >= end)) : paints[index].sample.join(':')
            if (!color) { uncertainPaint = true; return shadow }
            const previous = bands.at(-1)
            if (previous?.color === color) previous.end = end
            else bands.push({ end, color })
          }
          if (bands.at(-1)?.color === backdrop.join(':')) bands.pop()
          return bands.length ? bands.map(band => `${band.end}:${band.color}`).join(',') : 'none'
        }
        function signature({ style, node, pseudo }: { style: CSSStyleDeclaration; node: Element; pseudo: boolean }) {
          const shadow = boxShadowSignature(style, node, pseudo)
          const outline = outlineSignature(style, node, shadow, pseudo)
          if (outline === null) uncertainPaint = true
          if (wrapperRingOnly) return [shadow, outline].join('|')
          const borders = (['Top', 'Right', 'Bottom', 'Left'] as const).map(side => {
            const line = style[`border${side}Style`], width = style[`border${side}Width`], color = style[`border${side}Color`]
            if (['none', 'hidden'].includes(line) || !(parseFloat(width) > 0)) return 'none'
            const painted = paintedColor(color)
            if (painted === null) uncertainPaint = true
            return painted === false ? 'none' : [line, width, color].join(':')
          })
          // Declared colors do not paint an absent border, decoration or box.
          // Pseudo-elements use their own resolved dimensions, not the parent's.
          const rect = node.getBoundingClientRect()
          const emptyBackground = pseudo ? style.display !== 'inline' && (
            [style.width, style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].every(value => parseFloat(value) === 0) ||
            [style.height, style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth].every(value => parseFloat(value) === 0)
          ) : rect.width === 0 || rect.height === 0
          const svg = !pseudo && (node instanceof SVGGeometryElement || node instanceof SVGTextContentElement &&
            [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()))
          const svgPaint = svg ? [
            style.fill === 'none' || rect.width === 0 || rect.height === 0 ? 'none' : colorSignature(style.fill),
            style.stroke === 'none' || !(parseFloat(style.strokeWidth) > 0) || rect.width === 0 && rect.height === 0
              ? 'none' : colorSignature(style.stroke),
          ] : []
          const text = hasText(style, node, pseudo)
          return [outline, shadow, ...borders, ...svgPaint, text ? shadowSignature(style.textShadow) : 'none', ...properties.map(key => {
            // Chromium paints glyphs with text-fill-color, which can override
            // color. Empty boxes and fixed-fill icons do not paint that property.
            if (key === 'color') return text ? colorSignature(style.webkitTextFillColor || style.color) : 'none'
            if (key === 'backgroundColor') return emptyBackground ? 'transparent' : colorSignature(style[key])
            if (key === 'textDecoration') {
              const decoratedText = text || !pseudo && styles.some(child => contains(node, child.node) && hasText(child.style, child.node, child.pseudo))
              if (!decoratedText || style.textDecorationLine === 'none') return 'none'
              const color = colorSignature(style.textDecorationColor)
              return color === 'transparent' ? 'none' : [style.textDecorationLine, style.textDecorationStyle, color, style.textDecorationThickness].join(':')
            }
            return style[key]
          })].join('|')
        }
        const recorded = styles.map(signature).join(';')
        return { signature: recorded, uncertainPaint,
          // The element's animation list omits generated content. Preserve the
          // conservative check for pseudo-elements without walking their subtree.
          unstable: styles.some(({ style, pseudo }) => style.animationName !== 'none' ||
            pseudo && style.transitionDuration.split(',').some(duration => parseFloat(duration) > 0)) ||
            nodes.some(node => runningAnimations(node).length > 0),
          truncated: descendants.truncated }
      }
      function selector(el: Element): string {
        const parts: string[] = []
        const root = el.getRootNode()
        for (let current: Element | null = el; current && current !== document.documentElement; current = current.parentElement) {
          if (current.id && (root as Document | ShadowRoot).querySelectorAll('#' + CSS.escape(current.id)).length === 1) {
            parts.unshift('#' + CSS.escape(current.id)); break
          }
          const siblings = [...(current.parentElement ?? root as ShadowRoot).children].filter(sibling => sibling.tagName === current!.tagName)
          parts.unshift(current.tagName.toLowerCase() + ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')')
        }
        const local = parts.join(' > ')
        return root instanceof ShadowRoot ? selector(root.host) + ' >>> ' + local : local
      }
      function visible(el: Element) {
        const style = getComputedStyle(el)
        return paintedInDocument(el) && style.display !== 'none' && !closest(el, '[hidden],[aria-hidden="true"]')
      }
      function hasUncoveredHit(el: Element) {
        // Try the center first, then inset points for partially covered or
        // irregular controls. Hit testing cannot establish painted visibility.
        const points = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]]
        for (const rect of Array.from(el.getClientRects()).slice(0, 4)) {
          const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right)
          const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom)
          if (left >= right || top >= bottom) continue
          for (const [column, row] of points) {
            const x = left + (right - left) * column, y = top + (bottom - top) * row
            let hit = document.elementFromPoint(x, y)
            // Document-level hits can be retargeted to an open shadow host.
            while (hit && hit !== el && hit.shadowRoot && contains(hit, el)) {
              const inner = hit.shadowRoot.elementFromPoint(x, y)
              if (inner === hit) break
              hit = inner
            }
            if (hit && contains(el, hit)) return true
          }
        }
        return false
      }
      function identity(el: Element) {
        const rect = el.getBoundingClientRect()
        const name = el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).slice(0, 8)
          .map(id => byId(el, id)?.textContent ?? '').join(' ').trim() ||
          ('labels' in el ? (el as HTMLInputElement).labels?.[0]?.textContent : null) ||
          (el.matches('input,textarea,select,[contenteditable],dialog,[role="dialog"],[role="menu"]') ? el.tagName.toLowerCase() : el.textContent) || el.tagName.toLowerCase()
        return { selector: selector(el), label: name.trim().replace(/\s+/g, ' ').slice(0, 160),
          rect: { x: Math.max(0, Math.min(1, rect.x / innerWidth)), y: Math.max(0, Math.min(1, rect.y / innerHeight)),
            width: Math.max(0, Math.min(1, (Math.min(innerWidth, rect.right) - Math.max(0, rect.left)) / innerWidth)),
            height: Math.max(0, Math.min(1, (Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top)) / innerHeight)) } }
      }
      function focusBaseline(el: Element) {
        const wrapper = parent(el)
        return { focusedAtRegistration: el === activeElement(), ...profile(el),
          wrapper: wrapper && !wrapper.matches('html,body') && paintedInDocument(wrapper)
            ? { node: wrapper, focused: wrapper.matches(':focus-within'), ...profile(wrapper, true) } : null }
      }
      function wrapperIndicator(active: Element, before: ReturnType<typeof focusBaseline>['wrapper']): z.infer<typeof targetSchema>['indicator'] {
        if (!before || before.node !== parent(active) || !before.node.matches(':focus-within')) return 'missing'
        const wrapper = before.node, after = profile(wrapper, true)
        if (before.signature === after.signature && before.uncertainPaint === after.uncertainPaint) return 'missing'
        if (before.uncertainPaint || after.uncertainPaint) return 'unknown'
        const controls = elements(wrapper, 13)
        const shared = controls.truncated || controls.nodes.some(node => node !== active &&
          (opaque(node) || node.matches(focusableSelector + ',[role^="menuitem"]') && !node.matches(':disabled') && paintedInDocument(node)))
        const bounds = wrapper.getBoundingClientRect(), rect = active.getBoundingClientRect()
        const surrounds = bounds.left <= rect.left && bounds.right >= rect.right && bounds.top <= rect.top && bounds.bottom >= rect.bottom
        return before.focused || before.unstable || after.unstable || shared || !surrounds ? 'unknown' : 'styled'
      }
      const baseline = new Map(inspected.map((el, index) => [el, { id: index + 1, domOrder: index, ...focusBaseline(el) }]))
      let nextId = baseline.size + 1
      const initialDialog = closest(activeElement(), 'dialog[open],[role="dialog"],[role="alertdialog"]')
      function sample() {
        const active = activeElement()
        if (!active || active === document.body || active === document.documentElement) return null
        if (opaque(active)) return { unknown: true as const, opaque: true as const }
        const before = baseline.get(active)
        if (!before) return { unknown: true as const }
        const identity = selector(active)
        if (identity.length > 2000) return { unknown: true as const }
        const after = profile(active), style = getComputedStyle(active)
        const indicator = before.signature !== after.signature ? 'styled' : wrapperIndicator(active, before.wrapper)
        const uncertain = before.unstable || after.unstable || before.truncated || after.truncated ||
          before.uncertainPaint || after.uncertainPaint || !paintedInDocument(active) || !hasUncoveredHit(active) ||
          !active.matches(':focus-visible') || parseFloat(style.opacity) === 0 ||
          before.focusedAtRegistration ||
          (indicator === 'missing' && active.matches('textarea,[contenteditable="true"],input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"])'))
        return { id: before.id, ...describe(active), domOrder: before.domOrder, tabIndex: active.tabIndex,
          indicator: uncertain ? 'unknown' as const : indicator,
        }
      }
      async function sampleSettled(waitMs: number) {
        const first = sample()
        const active = activeElement()
        if (waitMs <= 0 || !active || !first || 'unknown' in first || first.indicator !== 'unknown') return first
        const wrapper = parent(active)
        const nodes = elements(active, 13).nodes
        if (wrapper && !wrapper.matches('html,body')) nodes.push(wrapper as HTMLElement)
        const moving = nodes.flatMap(runningAnimations)
        for (let ancestor = wrapper && parent(wrapper), depth = 0; ancestor && depth < 24; ancestor = parent(ancestor), depth++) {
          moving.push(...runningAnimations(ancestor).filter(animation => animation instanceof CSSTransition && animation.transitionProperty === 'transform'))
        }
        if (!moving.length || moving.some(animation => {
          if (!(animation instanceof CSSTransition) || !animation.effect || animation.playbackRate <= 0) return true
          const endTime = animation.effect.getComputedTiming().endTime
          if (typeof endTime !== 'number') return true
          const time = typeof animation.currentTime === 'number' ? animation.currentTime : 0
          const remaining = (endTime - time) / animation.playbackRate
          return !Number.isFinite(remaining) || remaining > waitMs
        })) return first
        // Observe the actual settled paint on the same control. Long motions
        // and uncertain paint stay unresolved, and loss of focus ends the walk.
        let timer: ReturnType<typeof setTimeout> | undefined
        let focusMoved = false
        const onBlur = () => { focusMoved = true }
        active.addEventListener('blur', onBlur, { once: true })
        try {
          await Promise.race([Promise.allSettled(moving.map(animation => animation.finished)),
            new Promise<void>(resolve => { timer = setTimeout(resolve, waitMs) })])
        } finally {
          clearTimeout(timer)
          active.removeEventListener('blur', onBlur)
        }
        return !focusMoved && active === activeElement() ? sample() : { unknown: true as const }
      }
      const describe = identity
      function dialogState() {
        const dialog = closest(activeElement(), 'dialog[open],[role="dialog"],[role="alertdialog"]') ??
          elements().nodes.filter(el => el.matches('dialog[open],[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]'))
            .find(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible')
        // Activation may dismiss a dialog regardless of its label language. A
        // navigation-only probe cannot establish that outcome by clicking it.
        return dialog ? { selector: selector(dialog), dismissControl: elements(dialog).nodes.filter(el => el.matches('button,[role="button"]'))
          .some(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0) } : null
      }
      function safeTrigger(el: HTMLElement) {
        const ids = (el.getAttribute('aria-controls') || el.getAttribute('popovertarget') || '').trim().split(/\s+/).filter(Boolean)
        const controlled = ids.length === 1 ? byId(el, ids[0]) : null
        return (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') && el.tagName !== 'A' &&
          !(el instanceof HTMLButtonElement && (el.form !== null && el.type !== 'button' || el.type === 'reset')) &&
          !closest(el, '[role="menu"],[role="menubar"],[role="toolbar"],[role="dialog"],dialog') && !el.matches(':disabled,[aria-disabled="true"]') &&
          !/\b(delete|remove|purchase|pay|checkout|submit|send|confirm|accept|agree|consent|upload|download|logout)\b|sign\s*out|log\s*out/i.test(describe(el).label) &&
          ids.length <= 1 && !controlled?.matches('form,input,select,textarea,iframe,[role="alertdialog"]')
      }
      const openers = elements().nodes.filter(el => el.matches('button,[role="button"],[aria-haspopup],[popovertarget],[aria-expanded][aria-controls]'))
        .filter(visible).slice(0, 200).flatMap(el => {
        const popup = el.getAttribute('aria-haspopup')?.toLowerCase()
        const ids = (el.getAttribute('aria-controls') || el.getAttribute('popovertarget') || '').trim().split(/\s+/).filter(Boolean)
        const controlled = ids.length === 1 ? byId(el, ids[0]) : null
        const role = controlled?.getAttribute('role')
        const kind = popup === 'dialog' || controlled?.tagName === 'DIALOG' || role === 'dialog' ? 'dialog' as const
          : popup === 'menu' || popup === 'true' || role === 'menu' ? 'menu' as const
            : (el.hasAttribute('aria-expanded') || el.hasAttribute('popovertarget')) && controlled ? 'disclosure' as const : null
        if (!kind) return []
        const safe = safeTrigger(el)
        return [{ el, kind, controlledId: ids[0] ?? null, safe }]
      })
      function trigger(index: number) { return openers[index]?.el }
      function popupFor(index: number) {
        const opener = openers[index]
        const related = opener?.controlledId ? byId(opener.el, opener.controlledId) : null
        if (related) return visible(related) ? related : null
        const candidates = elements(opener.el.getRootNode() as Document | ShadowRoot).nodes.filter(el => el.matches(opener.kind === 'dialog' ? 'dialog[open],[role="dialog"]' : '[role="menu"]')).filter(visible)
        return candidates.length === 1 ? candidates[0] : null
      }
      function registerPopup(index: number) {
        const root = popupFor(index)
        if (!root) return
        for (const [order, el] of elements(root).nodes.filter(el => el === root || el.matches(focusableSelector + ',[role^="menuitem"]')).slice(0, 200).entries()) {
          if (!baseline.has(el as HTMLElement)) baseline.set(el as HTMLElement, { id: nextId++, domOrder: order, ...focusBaseline(el) })
        }
      }
      function popupState(index: number) {
        const root = popupFor(index), opener = trigger(index)
        const active = activeElement()
        const descendantId = active?.getAttribute('aria-activedescendant')
        const descendant = active && descendantId ? byId(active, descendantId) : null
        const effective = descendant && active && root && contains(root, active) && contains(root, descendant) && visible(descendant) ? descendant : active
        const inventory = root ? elements(root) : { nodes: [], truncated: false }
        const contents = inventory.nodes
        const items = contents.filter(el => el.matches('[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]'))
          .filter(el => visible(el) && closest(el, '[role="menu"]') === root)
        const tabbable = tabTargets(contents.filter(visible))
        return { popup: root ? describe(root) : null, truncated: inventory.truncated,
          opaqueFocus: Boolean(active && opaque(active)),
          supported: Boolean(root && (openers[index].kind === 'disclosure' || openers[index].kind === 'menu' && root.getAttribute('role') === 'menu' ||
            openers[index].kind === 'dialog' && (root.tagName === 'DIALOG' || root.getAttribute('role') === 'dialog'))),
          modal: Boolean(root && (root.getAttribute('aria-modal') === 'true' || root.matches(':modal'))),
          inside: Boolean(root && effective && contains(root, effective)),
          item: effective && items.includes(effective as HTMLElement) ? describe(effective).selector : null,
          itemCount: items.length, orientation: root?.getAttribute('aria-orientation') ?? 'vertical',
          externalOwnership: Boolean(root?.getAttribute('aria-owns')), tabCount: tabbable.length, tabSelectors: tabbable.slice(0, 200).map(el => selector(el)),
          target: sample(), activeSelector: active && active !== document.body ? describe(active).selector : null,
          triggerConnected: Boolean(opener?.isConnected && visible(opener)), restored: active === opener,
          focusLost: !active || active === document.body || active === document.documentElement || !visible(active) }
      }
      return { count: candidates.length, limitations, sample, sampleSettled, dialogState, openers, trigger,
        opener: (index: number) => ({ ...describe(trigger(index)), kind: openers[index].kind, safe: openers[index].safe && safeTrigger(trigger(index)),
          visible: visible(trigger(index)), open: Boolean(popupFor(index)) }),
        registerPopup, popupState,
        inventoryUnchanged: () => {
          const current = candidatesNow()
          return candidates.length === current.length && inspected.every((el, index) => el === current[index]) && !initialDialog
        } }
    })
    disposeState = () => state.dispose()
    const initial = await state.evaluate(value => ({ count: value.count, limitations: value.limitations }))
    if (priorRefusals) initial.limitations.push('initial_resources_unavailable')
    const steps: KeyboardEvidence['steps'] = []
    let complete = false, reason = 'step_limit', trap: KeyboardEvidence['trap'] = 'not_observed'
    let opaqueFocusReached = false
    const interactions: KeyboardInteraction[] = []
    const visited = new Set<number>()
    async function inspectExit() {
      if (opaqueFocusReached) { trap = 'unknown'; reason = 'focus_scope_changed'; return }
      const dialog = await state.evaluate(value => value.dialogState())
      await page.keyboard.press('Shift+Tab')
      const reverse = await state.evaluate(value => value.sample())
      await page.keyboard.press('Escape')
      const afterEscape = await state.evaluate(value => ({ target: value.sample(), dialog: value.dialogState() }))
      const exited = dialog && afterEscape.dialog?.selector !== dialog.selector
      if (exited) { trap = 'escaped'; reason = 'dialog_dismissed' }
      else if (reverse && !('unknown' in reverse) && visited.has(reverse.id) && afterEscape.target && !('unknown' in afterEscape.target) &&
        visited.has(afterEscape.target.id) && visited.size < initial.count && !dialog?.dismissControl) {
        trap = 'blocked'; reason = 'focus_cycle_persisted'
      } else { trap = 'unknown'; reason = dialog?.dismissControl ? 'dialog_requires_activation' : 'focus_cycle_unresolved' }
    }
    let focusSettleBudgetMs = FOCUS_SETTLE_BUDGET_MS
    for (let index = 0; index < KEYBOARD_STEP_LIMIT; index++) {
      if (Date.now() >= deadline) { reason = 'deadline_exhausted'; break }
      await page.keyboard.press('Tab')
      const started = Date.now()
      const waitMs = Math.max(0, Math.min(MAX_FOCUS_SETTLE_MS, focusSettleBudgetMs, deadline - started))
      const target = await state.evaluate((value, wait) => value.sampleSettled(wait), waitMs)
      focusSettleBudgetMs -= Date.now() - started
      if (Date.now() >= deadline) { reason = 'deadline_exhausted'; break }
      if (!target) {
        if (await state.evaluate(value => value.dialogState())) { await inspectExit(); break }
        complete = !opaqueFocusReached && visited.size === initial.count && await state.evaluate(value => value.inventoryUnchanged())
        reason = complete ? 'document_boundary_observed' : opaqueFocusReached ? 'focus_scope_changed' : 'unvisited_controls'
        break
      }
      if ('unknown' in target) {
        // Keep the Tab and time bounds across opaque scopes. Later controls
        // can still provide exact evidence, but the full sequence stays unknown.
        if (target.opaque && refusalCount() === 0) { opaqueFocusReached = true; continue }
        reason = 'focus_scope_changed'; break
      }
      if (visited.has(target.id)) {
        await inspectExit()
        break
      }
      visited.add(target.id)
      steps.push(target)
    }
    const navigationComplete = complete && refusalCount() === 0
    const initiallyRefused = refusalCount() > 0
    if (initiallyRefused) { complete = false; reason = 'scanner_boundary_refused'; initial.limitations.push('protected_action_refused') }
    if (initial.limitations.length) complete = false
    if (complete && steps.some(step => step.indicator === 'unknown')) {
      complete = false; reason = 'focus_indicator_unresolved'
    }
    const openerCount = await state.evaluate(value => value.openers.length)
    async function settle() {
      if (Date.now() < deadline) await page.waitForTimeout(Math.min(40, deadline - Date.now()))
    }
    async function observe(index: number) {
      await settle()
      return state.evaluate((value, i) => value.popupState(i), index)
    }
    async function waitForPopup(index: number, open: boolean) {
      const until = Math.min(deadline, Date.now() + 600)
      let observed = await observe(index)
      while (Boolean(observed.popup) !== open && Date.now() < until) observed = await observe(index)
      return observed
    }
    for (let index = 0; index < Math.min(openerCount, KEYBOARD_INTERACTION_LIMIT); index++) {
      const opener = await state.evaluate((value, i) => value.opener(i), index)
      if (opener.selector.length > 2000) continue
      const result: KeyboardInteraction = { kind: opener.kind, trigger: { selector: opener.selector, label: opener.label, rect: opener.rect }, popup: null,
        openedBy: 'none', reason: 'not_exercised', entry: 'unknown', arrows: 'not_applicable', containment: 'not_applicable',
        escape: 'unknown', restoration: 'unknown', complete: false, steps: [] }
      interactions.push(result)
      if (initiallyRefused) { result.reason = 'scanner_boundary_refused'; break }
      if (!opener.safe || !opener.visible || opener.open) {
        result.reason = opener.open ? 'popup_already_open' : 'unsafe_or_unsupported_trigger'; continue
      }
      if (Date.now() >= deadline) { result.reason = 'deadline_exhausted'; break }
      if (!navigationComplete && !steps.some(step => step.selector === opener.selector)) {
        result.reason = 'trigger_not_exercised'; continue
      }
      const refusedBefore = refusalCount()
      let disposeTrigger: (() => Promise<void>) | undefined
      try {
        const handle = await state.evaluateHandle((value, i) => value.trigger(i), index)
        disposeTrigger = () => handle.dispose()
        const locator = handle.asElement()
        if (!locator) { result.reason = 'trigger_removed'; break }
        const timeout = () => Math.max(1, Math.min(600, deadline - Date.now()))
        const wasReached = steps.some(step => step.selector === opener.selector)
        if (wasReached) {
          await locator.focus()
          await locator.press('Enter', { timeout: timeout() })
          if ((await waitForPopup(index, true)).popup) result.openedBy = 'enter'
          else if (Date.now() < deadline && refusalCount() === refusedBefore) {
            await locator.press('Space', { timeout: timeout() })
            if ((await waitForPopup(index, true)).popup) result.openedBy = 'space'
          }
        }
        if (result.openedBy === 'none' && Date.now() < deadline && refusalCount() === refusedBefore) {
          await locator.click({ timeout: timeout() })
          if ((await waitForPopup(index, true)).popup) result.openedBy = 'pointer'
        }
        if (result.openedBy === 'none') {
          result.reason = refusalCount() !== refusedBefore ? 'scanner_boundary_refused' : 'opening_not_observed'
          if (result.reason === 'scanner_boundary_refused') break
          continue
        }
        await state.evaluate((value, i) => value.registerPopup(i), index)
        let opened = await observe(index)
        if (!opened.popup || opened.popup.selector.length > 2000 || !opened.supported || opened.externalOwnership || opened.truncated) {
          result.reason = 'popup_scope_unresolved'; break
        }
        result.popup = opened.popup
        const popupSelector = opened.popup.selector
        let focusScopeUnresolved = false, menuScopeComplete = true
        const record = (sample: typeof opened) => {
          const target = sample.target
          if (sample.inside && target && 'unknown' in target) focusScopeUnresolved = true
          if (target && !('unknown' in target) && sample.inside && result.steps.length < INTERACTION_STEP_LIMIT &&
            !result.steps.some(step => step.selector === target.selector)) result.steps.push(target)
        }
        record(opened)
        if (result.kind === 'menu') {
          result.entry = opened.item ? 'inside' : 'outside'
          if (opened.itemCount > 1 && opened.item) {
            const visited = new Set([opened.item])
            let current = opened, unresolved = false
            for (let step = 0; step < Math.min(INTERACTION_STEP_LIMIT - 2, opened.itemCount - 1) && Date.now() < deadline; step++) {
              await page.keyboard.press(opened.orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown')
              const next = await observe(index); record(next)
              if (!next.item || next.popup?.selector !== popupSelector) { unresolved = true; break }
              current = next
              if (visited.has(next.item)) break
              visited.add(next.item)
            }
            await page.keyboard.press(opened.orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp')
            const previous = await observe(index); record(previous)
            result.arrows = unresolved || !previous.item || previous.popup?.selector !== popupSelector ? 'unknown'
              : visited.size === 1 && previous.item === opened.item ? 'stuck'
                : visited.size > 1 && previous.item !== current.item ? 'moved' : 'unknown'
            menuScopeComplete = visited.size === opened.itemCount
          }
        } else if (result.kind === 'dialog') {
          result.entry = opened.inside ? 'inside' : 'outside'
          if (opened.modal) {
            result.containment = 'unknown'
            const visited = new Set<string>()
            for (let step = 0; step < Math.min(INTERACTION_STEP_LIMIT - 2, opened.tabCount + 2) && Date.now() < deadline; step++) {
              await page.keyboard.press('Tab')
              const sampled = await observe(index); record(sampled)
              if (sampled.popup?.selector !== popupSelector || sampled.opaqueFocus) break
              if (!sampled.inside && sampled.activeSelector) { result.containment = 'escaped'; break }
              if (sampled.inside && sampled.activeSelector) {
                if (visited.has(sampled.activeSelector)) break
                visited.add(sampled.activeSelector)
              }
            }
            await page.keyboard.press('Shift+Tab')
            let reverse = await observe(index); record(reverse)
            if (!reverse.activeSelector && reverse.popup) {
              await page.keyboard.press('Shift+Tab'); reverse = await observe(index); record(reverse)
            }
            if (reverse.popup?.selector === popupSelector && reverse.activeSelector && !reverse.inside) result.containment = 'escaped'
            else if (result.containment !== 'escaped' && !reverse.opaqueFocus && reverse.inside && opened.tabCount > 0 &&
              opened.tabSelectors.every(selector => visited.has(selector))) result.containment = 'contained'
          }
        } else {
          result.entry = 'unknown'
          for (let step = 0; step < 3 && Date.now() < deadline; step++) {
            await page.keyboard.press('Tab'); const sampled = await observe(index); record(sampled)
            if (sampled.inside) { result.entry = 'inside'; break }
          }
        }
        if (Date.now() >= deadline) { result.reason = 'deadline_exhausted'; break }
        await page.keyboard.press('Escape')
        const closed = await waitForPopup(index, false)
        result.escape = closed.popup ? 'remained' : 'closed'
        result.restoration = closed.popup ? 'unknown' : !closed.triggerConnected ? 'removed' : closed.restored ? 'trigger' : closed.focusLost ? 'lost' : 'other'
        result.reason = refusalCount() !== refusedBefore ? 'scanner_boundary_refused' : result.restoration === 'other' || result.restoration === 'removed' ? 'restoration_requires_review' : 'interaction_observed'
        if (result.kind === 'disclosure' && closed.popup && result.reason !== 'scanner_boundary_refused') {
          // Cleanup uses only the same declared toggle. This happens after the
          // Escape/focus observation and cannot establish focus restoration.
          await locator.focus(); await locator.press('Enter', { timeout: timeout() })
          opened = await waitForPopup(index, false)
          result.reason = opened.popup ? 'popup_remained_open' : 'disclosure_toggled_closed'
        }
        if (refusalCount() !== refusedBefore) result.reason = 'scanner_boundary_refused'
        result.complete = !focusScopeUnresolved && menuScopeComplete && refusalCount() === refusedBefore && result.openedBy !== 'pointer' && result.entry === 'inside' &&
          !['unknown'].includes(result.arrows) && result.containment !== 'unknown' &&
          (result.kind === 'disclosure' ? !opened.popup || result.escape === 'closed' : result.escape === 'closed' && result.restoration === 'trigger')
        if (closed.popup && result.kind !== 'disclosure' || result.reason === 'popup_remained_open' || result.reason === 'scanner_boundary_refused') break
      } catch {
        result.reason = refusalCount() !== refusedBefore ? 'scanner_boundary_refused' : Date.now() >= deadline ? 'deadline_exhausted' : 'interaction_interrupted'
        break
      } finally {
        await disposeTrigger?.().catch(() => undefined)
      }
    }
    if (refusalCount() > 0 && interactions.length === 0 && !initiallyRefused) {
      complete = false; reason = 'scanner_boundary_refused'; initial.limitations.push('protected_action_refused')
    }
    if (openerCount > interactions.length || interactions.some(interaction => !interaction.complete)) {
      complete = false
      if (reason === 'document_boundary_observed') reason = 'interaction_scope_incomplete'
    }
    if (interactions.some(interaction => interaction.steps.some(step => step.indicator === 'unknown'))) {
      complete = false
      if (reason === 'document_boundary_observed') reason = 'focus_indicator_unresolved'
    }
    const capture = auditPageObservation(page)
    return keyboardEvidenceSchema.parse({ version: 1, focusPolicy: KEYBOARD_FOCUS_POLICY, pageUrl, collectedAt, complete, reason, navigationComplete,
      ...(capture && !capture.restricted && capture.scope.finalUrl === pageUrl ? { scope: capture.scope } : {}),
      candidateCount: initial.count, steps, trap, limitations: initial.limitations,
      interactionCount: openerCount, interactions })
  } finally {
    await disposeState?.().catch(() => undefined)
    await boundary?.dispose()
  }
}
