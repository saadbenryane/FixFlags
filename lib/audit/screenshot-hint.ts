import type { ProviderScreenshot } from './provider-screenshot'

export type ScreenshotHint = 'no-screenshot' | 'desktop-only' | 'mobile-only' | 'desktop-and-mobile'

export function getScreenshotHint(desktop: ProviderScreenshot | null, mobile: ProviderScreenshot | null): ScreenshotHint {
  if (desktop && mobile) return 'desktop-and-mobile'
  if (desktop) return 'desktop-only'
  if (mobile) return 'mobile-only'
  return 'no-screenshot'
}
