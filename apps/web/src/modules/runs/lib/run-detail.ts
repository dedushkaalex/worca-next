import { formatDuration } from "@/common/libs/time-format"
import { isTerminalStatus } from "./run"
import type { Run, RunStatus } from "./run"

/** Design: h1 = first line of the prompt, ≤120 code points, ellipsis. */
export const RUN_TITLE_LIMIT = 120

export const runHeadline = (prompt: string): string => {
  const firstLine = prompt.split("\n")[0]?.trim() ?? ""

  const codePoints = Array.from(firstLine)

  return codePoints.length <= RUN_TITLE_LIMIT
    ? firstLine
    : `${codePoints.slice(0, RUN_TITLE_LIMIT - 1).join("")}…`
}

/** Status-specific truthful note (docs/design/flows.md Flow B). */
export const RUN_DETAIL_NOTES: Partial<Record<RunStatus, string>> = {
  waiting: "Waiting to start.",
  "needs-you": "This run is waiting for an answer.",
  paused: "Paused.",
  interrupted: "Stopped before finishing.",
  failed: "This run failed.",
}

export const runDetailNote = (status: RunStatus): string | undefined => RUN_DETAIL_NOTES[status]

const CANCELLABLE: ReadonlySet<RunStatus> = new Set([
  "waiting",
  "starting",
  "working",
  "needs-you",
  "paused",
  "interrupted",
])

export const canCancelRun = (status: RunStatus): boolean => CANCELLABLE.has(status)

/** Retry is create-only and appears for `failed` (frozen matrix / Flow C). */
export const canRetryRun = (status: RunStatus): boolean => status === "failed"

/** Pause is offered only for the live statuses the product matrix allows. */
export const canPauseRun = (status: RunStatus): boolean =>
  status === "starting" || status === "working" || status === "needs-you"

/** M1 resume is strict paused-only (docs/api/RUNS.md, T3.10a). */
export const canResumeRun = (status: RunStatus): boolean => status === "paused"

/**
 * Duration follows product S2-2: finished − started when both exist, now −
 * started while live, now − created for a waiting run, and nothing when the run
 * never started/was cancelled before it started. `undefined` means "omit".
 */
export const runDurationLabel = (run: Run, now: Date): string | undefined => {
  if (run.startedAt !== undefined) {
    return formatDuration(
      run.startedAt,
      run.finishedAt ?? (isTerminalStatus(run.status) ? undefined : now),
    )
  }

  if (run.status === "waiting") {
    return formatDuration(run.createdAt, now)
  }

  return undefined
}

/** Page h1 for the three states: the run headline, a generic `Run`, or the
 *  not-found title (the frame keeps exactly one h1). */
export const runDetailHeading = (
  run: Run | null,
  state: "not-found" | "ready" | "other",
): string => {
  if (state === "not-found" || run === null) {
    return "Run"
  }

  return runHeadline(run.title)
}

/** The clock used for relative freshness: the newer of the 30 s tick and the
 *  last successful fetch, so a live poll is never older than a clock tick. */
export const newestTimestamp = (tick: Date | undefined, fallback: Date): Date =>
  tick !== undefined && tick.getTime() > fallback.getTime() ? tick : fallback
