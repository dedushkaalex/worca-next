import type { EngineEvent, EngineOutcome, RunEvent } from "@worca-next/contracts"
import { transitionRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { Effect, type DateTime } from "effect"

/** The one outcome row: how each terminal engine outcome ends a run. */
const OUTCOME_EVENTS: Readonly<Record<EngineOutcome, RunEvent>> = Object.freeze({
  done: "finish",
  failed: "fail",
  cancelled: "cancel",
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
 *  with `RunTransitionError`, so an engine cannot move a run illegally. */
export const applyEngineEvent = (
  run: Run,
  event: EngineEvent,
  at: DateTime.Utc,
): Effect.Effect<Run, RunTransitionError> => {
  const runEvent = runEventOf(event)

  return runEvent === undefined ? Effect.succeed(run) : transitionRun(run, runEvent, at)
}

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
