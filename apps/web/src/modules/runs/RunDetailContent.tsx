import type { RefObject } from "react"
import { RunDetailLoaded } from "./RunDetailLoaded"
import { RunDetailLoading, RunLoadError, RunNotFound } from "./RunDetailStates"
import type { Run } from "./run"
import type { RunDetailState } from "./use-run"

export type RunDetailContentProps = {
  readonly state: RunDetailState
  readonly run: Run | null
  readonly now: Date
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly retryError: string | undefined
  readonly actionError: string | undefined
  readonly cancelRef: RefObject<HTMLButtonElement | null>
  readonly onCancelRequest: () => void
  readonly onRetry: () => void
  readonly onRefresh: () => void
}

/** One region for every detail state; `aria-busy` stays on this wrapper so the
 *  loading frame does not jump. */
export const RunDetailContent = ({
  state,
  run,
  now,
  isCancelling,
  isRetrying,
  retryError,
  actionError,
  cancelRef,
  onCancelRequest,
  onRetry,
  onRefresh,
}: RunDetailContentProps) => (
  <div aria-busy={state.kind === "loading"} className="min-h-64">
    {state.kind === "loading" ? <RunDetailLoading /> : null}
    {state.kind === "not-found" ? <RunNotFound /> : null}
    {state.kind === "load-error" ? <RunLoadError error={state.error} onRetry={onRefresh} /> : null}
    {run === null ? null : (
      <RunDetailLoaded
        run={run}
        now={now}
        paused={state.kind === "ready" && state.sync === "paused"}
        isCancelling={isCancelling}
        isRetrying={isRetrying}
        retryError={retryError}
        actionError={actionError}
        cancelRef={cancelRef}
        onCancelRequest={onCancelRequest}
        onRetry={onRetry}
        onRefresh={onRefresh}
      />
    )}
  </div>
)
