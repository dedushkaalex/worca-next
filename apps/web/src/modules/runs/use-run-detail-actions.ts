import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import type { Run } from "./run"
import type { CancelOutcome, RetryOutcome } from "./use-run-actions"

export type RunDetailActionsParams = {
  readonly run: Run | null
  readonly cancel: (id: string) => Promise<CancelOutcome>
  readonly retry: (prompt: string) => Promise<RetryOutcome>
  readonly onCancelled: (run: Run) => void
  readonly onNavigate: (id: string) => void
  readonly onRefresh: () => void
  readonly onRestoreFocus: () => void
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
}: RunDetailActionsParams): {
  readonly notice: string
  readonly actionError: string | undefined
  readonly dialogOpen: boolean
  readonly requestCancel: () => void
  readonly closeDialog: () => void
  readonly confirmCancel: () => Promise<void>
  readonly confirmRetry: () => Promise<void>
} => {
  const [notice, setNotice] = useState("")
  const [actionError, setActionError] = useState<string | undefined>()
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

    const outcome = await cancel(run.id)

    setDialogOpen(false)

    if (outcome.kind === "cancelled") {
      onCancelled(outcome.run)

      return
    }

    if (outcome.kind === "conflict") {
      setNotice("This run already finished.")
      onRefresh()

      return
    }

    if (outcome.kind === "not-found") {
      onRefresh()

      return
    }

    setActionError(outcome.message)
  })

  const confirmRetry = useEvent(async (): Promise<void> => {
    if (run === null) {
      return
    }

    const outcome = await retry(run.title)

    if (outcome.kind === "created") {
      onNavigate(outcome.run.id)
    }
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
