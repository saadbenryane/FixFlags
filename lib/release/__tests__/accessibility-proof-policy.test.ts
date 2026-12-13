import { describe, expect, it } from 'vitest'
import type { Result } from 'axe-core'
import { accessibilityFailures } from '../../../e2e/accessibility-failures'
import { BRAND_HEX } from '@/lib/design/brand-spec'

const violation = (id: string, data: Record<string, unknown> = {}) => ({
  id, nodes: [{ target: ['button'], any: [{ id: 'color-contrast', data }] }],
}) as unknown as Result
const lowContrast = { fgColor: BRAND_HEX.background, bgColor: BRAND_HEX.primary, contrastRatio: 3.13 }

describe('release accessibility checks', () => {
  it('reports white text on orange alongside all other violations', () => {
    const orange = violation('color-contrast', lowContrast)
    orange.nodes.push(violation('color-contrast', { ...lowContrast, fgColor: BRAND_HEX.gray200 }).nodes[0])
    expect(accessibilityFailures([orange, violation('aria-prohibited-attr'), violation('color-contrast')]))
      .toEqual(['color-contrast: button', 'color-contrast: button', 'aria-prohibited-attr: button', 'color-contrast: button'])
  })
})
