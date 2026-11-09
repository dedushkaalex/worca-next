import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type * as HttpModule from "@/modules/http"
import { HttpError } from "@/modules/http"
import { RunsView } from "../containers/RunsView"
import { makeRunDto } from "./test-dto"

const fetchRuns = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<typeof HttpModule>()

  return { ...actual, fetchRuns }
})

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

const renderRuns = (entry = "/runs") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <RunsView />
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.useFakeTimers()
  fetchRuns.mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("RunsView states", () => {
  it("marks the list busy and shows the quiet loading line only after 300ms", () => {
    fetchRuns.mockReturnValue(new Promise(() => {}))

    const { container } = renderRuns()

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByText("Loading runs…")).toBeNull()

    act(() => {
      vi.advanceTimersByTime(299)
    })
    expect(screen.queryByText("Loading runs…")).toBeNull()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByText("Loading runs…")).toBeInTheDocument()
  })

  it("renders the load error with envelope details and retries", async () => {
    fetchRuns
      .mockRejectedValueOnce(
        new HttpError(500, "internal error", { code: "INTERNAL", detail: "internal error" }),
      )
      .mockResolvedValueOnce([makeRunDto("one")])

    renderRuns()
    await flush()

    expect(screen.getByRole("alert")).toHaveTextContent("Could not load runs.")
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing changed.")
    expect(screen.getByText("INTERNAL")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await flush()

    expect(screen.getByRole("link", { name: "Open run: Run one" })).toBeInTheDocument()
  })

  it("keeps the rows and shows the paused banner when a poll fails", async () => {
    fetchRuns
      .mockResolvedValueOnce([makeRunDto("one", { status: "working" })])
      .mockRejectedValueOnce(new HttpError(0, "The server could not be reached"))
      .mockResolvedValueOnce([makeRunDto("one", { status: "working" })])

    renderRuns()
    await flush()
    expect(screen.getByRole("link", { name: "Open run: Run one" })).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(5000)
    })
    await flush()

    expect(screen.getByText("Updates paused — retrying…")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open run: Run one" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Retry now" }))
    await flush()

    expect(screen.queryByText("Updates paused — retrying…")).toBeNull()
  })

  it("resumes polling after a filter change makes a live row visible again", async () => {
    fetchRuns.mockResolvedValue([makeRunDto("one", { status: "working" })])

    renderRuns()
    await flush()
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    await flush()

    expect(fetchRuns).toHaveBeenCalledTimes(2)

    fireEvent.change(screen.getByLabelText("Filter runs by status"), { target: { value: "done" } })
    await flush()

    // The already-armed timer fires once, then the filtered (non-live) view stops it.
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    await flush()
    expect(fetchRuns).toHaveBeenCalledTimes(3)

    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    await flush()
    expect(fetchRuns).toHaveBeenCalledTimes(3)

    const clear = screen.getAllByRole("button", { name: "Clear filters" })[0]

    if (clear === undefined) {
      throw new Error("expected a Clear filters button")
    }

    fireEvent.click(clear)
    await flush()
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    await flush()

    expect(fetchRuns).toHaveBeenCalledTimes(4)
  })

  it("shows the first-run empty state with a New run link and Refresh", async () => {
    fetchRuns.mockResolvedValue([])

    renderRuns()
    await flush()

    expect(screen.getByRole("heading", { name: "No runs yet." })).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: "New run" })[0]).toHaveAttribute("href", "/runs/new")
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument()
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("shows the filtered empty state and clears the filters", async () => {
    fetchRuns.mockResolvedValue([makeRunDto("one")])

    renderRuns("/runs?status=failed")
    await flush()

    expect(
      screen.getByRole("heading", { name: "No runs match these filters." }),
    ).toBeInTheDocument()

    const clear = screen.getAllByRole("button", { name: "Clear filters" })[0]

    if (clear === undefined) {
      throw new Error("expected a Clear filters button")
    }

    fireEvent.click(clear)
    await flush()

    expect(screen.getByRole("link", { name: "Open run: Run one" })).toBeInTheDocument()
  })
})
