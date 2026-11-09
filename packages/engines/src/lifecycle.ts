import type { EngineEvent, EngineOutcome, RunEvent, RunStatus } from "@worca-next/contracts"
import { transitionRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { Effect, type DateTime } from "effect"

/** The one outcome row: how each terminal engine outcome ends a run. */
const OUTCOME_EVENTS: Readonly<Record<EngineOutcome, RunEvent>> = Object.freeze({
  done: "finish",
  failed: "fail",
  cancelled: "cancel",
})

/** Terminal run status for each outcome, checked at compile time. */
const OUTCOME_STATUS: Readonly<Record<EngineOutcome, RunStatus>> = Object.freeze({
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
})

/** The run event an adapter event applies, or `undefined` for telemetry-only
 *  events (`log`, `artifact`), which never move the lifecycle. */
export const runEventOf = (event: EngineEvent): RunEvent | undefined => {
  switch (event["_tag"]) {
    case "status":
      return event.status === "starting" ? "start" : "progress"
    case "progress":
      return "progress"
    case "done":
      return OUTCOME_EVENTS[event.outcome]
    case "log":
    case "artifact":
      return undefined
    default: {
      const exhaustive: never = event

      return exhaustive
    }
  }
}

/** Apply one adapter event to a run at `at`. Telemetry events return the run
 *  unchanged; a pair outside the lifecycle table (or a stale timestamp) fails
 *  with `RunTransitionError`, so an engine cannot move a run illegally.
 *
 *  A session that ends with the run's current terminal status is idempotent:
 *  the runs API may already have settled the run (e.g. a person cancelled it)
 *  and the engine's own `done`/`cancelled` must not turn that into a
 *  transition error. A *divergent* engine outcome is still refused. */
export const applyEngineEvent = (
  run: Run,
  event: EngineEvent,
  at: DateTime.Utc,
): Effect.Effect<Run, RunTransitionError> => {
  if ("outcome" in event && OUTCOME_STATUS[event.outcome] === run.status) {
    return Effect.succeed(run)
  }

  const runEvent = runEventOf(event)

  return runEvent === undefined ? Effect.succeed(run) : transitionRun(run, runEvent, at)
}

/** Apply an engine failure (spawn/protocol/non-zero-exit) to a run: a run that
 *  never left `waiting` is first started (`start`) so the failure has a legal
 *  `fail` row; every live run fails directly. A terminal run stays terminal
 *  (`RunTransitionError`), exactly like any other post-settlement event. The
 *  `EngineError` reason stays in the caller's error channel; M1 does not persist
 *  failure text on the run (event persistence is T3.9). */
export const applyEngineFailure = (
  run: Run,
  at: DateTime.Utc,
): Effect.Effect<Run, RunTransitionError> =>
  Effect.gen(function* () {
    const started = run.status === "waiting" ? yield* transitionRun(run, "start", at) : run

    return yield* transitionRun(started, "fail", at)
  })

export interface EngineEventAt {
  readonly event: EngineEvent
  readonly at: DateTime.Utc
}

/** Fold a sequence of adapter events; the first illegal transition stops it. */
export const applyEngineEvents = (
  run: Run,
  entries: readonly EngineEventAt[],
): Effect.Effect<Run, RunTransitionError> =>
  Effect.gen(function* () {
    let current = run

    for (const entry of entries) {
      current = yield* applyEngineEvent(current, entry.event, entry.at)
    }

    return current
  })
