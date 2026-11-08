import { useEffect, useRef } from "react"
import { Button } from "@/common/ui/button"

export type RunCancelDialogProps = {
  readonly open: boolean
  readonly isPending: boolean
  readonly onConfirm: () => void
  readonly onClose: () => void
}

/** Only enabled controls inside the dialog participate in the Tab cycle. */
const focusableIn = (dialog: HTMLDialogElement | null): ReadonlyArray<HTMLElement> => {
  if (dialog === null) {
    return []
  }

  return [
    ...dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ]
}

/** Product A11Y-6: the dialog is the only focus trap. Tab wraps at both ends. */
const trapTab = (event: KeyboardEvent, dialog: HTMLDialogElement | null): void => {
  const focusable = focusableIn(dialog)

  if (focusable.length === 0) {
    return
  }

  const first = focusable.at(0)
  const last = focusable.at(-1)

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

/** Confirmation dialog (product S2-6): Esc closes, the safe choice (`Keep
 *  running`) takes initial focus, and the destructive action states its effect. */
export const RunCancelDialog = ({ open, isPending, onConfirm, onClose }: RunCancelDialogProps) => {
  const safeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }

    safeRef.current?.focus()
  }, [open])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!open) {
        return
      }

      if (event.key === "Escape") {
        event.preventDefault()

        if (!isPending) {
          onClose()
        }

        return
      }

      if (event.key === "Tab") {
        trapTab(event, dialogRef.current)
      }
    }

    document.addEventListener("keydown", onKeyDown)

    return () => {
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open, isPending, onClose])

  if (!open) {
    return null
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4">
      <dialog
        ref={dialogRef}
        open
        aria-modal="true"
        aria-labelledby="cancel-run-title"
        aria-describedby="cancel-run-description"
        className="flex w-full max-w-md flex-col gap-4 rounded-md border border-border bg-card p-6 text-foreground shadow-lg"
      >
        <h2 id="cancel-run-title" className="text-title text-foreground">
          Cancel this run?
        </h2>
        <p id="cancel-run-description" className="text-body text-muted-foreground">
          The run will stop and keeps its history. Finished runs are not affected.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={safeRef} variant="secondary" onClick={onClose} disabled={isPending}>
            Keep running
          </Button>
          <Button variant="destructive" loading={isPending} onClick={onConfirm}>
            Cancel run
          </Button>
        </div>
      </dialog>
    </div>
  )
}
