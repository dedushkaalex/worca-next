import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MOCK_POLL_WINDOW_MS } from "../../network"
import { createRun, getToggles, listRuns, pollRun, resetStore, runById, setToggles } from "../store"

const advance = (ms: number): void => {
  vi.setSystemTime(new Date(Date.now() + ms))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-11-08T10:00:00.000Z"))
  resetStore()
})

afterEach(() => {
  resetStore()
  vi.useRealTimers()
})

describe("mock store", () => {
  it("creates runs and lists the newest first", () => {
    const first = createRun("First run")
    advance(1000)
    const second = createRun("Second run")

    expect(runById(first.id)?.prompt).toBe("First run")
    expect(listRuns().map((run) => run.id)).toStrictEqual([second.id, first.id])
  })

  it("resets runs and toggles", () => {
    createRun("First run")
    setToggles({ runsErrorCode: "INTERNAL" })
    resetStore()

    expect(listRuns()).toStrictEqual([])
    expect(getToggles()).toStrictEqual({
      runsDelayMs: 0,
      runsErrorCode: null,
      pollWindowMs: MOCK_POLL_WINDOW_MS,
    })
  })

  it("advances a waiting run to working on the first poll", () => {
    const run = createRun("First run")

    expect(pollRun(run.id)?.status).toBe("working")
    expect(pollRun(run.id)?.startedAt).toBeDefined()
    expect(runById(run.id)?.status).toBe("working")
  })

  it("keeps the run working inside the polling window and finishes it after", () => {
    const run = createRun("First run")
    pollRun(run.id)

    advance(MOCK_POLL_WINDOW_MS - 1)
    expect(pollRun(run.id)?.status).toBe("working")

    advance(1)
    const done = pollRun(run.id)

    expect(done?.status).toBe("done")
    expect(done?.finishedAt).toBeDefined()
    expect(pollRun(run.id)?.status).toBe("done")
  })

  it("finishes an in-progress run on a list read after the window", () => {
    const run = createRun("First run")
    pollRun(run.id)
    advance(MOCK_POLL_WINDOW_MS)

    expect(listRuns()[0]?.status).toBe("done")
  })

  it("returns undefined for an unknown run id", () => {
    expect(pollRun("00000000-0000-4000-8000-000000000000")).toBeUndefined()
  })

  it("merges toggles and keeps the untouched value", () => {
    setToggles({ runsDelayMs: 250 })
    const merged = setToggles({ runsErrorCode: "INTERNAL" })

    expect(merged).toStrictEqual({
      runsDelayMs: 250,
      runsErrorCode: "INTERNAL",
      pollWindowMs: MOCK_POLL_WINDOW_MS,
    })
  })
})
