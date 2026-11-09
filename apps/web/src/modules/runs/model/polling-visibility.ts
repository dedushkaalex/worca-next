/** Browser-only polling effects; `lib/` stays pure, so these live in `model/`. */

export const isVisible = (): boolean => document.visibilityState !== "hidden"

export const subscribeVisibility = (onChange: () => void): (() => void) => {
  document.addEventListener("visibilitychange", onChange)

  return () => {
    document.removeEventListener("visibilitychange", onChange)
  }
}
