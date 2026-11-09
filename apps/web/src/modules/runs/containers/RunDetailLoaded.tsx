import type { RefObject } from "react"
import type { RunActionError as RunActionErrorState } from "../model/use-run-detail-actions"
import { Button } from "@/common/ui/button"
import { RunFacts } from "./RunFacts"
import { WorkflowDetailSections } from "./WorkflowDetailSections"
import { RunActionError } from "../presentational/RunActionError"
import { RunDetailActions } from "../presentational/RunDetailActions"
import { RunStatusLine } from "../presentational/RunStatusLine"
import type { Run } from "../lib/run"
import { isTerminalStatus } from "../lib/run"
import {
  canCancelRun,
  canPauseRun,
  canResumeRun,
  canRetryRun,
  runDetailNote,
} from "../lib/run-detail"

const RunPausedBanner = ({ onRefresh }: { readonly onRefresh: () => void }) => (
  <output className="flex items-center gap-3 text-meta text-muted-foreground">
    <span>Updates paused — retrying…</span>
    <Button variant="ghost" size="sm" onClick={onRefresh}>
      Retry now
    </Button>
  </output>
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

type ActionErrorHandlers = {
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly isPausing: boolean
  readonly isResuming: boolean
  readonly onCancelRequest: () => void
  readonly onRetry: () => void
  readonly onPause: () => void
  readonly onResume: () => void
}

const ACTION_ERROR_TITLES = {
  cancel: "Could not cancel the run.",
  retry: "Could not start the run.",
  pause: "Could not pause the run.",
  resume: "Could not resume the run.",
} as const

const resolveActionError = (
  error: RunActionErrorState | undefined,
  handlers: ActionErrorHandlers,
): { title: string; message: string; isPending: boolean; onAction: () => void } | null => {
  if (error === undefined) {
    return null
  }

  const config = {
    cancel: { isPending: handlers.isCancelling, onAction: handlers.onCancelRequest },
    retry: { isPending: handlers.isRetrying, onAction: handlers.onRetry },
    pause: { isPending: handlers.isPausing, onAction: handlers.onPause },
    resume: { isPending: handlers.isResuming, onAction: handlers.onResume },
  }[error.action]

  return {
    title: ACTION_ERROR_TITLES[error.action],
    message: error.message,
    ...config,
  }
}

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

  const actionErrorView = resolveActionError(actionError, {
    isCancelling,
    isRetrying,
    isPausing,
    isResuming,
    onCancelRequest,
    onRetry,
    onPause,
    onResume,
  })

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
      {actionErrorView === null ? null : (
        <RunActionError
          title={actionErrorView.title}
          message={actionErrorView.message}
          actionLabel="Try again"
          isPending={actionErrorView.isPending}
          onAction={actionErrorView.onAction}
        />
      )}
      <RunDetailActions
        canRetry={canRetryRun(run.status)}
        canPause={canPauseRun(run.status)}
        canResume={canResumeRun(run.status)}
        canCancel={canCancelRun(run.status)}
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
      <WorkflowDetailSections
        key={run.id}
        runId={run.id}
        active={!isTerminalStatus(run.status)}
        now={now}
        hasWorkflow={run.workflowId !== undefined}
        runPollPaused={paused}
      />
    </div>
  )
}
