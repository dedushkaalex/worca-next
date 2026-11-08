import type { RefObject } from "react"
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

export type RunDetailLoadedProps = {
  readonly run: Run
  readonly now: Date
  readonly paused: boolean
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly retryError: string | undefined
  readonly actionError: string | undefined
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
  paused,
  isCancelling,
  isRetrying,
  retryError,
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
        <RunStatusLine run={run} now={now} />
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
      {retryError === undefined ? null : (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-sm border border-status-danger-line bg-status-danger-bg px-3 py-2"
        >
          <p className="text-body-strong text-status-danger-ink">Could not start the run.</p>
          <p className="text-meta text-muted-foreground">{retryError} Nothing changed.</p>
          <Button variant="secondary" size="sm" onClick={onRetry} loading={isRetrying}>
            Try again
          </Button>
        </div>
      )}
      {actionError === undefined ? null : (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-sm border border-status-danger-line bg-status-danger-bg px-3 py-2"
        >
          <p className="text-body-strong text-status-danger-ink">Could not cancel the run.</p>
          <p className="text-meta text-muted-foreground">{actionError} Nothing changed.</p>
          <Button variant="secondary" size="sm" onClick={onCancelRequest} disabled={isCancelling}>
            Try again
          </Button>
        </div>
      )}
      {canRetryRun(run.status) ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={onRetry} loading={isRetrying}>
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
