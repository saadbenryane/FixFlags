'use client'

import { useRef } from 'react'
import { useTheme } from 'next-themes'
import { Toaster } from 'sonner'
import { useFocusYield } from './useFocusYield'

export function Notifications() {
  const { resolvedTheme } = useTheme()
  const root = useRef<HTMLElement>(null)
  useFocusYield(root, '[data-sonner-toast][data-visible="true"]')
  const offset = { bottom: 'calc(var(--bottom-notice-inset, 0px) + 16px)' }
  return <Toaster ref={root} theme={resolvedTheme === 'dark' ? 'dark' : 'light'} position="bottom-right" offset={offset} mobileOffset={offset} />
}
