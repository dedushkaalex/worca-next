import { act, cleanup, fireEvent, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HttpError } from "@/modules/http"
import { renderDetail } from "./detail-view-render"
import { makeRunDto } from "./test-dto"

const fetchRun = vi.hoisted(() => vi.fn())
const createRun = vi.hoisted(() => vi.fn())
const cancelRun = vi.hoisted(() => vi.fn())
const fetchRunSteps = vi.hoisted(() => vi.fn())
const pauseRun = vi.hoisted(() => vi.fn())
const resumeRun = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return { ...actual, fetchRun, createRun, cancelRun, fetchRunSteps, pauseRun, resumeRun }
})

const writeText = vi.fn()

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
  pauseRun.mockReset()
  resumeRun.mockReset()
  writeText.mockReset().mockReturnValue(Promise.resolve())
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, "clipboard")
})

describe("RunDetailView actions", () => {
  it("confirms a cancel with a dialog, Esc closes and focus returns", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))

    const dialog = screen.getByRole("dialog", { name: "Cancel this run?" })

    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Keep running" })).toHaveFocus()

    fireEvent.keyDown(document, { key: "Escape" })

    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("button", { name: "Cancel run" })).toHaveFocus()
  })

  it("uses a neutral notice for a lost compare-and-set 409", async () => {
    fetchRun
      .mockResolvedValueOnce(makeRunDto("one", { status: "working", prompt: "Live run" }))
      .mockResolvedValueOnce(makeRunDto("one", { status: "working", prompt: "Live run" }))
    cancelRun.mockRejectedValue(
      new HttpError(409, "conflict", {
        code: "CONFLICT",
        detail: "run 'x' changed while the request was applied — retry",
      }),
    )

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel run" }))
    await flush()

    expect(screen.getByText("The run changed on the server — refreshed.")).toBeInTheDocument()
    expect(screen.queryByText("This run already finished.")).toBeNull()
    expect(fetchRun).toHaveBeenCalledTimes(2)
  })

  it("does not steal focus back when the dialog becomes pending", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))
    cancelRun.mockReturnValue(new Promise(() => {}))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))

    const destructive = within(screen.getByRole("dialog")).getByRole("button", {
      name: "Cancel run",
    })

    destructive.focus()
    fireEvent.click(destructive)
    await flush()

    expect(destructive).toHaveFocus()
  })

  it("keeps the dialog open on Esc while the cancel request is pending", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))
    let resolveCancel: ((value: ReturnType<typeof makeRunDto>) => void) | null = null
    cancelRun.mockReturnValue(
      new Promise((resolve) => {
        resolveCancel = resolve
      }),
    )

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel run" }))

    fireEvent.keyDown(document, { key: "Escape" })

    expect(screen.getByRole("dialog", { name: "Cancel this run?" })).toBeInTheDocument()

    act(() => {
      resolveCancel?.(makeRunDto("one", { status: "cancelled", prompt: "Live run" }))
    })
    await flush()

    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("shows the not-found state immediately when cancel answers 404", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))
    cancelRun.mockRejectedValue(new HttpError(404, "not found", { code: "NOT_FOUND" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel run" }))
    await flush()

    expect(screen.getByRole("heading", { name: "Run not found." })).toBeInTheDocument()
    expect(fetchRun).toHaveBeenCalledTimes(1)
  })

  it("traps Tab inside the dialog and a poll does not close it", async () => {
    vi.useFakeTimers()
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))

    const dialog = screen.getByRole("dialog", { name: "Cancel this run?" })
    const safe = within(dialog).getByRole("button", { name: "Keep running" })
    const destructive = within(dialog).getByRole("button", { name: "Cancel run" })

    destructive.focus()
    fireEvent.keyDown(document, { key: "Tab" })
    expect(safe).toHaveFocus()

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true })
    expect(destructive).toHaveFocus()

    act(() => {
      vi.advanceTimersByTime(3000)
    })
    await flush()

    expect(screen.getByRole("dialog", { name: "Cancel this run?" })).toBeInTheDocument()
  })

  it("renders the authoritative cancelled DTO and stops offering cancel", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))
    cancelRun.mockResolvedValue(makeRunDto("one", { status: "cancelled", prompt: "Live run" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel run" }))
    await flush()

    expect(cancelRun).toHaveBeenCalledWith("run-0one")
    expect(screen.getAllByText("Cancelled", { exact: true }).length).toBeGreaterThan(0)
    expect(screen.queryByRole("button", { name: "Cancel run" })).toBeNull()
  })

  it("closes the dialog, notices the finished run and refetches on 409", async () => {
    fetchRun
      .mockResolvedValueOnce(makeRunDto("one", { status: "needs-you", prompt: "Settled run" }))
      .mockResolvedValueOnce(makeRunDto("one", { status: "done", prompt: "Settled run" }))
    cancelRun.mockRejectedValue(new HttpError(409, "conflict", { code: "CONFLICT" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel run" }))
    await flush()

    expect(screen.getByText("This run already finished.")).toBeInTheDocument()
    expect(screen.getAllByText("Done", { exact: true }).length).toBeGreaterThan(0)
    expect(fetchRun).toHaveBeenCalledTimes(2)
  })

  it("retries a failed run by creating a new one and navigating to it", async () => {
    fetchRun
      .mockResolvedValueOnce(makeRunDto("one", { status: "failed", prompt: "Retry me" }))
      .mockResolvedValueOnce(makeRunDto("new", { status: "waiting", prompt: "Retry me" }))
    createRun.mockResolvedValue(makeRunDto("new", { status: "waiting", prompt: "Retry me" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Create a new run with the same prompt" }))
    await flush()

    expect(createRun).toHaveBeenCalledWith({ prompt: "Retry me", mock: true })
    expect(screen.getByRole("heading", { level: 1, name: "Retry me" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "Retry me" })).toHaveFocus()
    expect(screen.getByText("New run started.")).toBeInTheDocument()
    expect(fetchRun).toHaveBeenLastCalledWith("run-0new", expect.anything())
  })

  it("shows the retry failure inline and keeps the failed run", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "failed", prompt: "Retry me" }))
    createRun.mockRejectedValue(new HttpError(500, "internal error", { code: "INTERNAL" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Create a new run with the same prompt" }))
    await flush()

    expect(screen.getByRole("alert")).toHaveTextContent("Could not start the run.")
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing changed.")
    expect(screen.getByRole("heading", { level: 1, name: "Retry me" })).toBeInTheDocument()
  })

  it("keeps the dialog outcome message and allows retry on a cancel network error", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))
    cancelRun.mockRejectedValueOnce(new HttpError(0, "The server could not be reached"))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel run" }))
    await flush()

    expect(screen.getByRole("alert")).toHaveTextContent("Could not cancel the run.")
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Cancel run" })).toBeEnabled()
  })

  it("pauses a live run and swaps the action to Resume", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))
    pauseRun.mockResolvedValue(makeRunDto("one", { status: "paused", prompt: "Live run" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Pause" }))
    await flush()

    expect(pauseRun).toHaveBeenCalledWith("run-0one")
    expect(screen.getAllByText("Paused", { exact: true }).length).toBeGreaterThan(0)
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull()
  })

  it("resumes a paused run with the authoritative DTO", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "paused", prompt: "Paused run" }))
    resumeRun.mockResolvedValue(makeRunDto("one", { status: "waiting", prompt: "Paused run" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Resume" }))
    await flush()

    expect(resumeRun).toHaveBeenCalledWith("run-0one")
    expect(screen.getAllByText("Waiting", { exact: true }).length).toBeGreaterThan(0)
  })

  it("maps a 404 pause to the not-found state", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "working", prompt: "Live run" }))
    pauseRun.mockRejectedValue(new HttpError(404, "not found", { code: "NOT_FOUND" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Pause" }))
    await flush()

    expect(screen.getByRole("heading", { name: "Run not found." })).toBeInTheDocument()
  })

  it("shows the neutral notice and refetches on a 409 pause", async () => {
    fetchRun
      .mockResolvedValueOnce(makeRunDto("one", { status: "working", prompt: "Live run" }))
      .mockResolvedValueOnce(makeRunDto("one", { status: "done", prompt: "Live run" }))
    pauseRun.mockRejectedValue(
      new HttpError(409, "conflict", { code: "CONFLICT", detail: "cannot pause" }),
    )

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Pause" }))
    await flush()

    expect(screen.getByText("This run already changed — refreshed.")).toBeInTheDocument()
    expect(fetchRun).toHaveBeenCalledTimes(2)
  })

  it("copies the full run id and confirms it", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "done", prompt: "Copy me" }))

    renderDetail()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Copy run ID" }))
    await flush()

    expect(writeText).toHaveBeenCalledWith("run-0one")
    expect(screen.getByText("Copied")).toBeInTheDocument()
  })

  it("exposes one h1, breadcrumb navigation and the facts list", async () => {
    fetchRun.mockResolvedValue(makeRunDto("one", { status: "done", prompt: "Accessible run" }))

    renderDetail()
    await flush()

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument()
    expect(screen.getByText("Run ID")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Refresh run" })).toHaveAttribute(
      "title",
      "Refresh run",
    )
    expect(screen.getByRole("button", { name: "Copy run ID" })).toHaveAttribute(
      "title",
      "Copy run ID",
    )
  })
})
