'use client'

import { useEffect, useState, type RefObject } from 'react'

/** Load once as a section approaches the viewport. Keep its space reserved before then. */
export function useNearViewport(anchor: RefObject<HTMLElement | null>, eager = false, rootMargin = '600px 0px') {
  const [near, setNear] = useState(eager)

  useEffect(() => {
    if (near) return
    const element = anchor.current
    if (!element || typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      setNear(true)
    }, { rootMargin })
    observer.observe(element)
    return () => observer.disconnect()
  }, [anchor, near, rootMargin])

  return near
}
