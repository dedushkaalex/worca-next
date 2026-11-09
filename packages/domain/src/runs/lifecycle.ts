import {
  RUN_EVENTS,
  RUN_STATUSES,
  RunEventSchema,
  RunStatusSchema,
  type RunEvent,
  type RunStatus,
} from "@worca-next/contracts"
import { DateTime, Effect, Schema } from "effect"
import { Run } from "./run.ts"

export { RUN_EVENTS, type RunEvent }

/** Why a lifecycle transition was refused (never thrown: the domain returns it
 *  in the Effect error channel). */
export const RUN_TRANSITION_REASONS = Object.freeze(["forbidden", "timestamp"] as const)
export type RunTransitionReason = (typeof RUN_TRANSITION_REASONS)[number]

export class RunTransitionError extends Schema.TaggedError<
  RunTransitionError,
  { readonly brand: unique symbol }
>()("RunTransitionError", {
  status: RunStatusSchema,
  event: RunEventSchema,
  reason: Schema.Literals(RUN_TRANSITION_REASONS),
}) {}

/** Statuses a run can never leave (terminal immutability). */
export const TERMINAL_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>([
  "done",
  "failed",
  "cancelled",
])
/** Statuses in which the engine runs or waits on the person mid-run. */
export const LIVE_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>([
  "starting",
  "working",
  "needs-you",
])

type TransitionRow = Readonly<Partial<Record<RunEvent, RunStatus>>>

/** The static lifecycle table: from-status → event → next status. The
 *  presentation-only `ready`/`stopped` words are not stored, and
 *  `done`/`failed`/`cancelled` accept no event (terminal immutability). The
 *  in-repo copy of this matrix is `docs/domain/run-lifecycle.md`. */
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
  paused: Object.freeze({ resume: "waiting", fail: "failed", cancel: "cancelled" }),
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
export const nextRunStatus = (status: RunStatus, event: RunEvent): RunStatus | undefined =>
  NEXT_STATUS.get(status)?.get(event)

const toMillis = (value: DateTime.Utc): number => DateTime.toEpochMillis(value)

/** The monotonic floor: no event may be older than the latest known instant. */
const floorOf = (run: Run): number => {
  const instants = [toMillis(run.updatedAt)]

  if (run.startedAt !== undefined) {
    instants.push(toMillis(run.startedAt))
  }

  if (run.finishedAt !== undefined) {
    instants.push(toMillis(run.finishedAt))
  }

  return Math.max(...instants)
}

const terminalBookend = (
  run: Run,
  startedAt: DateTime.Utc | undefined,
  at: DateTime.Utc,
): DateTime.Utc | undefined =>
  run.finishedAt === undefined && startedAt !== undefined ? at : run.finishedAt

/** The run after the transition, with monotonic bookends: `startedAt` is set on
 *  first entering a live state, `finishedAt` on a terminal transition of a run
 *  that had started (a never-started run cancelled from `waiting` has neither). */
const timedRun = (input: {
  readonly run: Run
  readonly nextStatus: RunStatus
  readonly at: DateTime.Utc
}): Run => {
  const { run, nextStatus, at } = input
  const startedAt = run.startedAt ?? (LIVE_STATUSES.has(nextStatus) ? at : undefined)

  const finishedAt = TERMINAL_STATUSES.has(nextStatus)
    ? terminalBookend(run, startedAt, at)
    : run.finishedAt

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
 *  `RunTransitionError` for a forbidden pair or a timestamp that goes backwards;
 *  nothing is thrown. */
export const transitionRun = (
  run: Run,
  event: RunEvent,
  at: DateTime.Utc,
): Effect.Effect<Run, RunTransitionError> => {
  const nextStatus = nextRunStatus(run.status, event)

  if (nextStatus === undefined) {
    return Effect.fail(new RunTransitionError({ status: run.status, event, reason: "forbidden" }))
  }

  if (toMillis(at) < floorOf(run)) {
    return Effect.fail(new RunTransitionError({ status: run.status, event, reason: "timestamp" }))
  }

  return Effect.succeed(timedRun({ run, nextStatus, at }))
}
