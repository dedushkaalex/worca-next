import { describe, expect, it } from "vitest"
import { makeRun } from "./test-runs"
import {
  RUN_TITLE_LIMIT,
  canCancelRun,
  canRetryRun,
  runDetailNote,
  newestTimestamp,
  runDurationLabel,
  runHeadline,
} from "../lib/run-detail"

const NOW = new Date("2026-11-08T12:00:00.000Z")

describe("runHeadline", () => {
  it("takes the first line and trims it", () => {
    expect(runHeadline("First line\nsecond line")).toBe("First line")
    expect(runHeadline("  padded  ")).toBe("padded")
  })

  it("truncates to the design limit with an ellipsis", () => {
    const long = "x".repeat(RUN_TITLE_LIMIT + 20)

    expect(runHeadline(long)).toHaveLength(RUN_TITLE_LIMIT)
    expect(runHeadline(long).endsWith("…")).toBe(true)
  })

  it("counts code points, not UTF-16 units", () => {
    const emoji = "🙂".repeat(RUN_TITLE_LIMIT)

    expect(runHeadline(emoji)).toBe(emoji)
  })
})

describe("notes and actions", () => {
  it("maps the status notes from the flows design", () => {
    expect(runDetailNote("waiting")).toBe("Waiting to start.")
    expect(runDetailNote("needs-you")).toBe("This run is waiting for an answer.")
    expect(runDetailNote("interrupted")).toBe("Stopped before finishing.")
    expect(runDetailNote("failed")).toBe("This run failed.")
    expect(runDetailNote("done")).toBeUndefined()
  })

  it("allows cancel only for the frozen live statuses", () => {
    for (const status of [
      "waiting",
      "starting",
      "working",
      "needs-you",
      "paused",
      "interrupted",
    ] as const) {
      expect(canCancelRun(status)).toBe(true)
    }

    for (const status of ["done", "failed", "cancelled"] as const) {
      expect(canCancelRun(status)).toBe(false)
    }
  })

  it("offers retry only for failed runs", () => {
    expect(canRetryRun("failed")).toBe(true)
    expect(canRetryRun("done")).toBe(false)
  })
})

describe("runDurationLabel", () => {
  it("uses finished − started for a terminal run", () => {
    const run = makeRun({
      id: "one",
      status: "done",
      startedAt: new Date("2026-11-08T11:00:00.000Z"),
      finishedAt: new Date("2026-11-08T11:03:12.000Z"),
    })

    expect(runDurationLabel(run, NOW)).toBe("3m 12s")
  })

  it("uses now − started while live", () => {
    const run = makeRun({
      id: "two",
      status: "working",
      startedAt: new Date("2026-11-08T11:58:00.000Z"),
    })

    expect(runDurationLabel(run, NOW)).toBe("2m 00s")
  })

  it("uses now − created for a waiting run", () => {
    const run = makeRun({
      id: "three",
      status: "waiting",
      createdAt: new Date("2026-11-08T11:59:30.000Z"),
    })

    expect(runDurationLabel(run, NOW)).toBe("30s")
  })

  it("omits duration when the run never started (cancelled from waiting)", () => {
    const run = makeRun({ id: "four", status: "cancelled" })

    expect(runDurationLabel(run, NOW)).toBeUndefined()
  })
})

describe("newestTimestamp", () => {
  it("keeps the newer of the clock tick and the last fetch", () => {
    const fetchAt = new Date("2026-11-08T12:00:00.000Z")
    const laterTick = new Date("2026-11-08T12:00:20.000Z")
    const earlierTick = new Date("2026-11-08T11:59:50.000Z")

    expect(newestTimestamp(laterTick, fetchAt)).toBe(laterTick)
    expect(newestTimestamp(earlierTick, fetchAt)).toBe(fetchAt)
    expect(newestTimestamp(undefined, fetchAt)).toBe(fetchAt)
  })
})
