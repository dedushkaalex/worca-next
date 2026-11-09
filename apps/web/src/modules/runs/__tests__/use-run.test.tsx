import { DateTime } from "effect"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HttpError } from "@/modules/http"
import { DETAIL_POLL_INTERVAL_MS, DETAIL_RETRY_DELAYS_MS, useRun } from "../model/use-run"
import { makeRunDto } from "./test-dto"
import { toRun } from "../lib/to-run"

const fetchRun = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return { ...actual, fetchRun }
})

const ID = "run-one"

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
  fetchRun.mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" })
})

describe("useRun", () => {
  it("loads one run", async () => {
    fetchRun.mockResolvedValue(makeRunDto(ID, { prompt: "Fix it", status: "working" }))

    const { result } = renderHook(() => useRun(ID))

    expect(result.current.state.kind).toBe("loading")

    await flush()

    const state = result.current.state

    if (state.kind !== "ready") {
      throw new Error("expected ready")
    }

    expect(state.run.title).toBe("Fix it")
    expect(state.sync).toBe("idle")
  })

  it("maps a 404 to the not-found state", async () => {
    fetchRun.mockRejectedValue(new HttpError(404, "not found", { code: "NOT_FOUND" }))

    const { result } = renderHook(() => useRun(ID))

    await flush()

    expect(result.current.state.kind).toBe("not-found")
  })

  it("maps other failures to a load error", async () => {
    fetchRun.mockRejectedValue(new HttpError(500, "internal error", { code: "INTERNAL" }))

    const { result } = renderHook(() => useRun(ID))

    await flush()

    const state = result.current.state

    if (state.kind !== "load-error") {
      throw new Error("expected load-error")
    }

    expect(state.error.code).toBe("INTERNAL")
  })

  it("polls every 3 s while live and announces a status change", async () => {
    fetchRun.mockResolvedValueOnce(makeRunDto(ID, { status: "working" })).mockResolvedValueOnce(
      makeRunDto(ID, {
        status: "done",
        updatedAt: DateTime.makeUnsafe("2026-11-08T10:11:00.000Z"),
      }),
    )

    const { result } = renderHook(() => useRun(ID))

    await flush()
    await advance(DETAIL_POLL_INTERVAL_MS)

    expect(fetchRun).toHaveBeenCalledTimes(2)
    expect(result.current.announcement).toBe("Run status changed to Done.")
  })

  it("stops at a terminal status", async () => {
    fetchRun.mockResolvedValue(makeRunDto(ID, { status: "done" }))

    renderHook(() => useRun(ID))

    await flush()
    await advance(DETAIL_POLL_INTERVAL_MS * 3)

    expect(fetchRun).toHaveBeenCalledTimes(1)
  })

  it("pauses on a hidden tab and refetches once on return", async () => {
    fetchRun.mockResolvedValue(makeRunDto(ID, { status: "working" }))

    renderHook(() => useRun(ID))

    await flush()

    act(() => {
      setVisibility("hidden")
    })
    await advance(DETAIL_POLL_INTERVAL_MS * 2)
    expect(fetchRun).toHaveBeenCalledTimes(1)

    act(() => {
      setVisibility("visible")
    })
    await flush()
    expect(fetchRun).toHaveBeenCalledTimes(2)
  })

  it("keeps a good snapshot and backs off when a poll fails", async () => {
    fetchRun
      .mockResolvedValueOnce(makeRunDto(ID, { status: "working" }))
      .mockRejectedValueOnce(new HttpError(0, "The server could not be reached"))
      .mockResolvedValueOnce(makeRunDto(ID, { status: "done" }))

    const { result } = renderHook(() => useRun(ID))

    await flush()
    await advance(DETAIL_POLL_INTERVAL_MS)

    const paused = result.current.state

    if (paused.kind !== "ready") {
      throw new Error("expected ready")
    }

    expect(paused.sync).toBe("paused")
    expect(paused.run.status).toBe("working")

    await advance(DETAIL_RETRY_DELAYS_MS[0])
    expect(fetchRun).toHaveBeenCalledTimes(3)
  })

  it("manual refresh cancels the timer and refetches now", async () => {
    fetchRun.mockResolvedValue(makeRunDto(ID, { status: "working" }))

    const { result } = renderHook(() => useRun(ID))

    await flush()

    act(() => {
      result.current.refresh()
    })

    expect(result.current.isRefreshing).toBe(true)

    await flush()

    expect(result.current.isRefreshing).toBe(false)
    expect(fetchRun).toHaveBeenCalledTimes(2)
  })

  it("resets to loading when the id changes (no stale run during navigation)", async () => {
    fetchRun.mockResolvedValueOnce(makeRunDto("one", { status: "failed", prompt: "Old run" }))
    fetchRun.mockReturnValueOnce(new Promise(() => {}))
    fetchRun.mockResolvedValueOnce(makeRunDto("two", { status: "waiting", prompt: "New run" }))

    const { result, rerender } = renderHook(({ id }: { id: string }) => useRun(id), {
      initialProps: { id: ID },
    })

    await flush()

    act(() => {
      result.current.refresh()
    })
    expect(result.current.isRefreshing).toBe(true)

    rerender({ id: "run-two" })

    expect(result.current.isRefreshing).toBe(false)

    expect(result.current.state.kind).toBe("loading")

    await flush()

    const state = result.current.state

    if (state.kind !== "ready") {
      throw new Error("expected ready")
    }

    expect(state.run.title).toBe("New run")
    expect(result.current.announcement).not.toContain("Run status changed")
  })

  it("does not settle an in-flight request after unmount", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    fetchRun.mockResolvedValueOnce(makeRunDto(ID, { status: "working" }))
    fetchRun.mockReturnValueOnce(new Promise(() => {}))

    const { result, unmount } = renderHook(() => useRun(ID))

    await flush()

    act(() => {
      result.current.refresh()
    })
    unmount()

    await flush()

    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it("applyRun renders the authoritative cancel response", async () => {
    fetchRun.mockResolvedValue(makeRunDto(ID, { status: "working" }))

    const { result } = renderHook(() => useRun(ID))

    await flush()

    act(() => {
      result.current.applyRun(toRun(makeRunDto(ID, { status: "cancelled" })))
    })

    const state = result.current.state

    if (state.kind !== "ready") {
      throw new Error("expected ready")
    }

    expect(state.run.status).toBe("cancelled")
  })
})
