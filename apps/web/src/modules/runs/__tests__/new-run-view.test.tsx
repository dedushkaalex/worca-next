import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HttpError } from "@/modules/http"
import { NewRunView } from "../containers/NewRunView"
import { makeRunDto } from "./test-dto"

const createRun = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return { ...actual, createRun }
})

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

const renderNewRun = () =>
  render(
    <MemoryRouter initialEntries={["/runs/new"]}>
      <Routes>
        <Route path="/runs/new" element={<NewRunView />} />
        <Route path="/runs/:id" element={<p>detail page</p>} />
        <Route path="/runs" element={<p>runs list</p>} />
      </Routes>
    </MemoryRouter>,
  )

const promptField = (): HTMLTextAreaElement =>
  screen.getByLabelText<HTMLTextAreaElement>(/What should the run do/u)

const typePrompt = (value: string): void => {
  fireEvent.change(promptField(), { target: { value } })
}

const clickStart = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "Start run" }))
}

beforeEach(() => {
  createRun.mockReset()
  createRun.mockResolvedValue(makeRunDto("new", { status: "waiting", prompt: "Do the thing" }))
})

afterEach(() => {
  cleanup()
})

describe("NewRunView", () => {
  it("renders the prompt, engine selector and counter with the mock engine on", () => {
    renderNewRun()

    expect(screen.getByRole("heading", { level: 1, name: "New run" })).toBeInTheDocument()
    expect(promptField()).toHaveFocus()
    expect(promptField()).toHaveAttribute("spellcheck", "false")
    expect(screen.getByRole("radio", { name: "Mock engine" })).toBeChecked()
    expect(screen.getByRole("radio", { name: "Real engine (OMP)" })).toBeEnabled()
    expect(screen.getByText("Mock engine — deterministic, no provider calls.")).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: "Server default" })).toBeChecked()
    expect(screen.getByRole("radio", { name: "Strict" })).toBeEnabled()
    expect(screen.getByText("0 characters")).toBeInTheDocument()
    expect(promptField()).toHaveAttribute("aria-required", "true")
    expect(document.title).toBe("New run · Runs · Worca")

    typePrompt("Do the thing")
    expect(screen.getByText("12 characters")).toBeInTheDocument()
  })

  it("keeps Start run disabled until the prompt has non-whitespace text", () => {
    renderNewRun()

    const start = screen.getByRole("button", { name: "Start run" })

    expect(start).toBeDisabled()

    typePrompt("   ")
    expect(start).toBeDisabled()

    typePrompt("Real task")
    expect(start).toBeEnabled()
  })

  it("refuses an empty submit inline and focuses the field", async () => {
    renderNewRun()

    const form = screen.getByRole("button", { name: "Start run" }).closest("form")

    if (form === null) {
      throw new Error("expected a form")
    }

    fireEvent.submit(form)
    await flush()

    expect(screen.getByText("Enter a task.")).toBeInTheDocument()
    expect(promptField()).toHaveFocus()
    expect(promptField()).toHaveAttribute("aria-invalid", "true")
    expect(createRun).not.toHaveBeenCalled()
  })

  it("creates a mock run and replaces the route with the detail page", async () => {
    renderNewRun()

    typePrompt("Do the thing")
    fireEvent.click(screen.getByRole("radio", { name: "Strict" }))
    clickStart()
    await flush()

    expect(createRun).toHaveBeenCalledWith(
      { prompt: "Do the thing", mock: true, guardrails: "strict" },
      expect.anything(),
    )
    expect(screen.getByText("detail page")).toBeInTheDocument()
  })

  it("shows a busy submit that cannot double-submit", async () => {
    let resolveCreate: ((value: ReturnType<typeof makeRunDto>) => void) | null = null
    createRun.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
    )

    renderNewRun()
    typePrompt("Slow task")
    clickStart()
    await flush()

    const start = screen.getByRole("button", { name: "Start run" })

    expect(start).toHaveAttribute("aria-busy", "true")
    expect(start).toBeDisabled()

    const form = start.closest("form")

    if (form === null) {
      throw new Error("expected a form")
    }

    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(createRun).toHaveBeenCalledTimes(1)

    act(() => {
      resolveCreate?.(makeRunDto("new", { status: "waiting", prompt: "Slow task" }))
    })
    await flush()

    expect(screen.getByText("detail page")).toBeInTheDocument()
  })

  it("lets Cancel work while submitting and ignores the late success", async () => {
    let resolveCreate: ((value: ReturnType<typeof makeRunDto>) => void) | null = null
    createRun.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
    )

    renderNewRun()
    typePrompt("Leave me")
    clickStart()
    await flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.getByText("runs list")).toBeInTheDocument()

    act(() => {
      resolveCreate?.(makeRunDto("new", { status: "waiting", prompt: "Leave me" }))
    })
    await flush()

    expect(screen.getByText("runs list")).toBeInTheDocument()
    expect(screen.queryByText("detail page")).toBeNull()
  })

  it("does not navigate when the person leaves via the breadcrumb mid-submit", async () => {
    let resolveCreate: ((value: ReturnType<typeof makeRunDto>) => void) | null = null
    createRun.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
    )

    renderNewRun()
    typePrompt("Leave by breadcrumb")
    clickStart()
    await flush()

    fireEvent.click(screen.getByRole("link", { name: "Runs" }))
    expect(screen.getByText("runs list")).toBeInTheDocument()

    act(() => {
      resolveCreate?.(makeRunDto("new", { status: "waiting", prompt: "Leave by breadcrumb" }))
    })
    await flush()

    expect(screen.getByText("runs list")).toBeInTheDocument()
    expect(screen.queryByText("detail page")).toBeNull()
  })

  it("renders a 400 as an inline field error and preserves the prompt", async () => {
    createRun.mockRejectedValue(
      new HttpError(400, "invalid request", {
        code: "BAD_REQUEST",
        detail: "prompt must not be empty",
      }),
    )

    renderNewRun()
    typePrompt("Do the thing")
    clickStart()
    await flush()

    expect(screen.getByText("prompt must not be empty")).toBeInTheDocument()
    expect(promptField()).toHaveFocus()
    expect(promptField().value).toBe("Do the thing")
  })

  it("renders a 422 as an actionable engine error", async () => {
    createRun.mockRejectedValue(
      new HttpError(422, "unprocessable", {
        code: "UNPROCESSABLE",
        detail: "OMP engine unavailable: cannot run 'omp' (ENOENT). Install oh-my-pi",
      }),
    )

    renderNewRun()
    typePrompt("Do the thing")
    clickStart()
    await flush()

    expect(screen.getByRole("alert")).toHaveTextContent("Could not start the run.")
    expect(screen.getByRole("alert")).toHaveTextContent("OMP engine unavailable")
    expect(promptField().value).toBe("Do the thing")
  })

  it("clears the guardrail selection back to the server default", async () => {
    renderNewRun()
    typePrompt("Do the thing")
    fireEvent.click(screen.getByRole("radio", { name: "Strict" }))
    fireEvent.click(screen.getByRole("radio", { name: "Server default" }))
    clickStart()
    await flush()

    expect(createRun).toHaveBeenCalledWith(
      { prompt: "Do the thing", mock: true },
      expect.anything(),
    )
  })

  it("submits mock:false when the real OMP engine is selected", async () => {
    renderNewRun()
    typePrompt("Do the thing")
    fireEvent.click(screen.getByRole("radio", { name: "Real engine (OMP)" }))
    clickStart()
    await flush()

    expect(createRun).toHaveBeenCalledWith(
      { prompt: "Do the thing", mock: false },
      expect.anything(),
    )
  })

  it("keeps the prompt and retries after a 500", async () => {
    createRun
      .mockRejectedValueOnce(new HttpError(500, "internal error", { code: "INTERNAL" }))
      .mockResolvedValueOnce(makeRunDto("new", { status: "waiting", prompt: "Retry task" }))

    renderNewRun()
    typePrompt("Retry task")
    clickStart()
    await flush()

    expect(screen.getByRole("alert")).toHaveTextContent("Could not start the run.")
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing changed.")
    expect(screen.getByText("Details")).toBeInTheDocument()
    expect(promptField().value).toBe("Retry task")

    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await flush()

    expect(createRun).toHaveBeenCalledTimes(2)
    expect(screen.getByText("detail page")).toBeInTheDocument()
  })

  it("cancels immediately when empty and confirms when a prompt exists", () => {
    renderNewRun()

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.getByText("runs list")).toBeInTheDocument()

    cleanup()
    renderNewRun()
    typePrompt("Keep me")

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.getByText("Discard this prompt?")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.queryByText("Discard this prompt?")).toBeNull()
    expect(promptField().value).toBe("Keep me")

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.click(screen.getByRole("button", { name: "Discard" }))
    expect(screen.getByText("runs list")).toBeInTheDocument()
  })
})
