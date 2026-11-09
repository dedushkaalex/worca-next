import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RunDto } from "@worca-next/contracts"
import { MOCK_POLL_WINDOW_MS } from "../../network"
import {
  cancelRun,
  createRun,
  listSteps,
  pauseRun,
  resumeRun,
  getToggles,
  listRuns,
  pollRun,
  resetStore,
  runById,
  seedRuns,
  setToggles,
} from "../store"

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
      createErrorCode: null,
      controlErrorCode: null,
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
      createErrorCode: null,
      controlErrorCode: null,
    })
  })
})

const seedId = (run: RunDto | undefined): string => {
  if (run === undefined) {
    throw new Error("expected a seeded run")
  }

  return run.id
}

describe("cancelRun", () => {
  it("cancels a waiting run without inventing a finished bookend", () => {
    const [run] = seedRuns([{ prompt: "Cancel me", status: "waiting" }])
    const result = cancelRun(seedId(run))

    expect(result.ok).toBe(true)

    if (!result.ok) {
      throw new Error("expected ok")
    }

    expect(result.run.status).toBe("cancelled")
    expect(result.run.finishedAt).toBeUndefined()
  })

  it("sets finishedAt for a run that had started", () => {
    const [run] = seedRuns([
      {
        prompt: "Started",
        status: "working",
        startedAt: "2026-11-08T10:00:00.000Z",
      },
    ])
    const result = cancelRun(seedId(run))

    if (!result.ok) {
      throw new Error("expected ok")
    }

    expect(result.run.finishedAt).toBeDefined()
  })

  it("reports missing and terminal conflicts distinctly", () => {
    expect(cancelRun("missing")).toStrictEqual({ ok: false, reason: "missing" })

    const [run] = seedRuns([{ prompt: "Done", status: "done" }])
    const result = cancelRun(seedId(run))

    expect(result).toStrictEqual({ ok: false, reason: "conflict", status: "done" })
  })
})

describe("pollRun terminal safety", () => {
  it("finishes a working run only inside the window, then never touches it again", () => {
    const [run] = seedRuns([{ prompt: "Working", status: "working" }])
    const id = seedId(run)

    expect(pollRun(id)?.status).toBe("working")

    setToggles({ pollWindowMs: 0 })

    expect(pollRun(id)?.status).toBe("done")
    expect(pollRun(id)?.status).toBe("done")
  })

  it("never advances a failed or cancelled run", () => {
    const [working, failed] = seedRuns([
      { prompt: "Working", status: "working" },
      { prompt: "Failed", status: "failed" },
    ])
    const cancelled = cancelRun(seedId(working))

    if (!cancelled.ok) {
      throw new Error("expected cancel to succeed")
    }

    setToggles({ pollWindowMs: 0 })

    expect(pollRun(cancelled.run.id)?.status).toBe("cancelled")
    expect(pollRun(seedId(failed))?.status).toBe("failed")
  })
})

describe("steps and pause/resume", () => {
  it("seeds three ordered workflow steps and advances them over the window", () => {
    const [run] = seedRuns([{ prompt: "Workflow", status: "working", workflow: true }])
    const id = seedId(run)

    expect(listSteps(id)?.map((step) => step.nodeId)).toStrictEqual(["plan", "implement", "review"])
    expect(listSteps(id)?.map((step) => step.state)).toStrictEqual([
      "running",
      "pending",
      "pending",
    ])

    advance(MOCK_POLL_WINDOW_MS)

    expect(listSteps(id)?.map((step) => step.state)).toStrictEqual(["done", "running", "pending"])
  })

  it("returns [] for a prompt-only run and undefined for an unknown run", () => {
    const [run] = seedRuns([{ prompt: "Prompt only", status: "working" }])

    expect(listSteps(seedId(run))).toStrictEqual([])
    expect(listSteps("missing")).toBeUndefined()
  })

  it("pauses a working run, rejects a second pause, and resumes a paused run", () => {
    const [run] = seedRuns([{ prompt: "Controlled", status: "working" }])
    const id = seedId(run)

    const paused = pauseRun(id)

    expect(paused.ok && paused.run.status).toBe("paused")
    expect(pauseRun(id)).toStrictEqual({ ok: false, reason: "conflict", status: "paused" })

    const resumed = resumeRun(id)

    expect(resumed.ok && resumed.run.status).toBe("waiting")
    expect(resumeRun(id)).toStrictEqual({ ok: false, reason: "conflict", status: "waiting" })
  })
})
