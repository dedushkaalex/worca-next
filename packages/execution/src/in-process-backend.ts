import type { EngineEvent, RunEvent, RunId } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { LIVE_STATUSES, type Run } from "@worca-next/domain"
import {
  EngineAdapter,
  isEngineSelection,
  runEventOf,
  UNKNOWN_ENGINE_PIN_MESSAGE,
} from "@worca-next/engines"
import { Effect, Layer, Option, Ref, Stream } from "effect"
import {
  ExecutionBackend,
  ExecutionError,
  type ExecutionErrorReason,
  type ExecutionSignal,
} from "./execution-backend.ts"
import { RunStatusWriter, type RunStatusWriterError } from "./status-writer.ts"
import { WorkflowExecutor } from "./workflow-executor.ts"

/** Test-and-set the active claim for a run (atomic, so concurrent starts cannot
 *  both fork a session). */
const claimOn = (active: Ref.Ref<Set<string>>, runId: RunId): Effect.Effect<boolean> =>
  Ref.modify(active, (ids) => (ids.has(runId) ? [false, ids] : [true, new Set(ids).add(runId)]))

const readEnginePin = (
  runs: RunsRepository["Service"],
  runId: RunId,
): Effect.Effect<string | undefined, ExecutionError> =>
  Effect.map(
    runs
      .engineOf(runId)
      .pipe(
        Effect.mapError((error) =>
          failure(runId, "protocol", `cannot read the engine pin: ${error.message}`),
        ),
      ),
    (pin) => Option.getOrUndefined(pin),
  )

const isStartable = (status: Run["status"]): boolean =>
  status === "waiting" || LIVE_STATUSES.has(status)

const failure = (runId: RunId, reason: ExecutionErrorReason, message?: string): ExecutionError =>
  new ExecutionError({ runId, reason, ...(message === undefined ? {} : { message }) })

/** A refused lifecycle transition means the run already moved on: the session
 *  stops instead of retrying (the single writer owns status). */
const ignoreDomain = (
  effect: Effect.Effect<Run, RunStatusWriterError>,
): Effect.Effect<Run | void> =>
  effect.pipe(
    Effect.catchTags({
      RunNotFound: () => Effect.void,
      RunStaleWrite: () => Effect.void,
      RunTransitionError: (error) =>
        Effect.logWarning("execution.transition-refused").pipe(
          Effect.annotateLogs({ status: error.status, event: error.event, reason: error.reason }),
        ),
    }),
  )

/** Fold one engine event through the single status writer. Telemetry (`log`,
 *  `artifact`) never moves the lifecycle and is not persisted in M1. */
const handleEvent = (input: {
  readonly runId: RunId
  readonly event: EngineEvent
  readonly writer: RunStatusWriter["Service"]
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const runEvent: RunEvent | undefined = runEventOf(input.event)

    if (runEvent === undefined) {
      return
    }

    if (input.event["_tag"] === "status" && input.event.status === "starting") {
      // The backend already claimed waiting→starting; the adapter's own first
      // starting status is a duplicate, not an illegal transition.
      return
    }

    yield* ignoreDomain(input.writer.transition({ runId: input.runId, event: runEvent }))
  })

/** The in-process backend: one layer, one backend for the whole app. Sessions
 *  are forked fibers (never exposed); `start` is idempotent by run id. */
