import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Schema } from "effect"
import { RunEventDtoSchema } from "@worca-next/contracts"
import type { RunEventDto } from "@worca-next/contracts"
import { HttpError } from "@/modules/http"
import { TimelineSection } from "../containers/TimelineSection"

const fetchRunEvents = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return { ...actual, fetchRunEvents }
})

const NOW = new Date("2026-11-09T12:00:00.000Z")
const decodeEvent = Schema.decodeUnknownSync(RunEventDtoSchema)

const makeEvent = (sequence: number, type: RunEventDto["type"], payload: Record<string, unknown>) =>
  decodeEvent({
    eventId: `ev-${sequence}-12345678`,
    runId: "run-1",
    sequence,
    type,
    payload,
    occurredAt: "2026-11-09T11:59:00.000Z",
  })

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  fetchRunEvents.mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("TimelineSection", () => {
  it("renders events as a log and summarizes typed payloads", async () => {
    fetchRunEvents.mockResolvedValue([
      makeEvent(0, "created", { status: "starting" }),
      makeEvent(1, "step", {
        nodeId: "plan",
        nodeExecutionId: "plan:1",
        kind: "agent",
        state: "running",
        attempt: 1,
        cycle: 0,
      }),
      makeEvent(2, "warning", { code: "W1", message: "Heads up" }),
    ])

    render(<TimelineSection runId="run-1" active now={NOW} />)

    expect(await screen.findByRole("log", { name: "Run events" })).toBeInTheDocument()
    expect(screen.getByText("created")).toBeInTheDocument()
    expect(screen.getByText(/plan · attempt 1 · cycle 0/u)).toBeInTheDocument()
    expect(screen.getByText("W1: Heads up")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 2, name: "Timeline" })).toBeInTheDocument()
  })

  it("appends cursor results and announces the increase", async () => {
    vi.useFakeTimers()
    fetchRunEvents
      .mockResolvedValueOnce([makeEvent(0, "created", { status: "starting" })])
      .mockResolvedValueOnce([
        makeEvent(0, "created", { status: "starting" }),
        makeEvent(1, "warning", { code: "W1", message: "Heads up" }),
      ])
      .mockResolvedValue([makeEvent(1, "warning", { code: "W1", message: "Heads up" })])

    render(<TimelineSection runId="run-1" active now={NOW} />)
    await flush()

    act(() => {
      vi.advanceTimersByTime(3000)
    })
    await flush()
    await flush()

    vi.useRealTimers()

    expect(await screen.findByText("1 new event(s).")).toBeInTheDocument()
    expect(screen.getByText("W1: Heads up")).toBeInTheDocument()
  })

  it("shows the events load error with retry", async () => {
    fetchRunEvents
      .mockRejectedValueOnce(new HttpError(500, "internal error", { code: "INTERNAL" }))
      .mockResolvedValueOnce([makeEvent(0, "created", { status: "starting" })])

    render(<TimelineSection runId="run-1" active now={NOW} />)

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load events.")
    screen.getByRole("button", { name: "Try again" }).click()
    await flush()

    expect(await screen.findByRole("log", { name: "Run events" })).toBeInTheDocument()
  })
})
