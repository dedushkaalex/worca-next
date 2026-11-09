import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { buttonVariants } from "@/common/ui/button-variants"
import { ErrorState } from "@/common/ui/error-state"
import { cn } from "@/common/libs/cn"
import type { RunsError } from "../lib/run-error"

const LOADING_TEXT_DELAY_MS = 300

/** Nothing for 300ms, then the quiet line — the frame renders immediately. */
export const RunDetailLoading = () => {
  const [showText, setShowText] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      setShowText(true)
    }, LOADING_TEXT_DELAY_MS)

    return () => {
      clearTimeout(timer)
    }
  }, [])

  return <p className="py-16 text-meta text-muted-foreground">{showText ? "Loading run…" : ""}</p>
}

export const RunNotFound = () => (
  <ErrorState
    title="Run not found."
    description="It may have been deleted, or this link is wrong."
    action={
      <Link to={ROUTES.runs} className={cn(buttonVariants({ variant: "secondary" }))}>
        Back to runs
      </Link>
    }
    focusOnMount
  />
)

export const RunLoadError = ({
  error,
  onRetry,
}: {
  readonly error: RunsError
  readonly onRetry: () => void
}) => (
  <ErrorState
    title="Could not load this run."
    description={error.message}
    note="Nothing changed."
    code={error.code}
    details={error.detail}
    onRetry={onRetry}
    focusOnMount
  />
)
