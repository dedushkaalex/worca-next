import type { RefObject } from "react"
import { Button } from "@/common/ui/button"

export type DiscardPromptConfirmProps = {
  readonly open: boolean
  readonly confirmRef: RefObject<HTMLButtonElement | null>
  readonly onKeepEditing: () => void
  readonly onDiscard: () => void
}

/** Inline (non-modal) confirmation for leaving with a non-empty prompt. */
export const DiscardPromptConfirm = ({
  open,
  confirmRef,
  onKeepEditing,
  onDiscard,
}: DiscardPromptConfirmProps) =>
  open ? (
    <div
      role="alertdialog"
      aria-labelledby="discard-prompt-title"
      className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-border bg-background px-3 py-2"
    >
      <p id="discard-prompt-title" className="text-body">
        Discard this prompt?
      </p>
      <div className="flex gap-2">
        <Button ref={confirmRef} variant="secondary" size="sm" onClick={onKeepEditing}>
          Keep editing
        </Button>
        <Button variant="destructive" size="sm" onClick={onDiscard}>
          Discard
        </Button>
      </div>
    </div>
  ) : null
