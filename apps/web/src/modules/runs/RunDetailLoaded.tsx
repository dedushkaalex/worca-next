import type { RefObject } from "react"
import type { RunActionError as RunActionErrorState } from "./use-run-detail-actions"
import { Button } from "@/common/ui/button"
import { NewRunLink } from "./NewRunLink"
import { RunFacts } from "./RunFacts"
import { RunStatusLine } from "./RunStatusLine"
import type { Run } from "./run"
import { canCancelRun, canRetryRun, runDetailNote } from "./run-detail"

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
  readonly actionError: RunActionErrorState | undefined
  readonly cancelRef: RefObject<HTMLButtonElement | null>
  readonly onCancelRequest: () => void
  readonly onRetry: () => void
  readonly onRefresh: () => void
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
  actionError,
  cancelRef,
  onCancelRequest,
  onRetry,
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
          title={
            actionError.action === "retry"
              ? "Could not start the run."
              : "Could not cancel the run."
          }
          message={actionError.message}
          actionLabel="Try again"
          isPending={actionError.action === "retry" ? isRetrying : isCancelling}
          onAction={actionError.action === "retry" ? onRetry : onCancelRequest}
        />
      )}
      {canRetryRun(run.status) ? (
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
      {canCancelRun(run.status) ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ref={cancelRef}
            variant="destructive"
            onClick={onCancelRequest}
            loading={isCancelling}
          >
            Cancel run
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** Head actions shared by every detail state: manual refresh + the one primary
 *  `New run` (destination T6.3). */
export const RunDetailHeadActions = ({
  onRefresh,
  isRefreshing,
}: {
  readonly onRefresh: () => void
  readonly isRefreshing: boolean
}) => (
  <div className="flex items-center gap-2">
    <Button
      variant="ghost"
      size="icon"
      aria-label="Refresh run"
      title="Refresh run"
      loading={isRefreshing}
      onClick={onRefresh}
    >
      {isRefreshing ? null : (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="size-4"
        >
          <path d="M13 8a5 5 0 1 1-1.5-3.6" strokeLinecap="round" />
          <path d="M13 2.5V5h-2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </Button>
    <NewRunLink />
  </div>
)
