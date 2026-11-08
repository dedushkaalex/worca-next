import { useEffect, useState } from "react"
import { Button } from "@/common/ui/button"

const RESET_MS = 1200

const CopyIcon = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    className="size-3.5"
  >
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M10.5 5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5H5" />
  </svg>
)

/** Copies the full id (never a display-truncated value) and confirms in a
 *  polite status region; the button keeps its label. */
export const CopyRunId = ({ value }: { readonly value: string }) => {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")

  useEffect(() => {
    const timer =
      state === "idle"
        ? undefined
        : setTimeout(() => {
            setState("idle")
          }, RESET_MS)

    return () => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  }, [state])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setState("copied")
    } catch {
      setState("failed")
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        aria-label="Copy run ID"
        title="Copy run ID"
        onClick={() => {
          void copy()
        }}
      >
        <CopyIcon />
        <span className="copy-run-id-label">Copy</span>
      </Button>
      <output className="text-caption text-muted-foreground">
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : ""}
      </output>
    </span>
  )
}
