import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import type { Run } from "../lib/run"
import type { CancelOutcome, ControlOutcome, RetryOutcome } from "./use-run-actions"

export type RunActionError = {
  readonly action: "cancel" | "retry" | "pause" | "resume"
  readonly message: string
}

type CancelFailureHandlers = {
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

type ControlKind = "pause" | "resume"

type ControlHandlers = {
  readonly onChanged: (run: Run) => void
  readonly onRefresh: () => void
  readonly onRestoreHeading: () => void
  readonly onNotFound: () => void
  readonly setNotice: (value: string) => void
  readonly setActionError: (value: RunActionError | undefined) => void
}

const handleControlOutcome = (
  kind: ControlKind,
  outcome: ControlOutcome,
  handlers: ControlHandlers,
): void => {
  if (outcome.kind === "updated") {
    handlers.onChanged(outcome.run)

    return
  }

  if (outcome.kind === "conflict" || outcome.kind === "conflict-stale") {
    handlers.setNotice("This run already changed — refreshed.")
    handlers.onRefresh()
    handlers.onRestoreHeading()

    return
  }

  if (outcome.kind === "not-found") {
    handlers.onNotFound()
    handlers.onRestoreHeading()

    return
  }

  handlers.setActionError({ action: kind, message: outcome.message })
}

type ControlRequest = {
  readonly connect: (id: string) => Promise<ControlOutcome>
  readonly kind: ControlKind
  readonly id: string
  readonly handlers: ControlHandlers
}

const requestControl = async ({ connect, kind, id, handlers }: ControlRequest): Promise<void> => {
  handleControlOutcome(kind, await connect(id), handlers)
}

type ControlRequestsParams = {
  readonly run: Run | null
  readonly pause: (id: string) => Promise<ControlOutcome>
  readonly resume: (id: string) => Promise<ControlOutcome>
  readonly onChanged: (run: Run) => void
  readonly onRefresh: () => void
  readonly onRestoreHeading: () => void
  readonly onNotFound: () => void
  readonly setNotice: (value: string) => void
  readonly setActionError: (value: RunActionError | undefined) => void
}

/** Pause/resume requests + their single action-error channel. */
const useControlRequests = ({
  run,
  pause,
  resume,
  onChanged,
  onRefresh,
  onRestoreHeading,
  onNotFound,
  setNotice,
  setActionError,
}: ControlRequestsParams): {
  readonly requestPause: () => Promise<void>
  readonly requestResume: () => Promise<void>
} => {
  const requestPause = useEvent(async (): Promise<void> => {
    if (run === null) {
      return
    }

    setActionError(undefined)

    await requestControl({
      connect: pause,
      kind: "pause",
      id: run.id,
      handlers: {
        onChanged,
        onRefresh,
        onRestoreHeading,
        onNotFound,
        setNotice,
        setActionError,
      },
    })
  })

  const requestResume = useEvent(async (): Promise<void> => {
    if (run === null) {
      return
    }

    setActionError(undefined)

    await requestControl({
      connect: resume,
      kind: "resume",
      id: run.id,
      handlers: {
        onChanged,
        onRefresh,
        onRestoreHeading,
        onNotFound,
        setNotice,
        setActionError,
      },
    })
  })

  return { requestPause, requestResume }
}

export type RunDetailActionsParams = {
  readonly run: Run | null
  readonly cancel: (id: string) => Promise<CancelOutcome>
  readonly retry: (prompt: string) => Promise<RetryOutcome>
  readonly pause: (id: string) => Promise<ControlOutcome>
  readonly resume: (id: string) => Promise<ControlOutcome>
  readonly onCancelled: (run: Run) => void
  readonly onChanged: (run: Run) => void
  readonly onNavigate: (id: string) => void
  readonly onRefresh: () => void
  readonly onRestoreFocus: () => void
  readonly onRestoreHeading: () => void
  readonly onNotFound: () => void
}

/** Owns the cancel dialog + retry navigation so the view stays a renderer. */
// oxlint-disable-next-line max-lines-per-function -- one hook owns the detail action state machine
export const useRunDetailActions = ({
  run,
  cancel,
  retry,
  pause,
  resume,
  onCancelled,
  onChanged,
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
  readonly requestPause: () => Promise<void>
  readonly requestResume: () => Promise<void>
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

  const controls = useControlRequests({
    run,
    pause,
    resume,
    onChanged,
    onRefresh,
    onRestoreHeading,
    onNotFound,
    setNotice,
    setActionError,
  })

  return {
    notice,
    actionError,
    dialogOpen,
    requestCancel,
    closeDialog,
    confirmCancel,
    confirmRetry,
    requestPause: controls.requestPause,
    requestResume: controls.requestResume,
  }
}
