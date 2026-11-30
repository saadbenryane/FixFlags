/** Measures the capacity held by one execution attempt using a monotonic clock. */
export function createBrowserCapacityMeter() {
  let open = 0
  let closedMs = 0
  return {
    reserve() {
      const startedAt = performance.now()
      open++
      return () => {
        closedMs += performance.now() - startedAt
        open--
      }
    },
    snapshot() {
      return { occupiedMs: Math.round(closedMs), complete: open === 0 }
    },
  }
}

export type BrowserCapacityMeter = ReturnType<typeof createBrowserCapacityMeter>
