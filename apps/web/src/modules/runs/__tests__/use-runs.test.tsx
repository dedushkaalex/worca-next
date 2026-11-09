import { RunIdSchema } from "@worca-next/contracts"
import type { RunDto } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type * as HttpModule from "@/modules/http"
import { HttpError } from "@/modules/http"
import { LIST_POLL_INTERVAL_MS, RETRY_DELAYS_MS, useRuns } from "../model/use-runs"

const fetchRuns = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<typeof HttpModule>()

  return { ...actual, fetchRuns }
})

const RUN_ID = Schema.decodeSync(RunIdSchema)("3f0a6a52-6b0e-4d38-9f4f-1e7f3f2c9a10")

const makeDto = (
  id: RunId,
  status: RunDto["status"],
  updatedAt = "2026-11-08T10:00:00.000Z",
): RunDto => ({
  id,
  prompt: `Run ${id.slice(0, 4)}`,
  status,
  createdAt: DateTime.makeUnsafe("2026-11-08T09:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe(updatedAt),
})

type RunId = RunDto["id"]

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    vi.advanceTimersByTime(ms)
    await Promise.resolve()
    await Promise.resolve()
  })
}

const setVisibility = (value: "visible" | "hidden"): void => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value })
  document.dispatchEvent(new Event("visibilitychange"))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-11-08T10:10:00.000Z"))
  fetchRuns.mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" })
})

describe("useRuns", () => {
  it("loads the list once and reports a ready state", async () => {
    fetchRuns.mockResolvedValue([makeDto(RUN_ID, "waiting")])

    const { result } = renderHook(() => useRuns())

    expect(result.current.state.kind).toBe("loading")

    await flush()

    expect(result.current.state.kind).toBe("ready")
    const state = result.current.state

    if (state.kind !== "ready") {
      throw new Error("expected ready state")
    }

    expect(state.runs.map((run) => run.status)).toStrictEqual(["waiting"])
    expect(state.sync).toBe("idle")
  })

  it("maps the contract error envelope into the load-error state", async () => {
    fetchRuns.mockRejectedValue(
      new HttpError(500, "internal error", { code: "INTERNAL", detail: "internal error" }),
    )

    const { result } = renderHook(() => useRuns())

    await flush()

    const state = result.current.state

    if (state.kind !== "load-error") {
      throw new Error(`expected load-error, got ${state.kind}`)
    }

    expect(state.error.status).toBe(500)
    expect(state.error.code).toBe("INTERNAL")
    expect(state.error.detail).toBe("internal error")
  })

  it("polls after the list interval while a run is live", async () => {
    fetchRuns
      .mockResolvedValueOnce([makeDto(RUN_ID, "waiting")])
      .mockResolvedValueOnce([makeDto(RUN_ID, "working", "2026-11-08T10:11:00.000Z")])

    const { result } = renderHook(() => useRuns())

    await flush()
    await advance(LIST_POLL_INTERVAL_MS)

    expect(fetchRuns).toHaveBeenCalledTimes(2)

    const state = result.current.state

    if (state.kind !== "ready") {
      throw new Error("expected ready state")
    }

    expect(state.runs[0]?.status).toBe("working")
    expect(result.current.announcement).toBe("Run status changed to Working.")
  })

  it("never polls when every run is terminal", async () => {
    fetchRuns.mockResolvedValue([makeDto(RUN_ID, "done")])

    const { result } = renderHook(() => useRuns())

    await flush()
    await advance(LIST_POLL_INTERVAL_MS * 3)

    expect(fetchRuns).toHaveBeenCalledTimes(1)
    expect(result.current.state.kind).toBe("ready")
  })

  it("keeps the snapshot and backs off when a poll fails", async () => {
    fetchRuns
      .mockResolvedValueOnce([makeDto(RUN_ID, "working", "2026-11-08T10:10:00.000Z")])
      .mockRejectedValueOnce(new HttpError(0, "The server could not be reached"))
      .mockResolvedValueOnce([makeDto(RUN_ID, "working", "2026-11-08T10:12:00.000Z")])

    const { result } = renderHook(() => useRuns())

    await flush()
    await advance(LIST_POLL_INTERVAL_MS)

    const paused = result.current.state

    if (paused.kind !== "ready") {
      throw new Error("expected ready state")
    }

    expect(paused.sync).toBe("paused")
    expect(fetchRuns).toHaveBeenCalledTimes(2)

    await advance(RETRY_DELAYS_MS[0] - 1)
    expect(fetchRuns).toHaveBeenCalledTimes(2)

    await advance(1)
    expect(fetchRuns).toHaveBeenCalledTimes(3)

    const recovered = result.current.state

    if (recovered.kind !== "ready") {
      throw new Error("expected ready state")
    }

    expect(recovered.sync).toBe("idle")
  })

  it("pauses polling on a hidden tab and refetches once on return", async () => {
    fetchRuns.mockResolvedValue([makeDto(RUN_ID, "working")])

    renderHook(() => useRuns())

    await flush()
    expect(fetchRuns).toHaveBeenCalledTimes(1)

    act(() => {
      setVisibility("hidden")
    })
    await advance(LIST_POLL_INTERVAL_MS * 2)
    expect(fetchRuns).toHaveBeenCalledTimes(1)

    act(() => {
      setVisibility("visible")
    })
    await flush()
    expect(fetchRuns).toHaveBeenCalledTimes(2)
  })

  it("manual refresh keeps the data, shows refreshing and announces the update", async () => {
    fetchRuns
      .mockResolvedValueOnce([makeDto(RUN_ID, "done")])
      .mockResolvedValueOnce([makeDto(RUN_ID, "done", "2026-11-08T10:20:00.000Z")])

    const { result } = renderHook(() => useRuns())

    await flush()

    act(() => {
      result.current.refresh()
    })

    expect(result.current.isRefreshing).toBe(true)

    await flush()

    expect(result.current.isRefreshing).toBe(false)
    expect(result.current.announcement).toBe("Runs updated.")
    expect(fetchRuns).toHaveBeenCalledTimes(2)
  })
})
