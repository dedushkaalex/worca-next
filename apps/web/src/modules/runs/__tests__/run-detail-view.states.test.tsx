import { act, cleanup, fireEvent, screen } from "@testing-library/react"
import { DateTime } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HttpError } from "@/modules/http"
import { renderDetail } from "./detail-view-render"
import { makeRunDto } from "./test-dto"

const fetchRun = vi.hoisted(() => vi.fn())
const createRun = vi.hoisted(() => vi.fn())
const cancelRun = vi.hoisted(() => vi.fn())
const fetchRunSteps = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return { ...actual, fetchRun, createRun, cancelRun, fetchRunSteps }
})

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  fetchRun.mockReset()
  createRun.mockReset()
  cancelRun.mockReset()
  fetchRunSteps.mockReset()
  fetchRunSteps.mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("RunDetailView states", () => {
  it("shows the quiet loading line after 300ms inside the busy frame", () => {
    vi.useFakeTimers()
    fetchRun.mockReturnValue(new Promise(() => {}))

    const { container } = renderDetail()

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByText("Loading run…")).toBeNull()

    act(() => {
      vi.advanceTimersByTime(300)
    })

    expect(screen.getByText("Loading run…")).toBeInTheDocument()
  })

  it("renders the run, facts, prompt, note and document title", async () => {
    fetchRun.mockResolvedValue(
      makeRunDto("one", {
        prompt: "Fix the login redirect\n\nFull details here.",
        status: "working",
        startedAt: DateTime.makeUnsafe("2026-11-08T09:01:00.000Z"),
      }),
    )

    renderDetail()
    await flush()
    expect(
      screen.getByRole("heading", { level: 1, name: "Fix the login redirect" }),
    ).toBeInTheDocument()
    expect(screen.getAllByText("Working", { exact: true }).length).toBeGreaterThan(0)
    expect(screen.getByRole("heading", { level: 2, name: "Prompt" })).toBeInTheDocument()
    expect(screen.getByText(/Full details here\./u)).toBeInTheDocument()
    expect(screen.getByText("Created")).toBeInTheDocument()
    expect(screen.getByText("Started")).toBeInTheDocument()
    expect(screen.queryByText("Finished")).toBeNull()
    expect(screen.getByText("Run ID")).toBeInTheDocument()
    expect(document.title).toBe("Run run-0one · Worca")
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument()
  })

  it("renders interrupted as Stopped, never the stored word", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "interrupted", prompt: "Stopped run" }))

    renderDetail()
    await flush()

    expect(screen.getAllByText("Stopped", { exact: true }).length).toBeGreaterThan(0)
    expect(screen.queryByText("interrupted")).toBeNull()
    expect(screen.getByText("Stopped before finishing.")).toBeInTheDocument()
  })

  it("uses the tested headline helper for document.title", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { prompt: `${"x".repeat(140)}\nsecond line` }))

    renderDetail()
    await flush()

    expect(document.title).toBe("Run run-0one · Worca")
  })

  it("omits absent bookends instead of filling them", async () => {
    fetchRun.mockResolvedValue(
      makeRunDto("one", { status: "cancelled", prompt: "Cancelled early" }),
    )

    renderDetail()
    await flush()

    expect(screen.queryByText("Started")).toBeNull()
    expect(screen.queryByText("Finished")).toBeNull()
    expect(screen.queryByText("Duration")).toBeNull()
  })

  it("renders the not-found state with a way back", async () => {
    fetchRun.mockRejectedValue(new HttpError(404, "not found", { code: "NOT_FOUND" }))

    renderDetail()
    await flush()

    expect(screen.getByRole("heading", { level: 1, name: "Run" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Run not found." })).toBeInTheDocument()
    expect(screen.getByText("It may have been deleted, or this link is wrong.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Back to runs" })).toHaveAttribute("href", "/runs")
  })

  it("renders the load error with details and retries", async () => {
    fetchRun
      .mockRejectedValueOnce(
        new HttpError(500, "internal error", { code: "INTERNAL", detail: "internal error" }),
      )
      .mockResolvedValueOnce(makeRunDto("one", { status: "done", prompt: "Recovered" }))

    renderDetail()
    await flush()

    expect(screen.getByRole("alert")).toHaveTextContent("Could not load this run.")
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing changed.")

    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await flush()

    expect(screen.getByRole("heading", { level: 1, name: "Recovered" })).toBeInTheDocument()
  })

  it("keeps the run and shows the paused banner when a poll fails", async () => {
    fetchRun
      .mockResolvedValueOnce(makeRunDto("one", { status: "working", prompt: "Still here" }))
      .mockRejectedValueOnce(new HttpError(0, "The server could not be reached"))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Refresh run" }))
    await flush()

    expect(screen.getByText("Updates paused — retrying…")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "Still here" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Retry now" }))
    await flush()

    expect(fetchRun).toHaveBeenCalledTimes(3)
  })
})
