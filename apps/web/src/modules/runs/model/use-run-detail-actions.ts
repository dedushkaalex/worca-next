import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import type { Run } from "../lib/run"
import type { CancelOutcome, RetryOutcome } from "./use-run-actions"

export type RunActionError = {
  readonly action: "cancel" | "retry"
  readonly message: string
}

type CancelFailureHandlers = {
  readonly onRefresh: () => void
  readonly onRestoreHeading: () => void
  readonly onNotFound: () => void
  readonly setNotice: (value: string) => void
  readonly setActionError: (value: RunActionError) => void
}

const handleCancelFailure = (
  outcome:
    | { readonly kind: "conflict" }
    | { readonly kind: "conflict-stale" }
    | { readonly kind: "not-found" }
    | { readonly kind: "error"; readonly message: string },
  handlers: CancelFailureHandlers,
): void => {
  if (outcome.kind === "conflict") {
    handlers.setNotice("This run already finished.")
    handlers.onRefresh()
  } else if (outcome.kind === "conflict-stale") {
    handlers.setNotice("The run changed on the server — refreshed.")
    handlers.onRefresh()
  } else if (outcome.kind === "not-found") {
    handlers.onNotFound()
    handlers.onRestoreHeading()

    return
  } else {
    handlers.setActionError({ action: "cancel", message: outcome.message })
  }

  handlers.onRestoreHeading()
}

export type RunDetailActionsParams = {
  readonly run: Run | null
  readonly cancel: (id: string) => Promise<CancelOutcome>
  readonly retry: (prompt: string) => Promise<RetryOutcome>
  readonly onCancelled: (run: Run) => void
  readonly onNavigate: (id: string) => void
  readonly onRefresh: () => void
  readonly onRestoreFocus: () => void
  readonly onRestoreHeading: () => void
  readonly onNotFound: () => void
}

/** Owns the cancel dialog + retry navigation so the view stays a renderer. */
export const useRunDetailActions = ({
  run,
  cancel,
  retry,
  onCancelled,
  onNavigate,
  onRefresh,
  onRestoreFocus,
  onRestoreHeading,
  onNotFound,
}: RunDetailActionsParams): {
  readonly notice: string
  readonly actionError: RunActionError | undefined
  readonly dialogOpen: boolean
  readonly requestCancel: () => void
  readonly closeDialog: () => void
  readonly confirmCancel: () => Promise<void>
  readonly confirmRetry: () => Promise<void>
} => {
  const [notice, setNotice] = useState("")
  const [actionError, setActionError] = useState<RunActionError | undefined>()
  const [dialogOpen, setDialogOpen] = useState(false)

  const closeDialog = useEvent((): void => {
    setDialogOpen(false)
    onRestoreFocus()
  })

  const requestCancel = useEvent((): void => {
    setActionError(undefined)
    setDialogOpen(true)
  })

  const confirmCancel = useEvent(async (): Promise<void> => {
    if (run === null) {
      return
    }

    setActionError(undefined)

    const outcome = await cancel(run.id)

    setDialogOpen(false)

    if (outcome.kind === "cancelled") {
      onCancelled(outcome.run)

      return
    }

    handleCancelFailure(outcome, {
      onRefresh,
      onRestoreHeading,
      onNotFound,
      setNotice,
      setActionError,
    })
  })

  const confirmRetry = useEvent(async (): Promise<void> => {
    if (run === null) {
      return
    }

    setActionError(undefined)

    const outcome = await retry(run.title)

    if (outcome.kind === "created") {
      onNavigate(outcome.run.id)

      return
    }

    setActionError({ action: "retry", message: outcome.message })
  })

  return {
    notice,
    actionError,
    dialogOpen,
    requestCancel,
    closeDialog,
    confirmCancel,
    confirmRetry,
  }
}
