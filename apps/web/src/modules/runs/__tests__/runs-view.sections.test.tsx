import { DateTime } from "effect"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RUN_STATUSES } from "../lib/run"
import type * as HttpModule from "@/modules/http"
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

const allStatusRuns = () =>
  RUN_STATUSES.map((status, index) =>
    makeRunDto(`status-${index}`, {
      prompt: `${status} run`,
      status,
      updatedAt: DateTime.makeUnsafe(`2026-11-08T10:0${index}:00.000Z`),
    }),
  )

beforeEach(() => {
  vi.useFakeTimers()
  fetchRuns.mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("RunsView sections", () => {
  it("renders the four urgency sections with all nine status words and five columns", async () => {
    fetchRuns.mockResolvedValue(allStatusRuns())

    renderRuns()
    await flush()

    expect(screen.getByRole("heading", { level: 1, name: "Runs" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: /Needs you/u })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: /Running/u })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: /Waiting/u })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: /Recent/u })).toBeInTheDocument()

    for (const word of [
      "Waiting",
      "Starting",
      "Working",
      "Needs you",
      "Paused",
      "Stopped",
      "Done",
      "Failed",
      "Cancelled",
    ]) {
      expect(screen.getAllByText(word).length).toBeGreaterThan(0)
    }

    expect(screen.queryByText("Interrupted")).toBeNull()
    expect(screen.getAllByRole("columnheader")).toHaveLength(20)
    expect(screen.getByText("Runs: Needs you")).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: /^Open run:/u })).toHaveLength(9)
  })

  it("caps a section at 25 rows and expands the rest in place", async () => {
    fetchRuns.mockResolvedValue(
      Array.from({ length: 30 }, (_, index) =>
        makeRunDto(`done-${index}`, {
          prompt: `Done ${index}`,
          status: "done",
          updatedAt: DateTime.makeUnsafe(`2026-11-08T10:${String(index).padStart(2, "0")}:00.000Z`),
        }),
      ),
    )

    renderRuns()
    await flush()

    expect(screen.getAllByRole("link", { name: /^Open run:/u })).toHaveLength(25)
    expect(screen.getByRole("button", { name: "Show 25 more" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Show 25 more" }))

    expect(screen.getAllByRole("link", { name: /^Open run:/u })).toHaveLength(30)
    expect(screen.queryByRole("button", { name: /Show \d+ more/u })).toBeNull()
  })

  it("sorts by a column header with aria-sort on the head", async () => {
    const runs = [
      makeRunDto("one", {
        prompt: "First",
        status: "done",
        startedAt: DateTime.makeUnsafe("2026-11-08T10:00:00.000Z"),
        finishedAt: DateTime.makeUnsafe("2026-11-08T10:01:00.000Z"),
      }),
      makeRunDto("two", {
        prompt: "Second",
        status: "done",
        startedAt: DateTime.makeUnsafe("2026-11-08T11:00:00.000Z"),
        finishedAt: DateTime.makeUnsafe("2026-11-08T11:01:00.000Z"),
      }),
    ]

    fetchRuns.mockResolvedValue(runs)

    renderRuns()
    await flush()

    const header = screen.getByRole("button", { name: /Sort by Started/u })

    fireEvent.click(header)
    expect(header.closest("th")).toHaveAttribute("aria-sort", "descending")
    expect(
      screen.getAllByRole("link", { name: /^Open run:/u }).map((link) => link.textContent),
    ).toStrictEqual(["Second", "First"])

    fireEvent.click(screen.getByRole("button", { name: /Sort by Started/u }))
    expect(screen.getByRole("button", { name: /Sort by Started/u }).closest("th")).toHaveAttribute(
      "aria-sort",
      "ascending",
    )
    expect(
      screen.getAllByRole("link", { name: /^Open run:/u }).map((link) => link.textContent),
    ).toStrictEqual(["First", "Second"])
  })

  it("filters by status, searches with a debounce and shows option counts", async () => {
    fetchRuns.mockResolvedValue([
      makeRunDto("one", { prompt: "Login redirect", status: "working" }),
      makeRunDto("two", { prompt: "Fix the flaky test", status: "failed" }),
    ])

    renderRuns()
    await flush()

    expect(screen.getByRole("option", { name: "Failed (1)" })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Filter runs by status"), {
      target: { value: "failed" },
    })
    await flush()

    expect(screen.getByRole("link", { name: "Open run: Fix the flaky test" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Open run: Login redirect" })).toBeNull()

    fireEvent.change(screen.getByLabelText("Search runs by prompt"), { target: { value: "login" } })
    act(() => {
      vi.advanceTimersByTime(150)
    })
    await flush()

    expect(
      screen.getByRole("heading", { name: "No runs match these filters." }),
    ).toBeInTheDocument()
  })
})
