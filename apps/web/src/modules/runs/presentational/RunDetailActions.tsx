import type { RefObject } from "react"
import { Button } from "@/common/ui/button"
import type { RunStatus } from "../lib/run"
import { canCancelRun, canPauseRun, canResumeRun, canRetryRun } from "../lib/run-detail"

export type RunDetailActionsProps = {
  readonly status: RunStatus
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
  status,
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
    {canRetryRun(status) ? (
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
    {canPauseRun(status) ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" loading={isPausing} onClick={onPause}>
          Pause
        </Button>
      </div>
    ) : null}
    {canResumeRun(status) ? (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" loading={isResuming} onClick={onResume}>
          Resume
        </Button>
      </div>
    ) : null}
    {canCancelRun(status) ? (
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
