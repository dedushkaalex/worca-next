const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

const monthDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" })

const monthDayYear = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
})

const absolute = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" })

const clock = new Intl.DateTimeFormat("en", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

/** Relative time in the list/detail copy: `just now`, `2 min ago`, `3h ago`,
 *  then a calendar date (`Sep 12`, `Sep 12, 2025`). Values from the future read
 *  as `just now`; the UI never claims more precision than a minute. */
export const formatRelativeTime = (value: Date, now: Date = new Date()): string => {
  const elapsed = Math.max(0, now.getTime() - value.getTime())

  if (elapsed < MINUTE_MS) {
    return "just now"
  }

  if (elapsed < HOUR_MS) {
    return `${Math.floor(elapsed / MINUTE_MS)} min ago`
  }

  if (elapsed < DAY_MS) {
    return `${Math.floor(elapsed / HOUR_MS)}h ago`
  }

  return value.getFullYear() === now.getFullYear()
    ? monthDay.format(value)
    : monthDayYear.format(value)
}

/** Compact duration for a finished run: `48s`, `3m 12s`, `1h 07m`; an em dash
 *  when either bookend is missing (live runs never show a duration). */
export const formatDuration = (startedAt?: Date, finishedAt?: Date): string | undefined => {
  if (startedAt === undefined || finishedAt === undefined) {
    return undefined
  }

  const elapsed = Math.max(0, finishedAt.getTime() - startedAt.getTime())
  const totalSeconds = Math.floor(elapsed / 1000)
  const seconds = totalSeconds % 60
  const minutes = Math.floor(totalSeconds / 60) % 60
  const hours = Math.floor(totalSeconds / 3600)

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`
  }

  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`
  }

  return `${seconds}s`
}

/** Absolute local time for a `<time title>` tooltip. */
export const formatAbsoluteTime = (value: Date): string => absolute.format(value)

/** Clock time for the quiet `Refreshed at 14:02` meta line. */
export const formatClockTime = (value: Date): string => clock.format(value)
