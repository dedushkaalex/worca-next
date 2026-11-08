import {
  RUN_STATUSES,
  RunTransitionError,
  type RunStatus,
  type RunTransitionReason,
} from "@worca-next/contracts"
import { DateTime, Effect } from "effect"
import { Run } from "./run.ts"

/** The lifecycle events: engine progress, person actions and terminal outcomes. */
export const RUN_EVENTS = Object.freeze([
  "start",
  "progress",
  "ask",
  "answer",
  "pause",
  "resume",
  "interrupt",
  "finish",
  "fail",
  "cancel",
] as const)
export type RunEvent = (typeof RUN_EVENTS)[number]

const EVENTS: ReadonlySet<string> = new Set(RUN_EVENTS)
const STATUSES: ReadonlySet<string> = new Set(RUN_STATUSES)

/** Statuses a run can never leave (terminal immutability). */
export const TERMINAL_STATUSES: ReadonlySet<string> = new Set(["done", "failed", "cancelled"])
/** Statuses in which the engine runs or waits on the person mid-run. */
export const LIVE_STATUSES: ReadonlySet<string> = new Set(["starting", "working", "needs-you"])

type TransitionRow = Readonly<Partial<Record<RunEvent, RunStatus>>>

/** The static lifecycle table: from-status → event → next status. Deltas from the
 *  baseline: the presentation-only `ready`/`stopped` words are not stored, and
 *  `done`/`failed`/`cancelled` accept no event (terminal immutability). */
export const TRANSITION_TABLE: Readonly<Record<RunStatus, TransitionRow>> = Object.freeze({
  waiting: Object.freeze({ start: "starting", cancel: "cancelled" }),
  starting: Object.freeze({
    progress: "working",
    pause: "paused",
    interrupt: "interrupted",
    fail: "failed",
    cancel: "cancelled",
  }),
  working: Object.freeze({
    progress: "working",
    ask: "needs-you",
    pause: "paused",
    interrupt: "interrupted",
    finish: "done",
    fail: "failed",
    cancel: "cancelled",
  }),
  "needs-you": Object.freeze({
    answer: "working",
    pause: "paused",
    interrupt: "interrupted",
    fail: "failed",
    cancel: "cancelled",
  }),
  paused: Object.freeze({ resume: "working", fail: "failed", cancel: "cancelled" }),
  interrupted: Object.freeze({ resume: "working", fail: "failed", cancel: "cancelled" }),
  done: Object.freeze({}),
  failed: Object.freeze({}),
  cancelled: Object.freeze({}),
})

const eventsOf = (row: TransitionRow): ReadonlyMap<string, RunStatus> =>
  new Map(
    RUN_EVENTS.flatMap((event) => {
      const next = row[event]

      return next === undefined ? [] : [[event, next] as const]
    }),
  )

const NEXT_STATUS: ReadonlyMap<string, ReadonlyMap<string, RunStatus>> = new Map(
  RUN_STATUSES.map((status) => [status, eventsOf(TRANSITION_TABLE[status])] as const),
)

/** The status `event` moves `status` to, or undefined when the pair is not allowed. */
export const nextRunStatus = (status: string, event: string): RunStatus | undefined =>
  NEXT_STATUS.get(status)?.get(event)

const refusal = (input: {
  readonly status: string
  readonly event: string
}): RunTransitionError => {
  const reason: RunTransitionReason = STATUSES.has(input.status)
    ? EVENTS.has(input.event)
      ? "forbidden"
      : "unknown-event"
    : "unknown-status"

  return new RunTransitionError({ status: input.status, event: input.event, reason })
}

/** A timestamp that has to be stable for the rest of this transition. */
const toMillis = (value: DateTime.Utc): number => DateTime.toEpochMillis(value)

const timestampIssue = (run: Run, at: DateTime.Utc): boolean => {
  const floor = run.startedAt ?? run.updatedAt

  return toMillis(at) < toMillis(floor)
}

const isBookendTarget = (status: RunStatus): boolean =>
  LIVE_STATUSES.has(status) || status === "paused" || status === "interrupted"

/** The run after the transition, with monotonic bookends: `startedAt` is set on
 *  first entering a live/parked state, `finishedAt` on a terminal one. */
const timedRun = (input: {
  readonly run: Run
  readonly nextStatus: RunStatus
  readonly at: DateTime.Utc
}): Run => {
  const { run, nextStatus, at } = input
  const startedAt = run.startedAt ?? (isBookendTarget(nextStatus) ? at : undefined)
  const finishedAt = TERMINAL_STATUSES.has(nextStatus) ? (run.finishedAt ?? at) : run.finishedAt

  return new Run({
    id: run.id,
    prompt: run.prompt,
    status: nextStatus,
    createdAt: run.createdAt,
    updatedAt: at,
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(finishedAt === undefined ? {} : { finishedAt }),
  })
}

/** Apply one lifecycle event to a run. The error channel carries a
 *  `RunTransitionError` for an unknown status/event, a forbidden pair, or a
 *  timestamp that goes backwards; nothing is thrown. */
export const transitionRun = (
  run: Run,
  event: string,
  at: DateTime.Utc,
): Effect.Effect<Run, RunTransitionError> => {
  const nextStatus = nextRunStatus(run.status, event)

  if (nextStatus === undefined) {
    return Effect.fail(refusal({ status: run.status, event }))
  }

  if (timestampIssue(run, at)) {
    return Effect.fail(new RunTransitionError({ status: run.status, event, reason: "timestamp" }))
  }

  return Effect.succeed(timedRun({ run, nextStatus, at }))
}
