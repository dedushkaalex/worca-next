import type { RefObject } from "react"
import { Button } from "@/common/ui/button"

export type RunDetailActionsProps = {
  readonly canRetry: boolean
  readonly canPause: boolean
  readonly canResume: boolean
  readonly canCancel: boolean
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly isPausing: boolean
  readonly isResuming: boolean
  readonly cancelRef: RefObject<HTMLButtonElement | null>
  readonly onCancelRequest: () => void
  readonly onRetry: () => void
  readonly onPause: () => void
  readonly onResume: () => void
}

/** Detail action row: only the actions the frozen matrix allows for the status
 *  (no disabled/dead controls). */
export const RunDetailActions = ({
  canRetry,
  canPause,
  canResume,
  canCancel,
  isCancelling,
  isRetrying,
  isPausing,
  isResuming,
  cancelRef,
  onCancelRequest,
  onRetry,
  onPause,
  onResume,
}: RunDetailActionsProps) => (
  <>
    {canRetry ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          aria-label="Create a new run with the same prompt"
          title="Create a new run with the same prompt"
          onClick={onRetry}
          loading={isRetrying}
        >
          Retry
        </Button>
      </div>
    ) : null}
    {canPause ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" loading={isPausing} onClick={onPause}>
          Pause
        </Button>
      </div>
    ) : null}
    {canResume ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" loading={isResuming} onClick={onResume}>
          Resume
        </Button>
      </div>
    ) : null}
    {canCancel ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={cancelRef}
          variant="destructive"
          loading={isCancelling}
          onClick={onCancelRequest}
        >
          Cancel run
        </Button>
      </div>
    ) : null}
  </>
)
