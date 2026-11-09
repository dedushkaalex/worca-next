import type { RefObject } from "react"
import type { RunActionError as RunActionErrorState } from "../model/use-run-detail-actions"
import { Button } from "@/common/ui/button"
import { RunFacts } from "./RunFacts"
import { ActivitySection } from "./ActivitySection"
import { RunDetailActions } from "../presentational/RunDetailActions"
import { RunStatusLine } from "../presentational/RunStatusLine"
import type { Run } from "../lib/run"
import { isTerminalStatus } from "../lib/run"
import { runDetailNote } from "../lib/run-detail"

const RunPausedBanner = ({ onRefresh }: { readonly onRefresh: () => void }) => (
  <output className="flex items-center gap-3 text-meta text-muted-foreground">
    <span>Updates paused — retrying…</span>
    <Button variant="ghost" size="sm" onClick={onRefresh}>
      Retry now
    </Button>
  </output>
)

type RunActionErrorProps = {
  readonly title: string
  readonly message: string
  readonly actionLabel: string
  readonly isPending: boolean
  readonly onAction: () => void
}

const RunActionError = ({
  title,
  message,
  actionLabel,
  isPending,
  onAction,
}: RunActionErrorProps) => (
  <div
    role="alert"
    className="flex flex-col items-start gap-2 rounded-sm border border-status-danger-line bg-status-danger-bg px-3 py-2"
  >
    <p className="text-body-strong text-status-danger-ink">{title}</p>
    <p className="text-meta text-muted-foreground">{message}</p>
    <p className="text-meta text-muted-foreground">Nothing changed.</p>
    <Button variant="secondary" size="sm" onClick={onAction} loading={isPending}>
      {actionLabel}
    </Button>
  </div>
)

export type RunDetailLoadedProps = {
  readonly run: Run
  readonly now: Date
  readonly refreshedAt: Date
  readonly paused: boolean
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly isPausing: boolean
  readonly isResuming: boolean
  readonly actionError: RunActionErrorState | undefined
  readonly cancelRef: RefObject<HTMLButtonElement | null>
  readonly onCancelRequest: () => void
  readonly onRetry: () => void
  readonly onPause: () => void
  readonly onResume: () => void
  readonly onRefresh: () => void
}

const ACTION_ERROR_TITLES = {
  cancel: "Could not cancel the run.",
  retry: "Could not start the run.",
  pause: "Could not pause the run.",
  resume: "Could not resume the run.",
} as const

/** Loaded detail body: status line, truthful note, facts `<dl>`, full prompt
 *  and only the actions the frozen matrix allows. */
export const RunDetailLoaded = ({
  run,
  now,
  refreshedAt,
  paused,
  isCancelling,
  isRetrying,
  isPausing,
  isResuming,
  actionError,
  cancelRef,
  onCancelRequest,
  onRetry,
  onPause,
  onResume,
  onRefresh,
}: RunDetailLoadedProps) => {
  const note = runDetailNote(run.status)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <RunStatusLine run={run} now={now} refreshedAt={refreshedAt} />
        {note === undefined ? null : <p className="text-meta text-muted-foreground">{note}</p>}
      </div>
      {paused ? <RunPausedBanner onRefresh={onRefresh} /> : null}
      <RunFacts run={run} now={now} />
      <section aria-labelledby="run-prompt-heading" className="flex flex-col gap-2">
        <h2 id="run-prompt-heading" className="text-heading text-foreground">
          Prompt
        </h2>
        <p className="max-w-prose whitespace-pre-wrap break-words text-body text-foreground">
          {run.title}
        </p>
      </section>
      {actionError === undefined ? null : (
        <RunActionError
          title={ACTION_ERROR_TITLES[actionError.action]}
          message={actionError.message}
          actionLabel="Try again"
          isPending={
            actionError.action === "retry"
              ? isRetrying
              : actionError.action === "cancel"
                ? isCancelling
                : actionError.action === "pause"
                  ? isPausing
                  : isResuming
          }
          onAction={
            actionError.action === "retry"
              ? onRetry
              : actionError.action === "cancel"
                ? onCancelRequest
                : actionError.action === "pause"
                  ? onPause
                  : onResume
          }
        />
      )}
      <RunDetailActions
        status={run.status}
        isCancelling={isCancelling}
        isRetrying={isRetrying}
        isPausing={isPausing}
        isResuming={isResuming}
        cancelRef={cancelRef}
        onCancelRequest={onCancelRequest}
        onRetry={onRetry}
        onPause={onPause}
        onResume={onResume}
      />
      <ActivitySection runId={run.id} active={!isTerminalStatus(run.status)} now={now} />
    </div>
  )
}
