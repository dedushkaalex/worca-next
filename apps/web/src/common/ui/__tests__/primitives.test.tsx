import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Badge } from "../badge"
import { Button } from "../button"
import { EmptyState } from "../empty-state"
import { ErrorState } from "../error-state"
import { StatusDot } from "../status-dot"

afterEach(cleanup)

describe("StatusDot", () => {
  it("is decorative when the word is adjacent", () => {
    const { container } = render(<StatusDot tone="live" />)
    const dot = container.firstElementChild

    expect(dot).toHaveAttribute("aria-hidden", "true")
    expect(dot).toHaveAttribute("data-tone", "live")
    expect(dot?.className).toContain("bg-status-live-ink")
  })

  it("exposes a hidden text alternative when the word is absent", () => {
    render(<StatusDot tone="danger" state="symbol" symbol="!" label="Failed" />)

    expect(screen.getByText("Failed")).toBeInTheDocument()
    expect(screen.getByText("!")).toBeInTheDocument()
  })

  it("uses the hollow style where the status map asks for it", () => {
    const { container } = render(<StatusDot tone="neutral" state="hollow" />)

    expect(container.firstElementChild?.className).toContain("border-2")
    expect(container.firstElementChild?.className).toContain("bg-transparent")
  })
})

describe("Badge", () => {
  it("renders the tinted tone classes and the word", () => {
    render(<Badge tone="attention">Needs you</Badge>)

    const badge = screen.getByText("Needs you").parentElement

    expect(badge?.className).toContain("bg-status-attention-bg")
    expect(badge?.className).toContain("text-status-attention-ink")
  })

  it("supports outline, dot and count modifiers", () => {
    const { container } = render(
      <Badge tone="success" outline dot count>
        3
      </Badge>,
    )
    const badge = container.firstElementChild

    expect(badge?.className).toContain("border-status-success-line")
    expect(badge?.className).toContain("bg-transparent")
    expect(badge?.querySelector('[data-tone="success"]')).not.toBeNull()
    expect(badge?.querySelector(".tabular-nums")).not.toBeNull()
  })
})

describe("Button", () => {
  it("defaults to type=button and calls its handler", () => {
    const onClick = vi.fn()

    render(
      <Button
        onClick={() => {
          onClick()
        }}
      >
        New run
      </Button>,
    )
    const button = screen.getByRole("button", { name: "New run" })

    expect(button).toHaveAttribute("type", "button")
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it("blocks activation while loading and exposes aria-busy", () => {
    const onClick = vi.fn()

    render(
      <Button
        loading
        onClick={() => {
          onClick()
        }}
      >
        Start run
      </Button>,
    )
    const button = screen.getByRole("button", { name: "Start run" })

    expect(button).toHaveAttribute("aria-busy", "true")
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe("EmptyState", () => {
  it("renders an h2 by default and the optional actions", () => {
    render(
      <EmptyState
        title="No runs yet."
        description="Start a run and its progress will appear here."
        action={<button type="button">New run</button>}
        secondaryAction={<button type="button">Refresh</button>}
      />,
    )

    expect(screen.getByRole("heading", { level: 2, name: "No runs yet." })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "New run" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument()
  })

  it("can render an h3 inside a card", () => {
    render(<EmptyState title="No runs match these filters." headingLevel={3} />)

    expect(screen.getByRole("heading", { level: 3 })).toBeInTheDocument()
  })
})

describe("ErrorState", () => {
  it("renders the alert, envelope details and retry action", () => {
    const onRetry = vi.fn()

    render(
      <ErrorState
        title="Could not load runs."
        description="internal error"
        code="INTERNAL"
        details="internal error"
        onRetry={() => {
          onRetry()
        }}
      />,
    )

    expect(screen.getByRole("alert")).toHaveTextContent("Could not load runs.")
    expect(screen.getByText("Details")).toBeInTheDocument()
    expect(screen.getByText("INTERNAL")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("can be a non-blocking status with a custom action", () => {
    const { container } = render(
      <ErrorState
        role="status"
        title="Could not refresh."
        action={<button type="button">Retry now</button>}
      />,
    )

    expect(container.querySelector("output")).toHaveTextContent("Could not refresh.")
    expect(screen.getByRole("button", { name: "Retry now" })).toBeInTheDocument()
  })

  it("moves focus to the heading for a full-page failure", () => {
    render(<ErrorState title="Could not load runs." focusOnMount />)

    expect(screen.getByRole("heading", { name: "Could not load runs." })).toHaveFocus()
  })
})
