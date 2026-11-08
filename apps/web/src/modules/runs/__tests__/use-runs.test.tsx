import type { RunDto } from "@worca-next/contracts"
import { RunIdSchema } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useRuns } from "../use-runs"

const fetchRuns = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", () => ({ fetchRuns }))

const RUN_ID = Schema.decodeSync(RunIdSchema)("3f0a6a52-6b0e-4d38-9f4f-1e7f3f2c9a10")

const dtoFixture: RunDto = {
  id: RUN_ID,
  prompt: "Fix the flaky test",
  status: "working",
  createdAt: DateTime.makeUnsafe("2026-11-08T10:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-11-08T10:05:00.000Z"),
}

type Deferred<T> = {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (cause: unknown) => void
}

const makeDeferred = <T,>(): Deferred<T> => {
  let resolveFn: ((value: T) => void) | undefined
  let rejectFn: ((cause: unknown) => void) | undefined
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve
    rejectFn = reject
  })

  return {
    promise,
    resolve: (value) => {
      resolveFn?.(value)
    },
    reject: (cause) => {
      rejectFn?.(cause)
    },
  }
}

afterEach(() => {
  cleanup()
  fetchRuns.mockReset()
})

describe("useRuns", () => {
  it("ignores a superseded success result after reload", async () => {
    const first = makeDeferred<ReadonlyArray<RunDto>>()
    const second = makeDeferred<ReadonlyArray<RunDto>>()

    fetchRuns.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    const { result } = renderHook(() => useRuns())

    act(() => {
      result.current.reload()
    })

    await act(async () => {
      first.resolve([dtoFixture])
      await first.promise
    })

    expect(result.current.state.kind).toBe("loading")

    await act(async () => {
      second.resolve([dtoFixture])
      await second.promise
    })

    await waitFor(() => {
      expect(result.current.state.kind).toBe("ready")
    })

    const state = result.current.state

    if (state.kind !== "ready") {
      throw new Error(`expected ready state, got ${state.kind}`)
    }

    expect(state.runs.map((run) => run.title)).toStrictEqual(["Fix the flaky test"])
  })

  it("ignores a superseded failure after reload", async () => {
    const first = makeDeferred<ReadonlyArray<RunDto>>()
    const second = makeDeferred<ReadonlyArray<RunDto>>()

    fetchRuns.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    const { result } = renderHook(() => useRuns())

    act(() => {
      result.current.reload()
    })

    await act(async () => {
      first.reject(new Error("stale failure"))
      await Promise.resolve()
    })

    expect(result.current.state.kind).toBe("loading")

    await act(async () => {
      second.resolve([dtoFixture])
      await second.promise
    })

    await waitFor(() => {
      expect(result.current.state.kind).toBe("ready")
    })
  })
})
