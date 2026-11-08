/** Shared polling primitives for the list (5 s) and detail (3 s) hooks: one
 *  retry ladder, one visibility rule and one timer cleanup. */

export const RETRY_DELAYS_MS = [3000, 6000, 12000, 30000] as const

const LAST_RETRY_DELAY_MS = RETRY_DELAYS_MS.at(-1) ?? 30_000

/** Clamped ladder lookup; the fallback only satisfies the noUnchecked index. */
export const retryDelayAt = (index: number): number =>
  RETRY_DELAYS_MS.at(Math.max(0, Math.min(index, RETRY_DELAYS_MS.length - 1))) ??
  LAST_RETRY_DELAY_MS

/** One freshness rule for both hooks: a snapshot is stale once the configured
 *  interval has elapsed since the last successful fetch. */
export const isStale = (lastSuccessAt: number | undefined, intervalMs: number): boolean =>
  lastSuccessAt !== undefined && Date.now() - lastSuccessAt >= intervalMs

export const isVisible = (): boolean => document.visibilityState !== "hidden"

export const subscribeVisibility = (onChange: () => void): (() => void) => {
  document.addEventListener("visibilitychange", onChange)

  return () => {
    document.removeEventListener("visibilitychange", onChange)
  }
}
