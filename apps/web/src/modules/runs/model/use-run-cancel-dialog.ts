import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import type { Run } from "../lib/run"
import type { CancelOutcome } from "./use-run-actions"

export type RunActionError = {
  readonly action: "cancel" | "retry" | "pause" | "resume"
  readonly message: string
}

type Params = {
  readonly run: Run | null
  readonly cancel: (id: string) => Promise<CancelOutcome>
  readonly onCancelled: (run: Run) => void
  readonly onRefresh: () => void
  readonly onRestoreFocus: () => void
  readonly onRestoreHeading: () => void
  readonly onNotFound: () => void
  readonly setNotice: (value: string) => void
  readonly setActionError: (value: RunActionError | undefined) => void
}

type FailureHandlers = {
  readonly onRefresh: () => void
  readonly onRestoreHeading: () => void
  readonly onNotFound: () => void
  readonly setNotice: (value: string) => void
  readonly setActionError: (value: RunActionError | undefined) => void
}

const handleCancelFailure = (
  outcome:
    | { readonly kind: "conflict" }
    | { readonly kind: "conflict-stale" }
    | { readonly kind: "not-found" }
    | { readonly kind: "error"; readonly message: string },
  handlers: FailureHandlers,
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

/** Cancel confirmation dialog only; notice/action-error state stays with the
 *  caller so all detail actions share one channel. */
export const useRunCancelDialog = ({
  run,
  cancel,
  onCancelled,
  onRefresh,
  onRestoreFocus,
  onRestoreHeading,
  onNotFound,
  setNotice,
  setActionError,
}: Params): {
  readonly dialogOpen: boolean
  readonly requestCancel: () => void
  readonly closeDialog: () => void
  readonly confirmCancel: () => Promise<void>
} => {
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

  return { dialogOpen, requestCancel, closeDialog, confirmCancel }
}
