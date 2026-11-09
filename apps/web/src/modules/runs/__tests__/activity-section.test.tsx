import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DateTime, Schema } from "effect"
import { StepDtoSchema } from "@worca-next/contracts"
import type { StepDto } from "@worca-next/contracts"
import { HttpError } from "@/modules/http"
import { ActivitySection } from "../containers/ActivitySection"
import type { StepState } from "../lib/step"
import { useRunSteps } from "../model/use-run-steps"

const fetchRunSteps = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return { ...actual, fetchRunSteps }
})

const NOW = new Date("2026-11-09T12:00:00.000Z")

const decodeStep = Schema.decodeUnknownSync(StepDtoSchema)
const makeStep = (nodeId: string, state: StepState, overrides: Partial<StepDto> = {}): StepDto =>
  decodeStep({
    id: crypto.randomUUID(),
    runId: "run-1",
    nodeExecutionId: `${nodeId}:1`,
    nodeId,
    state,
    attempt: 1,
    cycle: 1,
    availableAt: DateTime.makeUnsafe("2026-11-09T11:59:00.000Z"),
    createdAt: DateTime.makeUnsafe("2026-11-09T11:59:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-11-09T11:59:30.000Z"),
    ...overrides,
  })

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

const renderActivity = (active = true, hasWorkflow = true) =>
  render(<ActivitySection runId="run-1" active={active} hasWorkflow={hasWorkflow} now={NOW} />)

beforeEach(() => {
  fetchRunSteps.mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" })
})

describe("ActivitySection", () => {
  it("shows the loading line while the steps request is pending", () => {
    fetchRunSteps.mockReturnValue(new Promise(() => {}))

    renderActivity()

    expect(screen.getByRole("heading", { level: 2, name: "Activity" })).toBeInTheDocument()
    expect(screen.getByText("Loading steps…")).toBeInTheDocument()
  })

  it("shows the workflow-less empty state for a prompt-only run", async () => {
    fetchRunSteps.mockResolvedValue([])

    renderActivity(true, false)

    expect(await screen.findByText("No steps — this run has no workflow.")).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Run steps" })).toBeNull()
  })

  it("does not announce the initial step snapshot", async () => {
    fetchRunSteps.mockResolvedValue([makeStep("plan", "running")])

    const { container } = render(<ActivitySection runId="run-1" active hasWorkflow now={NOW} />)

    expect(await screen.findByRole("list")).toBeInTheDocument()
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("")
  })

  it("renders ordered steps with state, node, attempt/cycle and duration", async () => {
    fetchRunSteps.mockResolvedValue([
      makeStep("plan", "done"),
      makeStep("implement", "running", { attempt: 2, cycle: 2 }),
      makeStep("review", "pending"),
    ])

    renderActivity()

    const list = await screen.findByRole("list")
    const rows = Array.from(list.querySelectorAll("li"))

    expect(rows).toHaveLength(3)
    expect(rows.map((row) => row.textContent)).toStrictEqual([
      expect.stringContaining("plan"),
      expect.stringContaining("implement"),
      expect.stringContaining("review"),
    ])
    expect(screen.getAllByText("Done", { exact: true }).length).toBeGreaterThan(0)
    expect(screen.getAllByText("Running", { exact: true }).length).toBeGreaterThan(0)
    expect(screen.getByText("Pending", { exact: true })).toBeInTheDocument()
    expect(screen.getByText(/Attempt 2 · Cycle 2/u)).toBeInTheDocument()
    expect(screen.getByText(/Duration 30s/u)).toBeInTheDocument()
  })

  it("renders the steps load error with retry", async () => {
    fetchRunSteps
      .mockRejectedValueOnce(new HttpError(500, "internal error", { code: "INTERNAL" }))
      .mockResolvedValueOnce([makeStep("plan", "done")])

    renderActivity()

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load steps.")
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing changed.")

    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await flush()

    expect(screen.getByRole("list")).toBeInTheDocument()
  })

  it("announces step changes politely at most once per poll", async () => {
    vi.useFakeTimers()
    fetchRunSteps
      .mockResolvedValueOnce([makeStep("plan", "running")])
      .mockResolvedValueOnce([makeStep("plan", "done")])
      .mockResolvedValue([makeStep("plan", "done")])

    renderActivity()
    await flush()

    act(() => {
      vi.advanceTimersByTime(3000)
    })
    await flush()
    await flush()

    expect(screen.getByText("plan is done.")).toBeInTheDocument()
  })
})

describe("useRunSteps", () => {
  it("polls while active and pauses on a hidden tab", async () => {
    vi.useFakeTimers()
    fetchRunSteps.mockResolvedValue([makeStep("plan", "running")])

    renderHookSteps()

    await flush()
    expect(fetchRunSteps).toHaveBeenCalledTimes(1)

    act(() => {
      vi.advanceTimersByTime(3000)
    })
    await flush()
    expect(fetchRunSteps).toHaveBeenCalledTimes(2)

    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" })
    document.dispatchEvent(new Event("visibilitychange"))

    act(() => {
      vi.advanceTimersByTime(9000)
    })
    await flush()
    expect(fetchRunSteps).toHaveBeenCalledTimes(2)
  })
})

const renderHookSteps = (runId = "run-1") =>
  renderHook(({ id }: { id: string }) => useRunSteps(id, { active: true }), {
    initialProps: { id: runId },
  })