export const InProcessExecutionBackendLive = Layer.effect(
  ExecutionBackend,
  // eslint-disable-next-line max-lines-per-function -- one backend layer wires start/session/cancel; splitting hides the claim invariants
  Effect.gen(function* () {
    const runs = yield* RunsRepository
    const writer = yield* RunStatusWriter
    const engine = yield* EngineAdapter
    const executor = yield* WorkflowExecutor
    const active = yield* Ref.make(new Set<string>())

    const forget = (runId: RunId): Effect.Effect<void> =>
      Ref.update(active, (ids) => {
        const next = new Set(ids)

        next.delete(runId)

        return next
      })

    const failLive = (runId: RunId, message: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* Effect.logWarning("execution.engine-failed").pipe(
          Effect.annotateLogs({ runId, message }),
        )

        yield* ignoreDomain(writer.transition({ runId, event: "fail" }))
      })

    /** A workflow-backed run is executed by the graph scheduler (T5.5c); every
     *  other run keeps the M1 single-session path. */
    const workflowRun = (runId: RunId): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const snapshot = yield* runs.snapshotOf(runId).pipe(Effect.orDie)

        if (Option.isSome(snapshot) && snapshot.value.graphSnapshot !== undefined) {
          yield* executor.run(runId)
          return true
        }

        return false
      })

    const session = (runId: RunId): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (yield* workflowRun(runId)) {
          return
        }

        const found = yield* runs.findById(runId).pipe(Effect.orDie)
        const prompt = Option.isSome(found) ? found.value.prompt : ""

        yield* engine.start({ runId, prompt }).pipe(
          Stream.runForEach((event) => handleEvent({ runId, event, writer })),
          Effect.catchTag("EngineError", (error) => failLive(runId, error.message ?? error.reason)),
          Effect.catchCause((cause) =>
            Effect.logError("execution.session-failed").pipe(
              Effect.annotateLogs({ runId, cause: String(cause) }),
              Effect.andThen(failLive(runId, "execution session interrupted")),
            ),
          ),
        )
      }).pipe(Effect.ensuring(forget(runId)))

    /** The run to launch, or `None` when start is an idempotent no-op. */
    const begin = (runId: RunId): Effect.Effect<Option.Option<Run>, ExecutionError> =>
      Effect.gen(function* () {
        const found = yield* runs
          .findById(runId)
          .pipe(
            Effect.mapError((error) =>
              failure(runId, "protocol", `cannot load the run: ${error.message}`),
            ),
          )

        if (Option.isNone(found)) {
          return yield* failure(runId, "run-not-found")
        }

        // Only runs still in a live state may (re)start; terminal, paused,
        // interrupted and needs-you runs are an idempotent no-op (the port
        // contract), not a phantom engine session.
        if (!isStartable(found.value.status)) {
          return Option.none()
        }

        // Test-and-set the claim atomically before the engine lookup, so two
        // concurrent starts cannot both fork a session.
        const claimed = yield* claimOn(active, runId)

        if (!claimed) {
          return Option.none()
        }

        const selected = yield* readEnginePin(runs, runId)

        if (isEngineSelection(selected)) {
          return Option.some(found.value)
        }

        yield* forget(runId)

        return yield* failure(runId, "unsupported-engine", UNKNOWN_ENGINE_PIN_MESSAGE)
      })

    const launch = (run: Run): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (run.status === "waiting") {
          yield* ignoreDomain(writer.transition({ runId: run.id, event: "start" }))
        }

        yield* Effect.forkDetach(session(run.id))
      }).pipe(Effect.onError(() => forget(run.id)))

    const start = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.flatMap(begin(runId), (found) =>
        Option.isNone(found) ? Effect.void : launch(found.value),
      )

    /** Graph runs settle through `WorkflowExecutor.cancel` (step states + run
     *  cancel); prompt-only runs abort the engine. The session finalizer releases
     *  the active claim, so a concurrent start cannot fork a second session. */
    const cancel = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.gen(function* () {
        yield* executor
          .cancel(runId)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("execution.executor-cancel-failed").pipe(
                Effect.annotateLogs({ runId, cause: String(cause) }),
              ),
            ),
          )

        yield* engine.abort(runId)
      })

    const signal = (runId: RunId, value: ExecutionSignal): Effect.Effect<void, ExecutionError> =>
      value === "cancel"
        ? cancel(runId)
        : Effect.fail(failure(runId, "signal-unsupported", "signal is not implemented in M1"))

    return ExecutionBackend.of({ start, signal, cancel })
  }),
)
