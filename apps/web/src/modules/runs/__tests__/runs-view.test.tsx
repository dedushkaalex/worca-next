import { RunIdSchema } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RunsView } from "@/modules/runs"

const fetchRuns = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", () => ({ fetchRuns }))

const RUN_ID = Schema.decodeSync(RunIdSchema)("3f0a6a52-6b0e-4d38-9f4f-1e7f3f2c9a10")

/** Never settles until the caller aborts, so the cleanup path is observable. */
const abortRejection = (signal?: AbortSignal): Promise<never> =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => {
      reject(new DOMException("Aborted", "AbortError"))
    })
  })

/** Decoded wire shape returned by the mocked HTTP module; the runs module
 *  adapts it to the client model. */
const dtoFixture = (overrides: Record<string, unknown> = {}) => ({
  id: RUN_ID,
  prompt: "Fix the flaky test",
  status: "working",
  createdAt: DateTime.makeUnsafe("2026-11-08T10:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-11-08T10:05:00.000Z"),
  ...overrides,
})

afterEach(() => {
  cleanup()
  fetchRuns.mockReset()
})

describe("RunsView", () => {
  it("shows a status announcement while loading", () => {
    fetchRuns.mockReturnValue(new Promise<never>(() => {}))

    render(<RunsView />)

    expect(screen.getByRole("status")).toHaveTextContent("Loading runs")
  })

  it("shows the empty state when the API returns no runs", async () => {
    fetchRuns.mockResolvedValue([])

    render(<RunsView />)

    expect(await screen.findByRole("heading", { name: "No runs yet" })).toBeInTheDocument()
  })

  it("renders runs through the client model", async () => {
    fetchRuns.mockResolvedValue([dtoFixture()])

    render(<RunsView />)

    expect(await screen.findByText("Fix the flaky test")).toBeInTheDocument()
    expect(screen.getByText("Working")).toBeInTheDocument()
    expect(screen.getByRole("list", { name: "Runs" })).toBeInTheDocument()
  })

  it("aborts the in-flight request when unmounted", () => {
    let signal: AbortSignal | undefined

    fetchRuns.mockImplementation((options: { readonly signal?: AbortSignal } = {}) => {
      signal = options.signal

      return abortRejection(options.signal)
    })

    const { unmount } = render(<RunsView />)

    unmount()

    expect(signal?.aborted).toBe(true)
  })

  it("shows the error state and recovers on retry", async () => {
    fetchRuns.mockRejectedValueOnce(new Error("API is down")).mockResolvedValueOnce([dtoFixture()])

    render(<RunsView />)

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load runs")
    expect(screen.getByRole("alert")).toHaveTextContent("API is down")

    await userEvent.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByText("Fix the flaky test")).toBeInTheDocument()
    expect(fetchRuns).toHaveBeenCalledTimes(2)
  })
})
