import { describe, expect, it } from "vitest"
import { formatDuration, formatRelativeTime } from "../time-format"

const NOW = new Date("2026-11-08T12:00:00.000Z")

const secondsAgo = (seconds: number): Date => new Date(NOW.getTime() - seconds * 1000)

describe("formatRelativeTime", () => {
  it("reports just now under a minute and for future values", () => {
    expect(formatRelativeTime(secondsAgo(0), NOW)).toBe("just now")
    const fiftyNine = secondsAgo(59)

    expect(formatRelativeTime(fiftyNine, NOW)).toBe("just now")
    const future = new Date(NOW.getTime() + 5000)

    expect(formatRelativeTime(future, NOW)).toBe("just now")
  })

  it("reports minutes and hours", () => {
    expect(formatRelativeTime(secondsAgo(60), NOW)).toBe("1 min ago")
    expect(formatRelativeTime(secondsAgo(2 * 60 + 40), NOW)).toBe("2 min ago")
    expect(formatRelativeTime(secondsAgo(3 * 3600), NOW)).toBe("3h ago")
  })

  it("falls back to a calendar date after a day, with the year when different", () => {
    expect(formatRelativeTime(new Date("2026-09-12T10:00:00.000Z"), NOW)).toBe("Sep 12")
    expect(formatRelativeTime(new Date("2025-09-12T10:00:00.000Z"), NOW)).toBe("Sep 12, 2025")
  })
})

describe("formatDuration", () => {
  const start = new Date("2026-11-08T10:00:00.000Z")
  const after = (ms: number): Date => new Date(start.getTime() + ms)

  it("returns an em dash when a bookend is missing", () => {
    expect(formatDuration(after(1000))).toBeUndefined()
    expect(formatDuration(start)).toBeUndefined()
  })

  it("formats seconds, minutes and hours compactly", () => {
    expect(formatDuration(start, after(48_000))).toBe("48s")
    expect(formatDuration(start, after(3 * 60_000 + 12_000))).toBe("3m 12s")
    expect(formatDuration(start, after(3_600_000 + 7 * 60_000))).toBe("1h 07m")
  })

  it("never returns a negative duration", () => {
    expect(formatDuration(after(5000), start)).toBe("0s")
  })
})
