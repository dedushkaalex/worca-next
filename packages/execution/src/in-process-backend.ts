import type { EngineEvent, RunEvent, RunId } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { LIVE_STATUSES, type Run } from "@worca-next/domain"
import { EngineAdapter, engineSelectionFor, runEventOf } from "@worca-next/engines"
import { Effect, Layer, Option, Ref, Stream } from "effect"
import {
  ExecutionBackend,
  ExecutionError,
  type ExecutionErrorReason,
  type ExecutionSignal,
} from "./execution-backend.ts"
import { RunStatusWriter, type RunStatusWriterError } from "./status-writer.ts"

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
  Effect.gen(function* () {
    const runs = yield* RunsRepository
    const writer = yield* RunStatusWriter
    const engine = yield* EngineAdapter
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

    const promptOf = (runId: RunId): Effect.Effect<string> =>
      Effect.map(runs.findById(runId), (found) =>
        Option.isSome(found) ? found.value.prompt : "",
      ).pipe(Effect.orDie)

    const session = (runId: RunId): Effect.Effect<void> =>
      Effect.gen(function* () {
        const prompt = yield* promptOf(runId)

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
        const found = yield* runs.findById(runId).pipe(Effect.orDie)

        if (Option.isNone(found)) {
          return yield* failure(runId, "run-not-found")
        }

        // Only runs still in a live state may (re)start; terminal, paused,
        // interrupted and needs-you runs are an idempotent no-op (the port
        // contract), not a phantom engine session.
        const startable = found.value.status === "waiting" || LIVE_STATUSES.has(found.value.status)

        if (!startable) {
          return Option.none()
        }

        const running = yield* Ref.get(active)

        if (running.has(runId)) {
          return Option.none()
        }

        const selected = Option.getOrUndefined(yield* runs.engineOf(runId).pipe(Effect.orDie))

        return engineSelectionFor(selected === "mock") === "mock"
          ? Option.some(found.value)
          : yield* failure(runId, "unsupported-engine", "real engines are not available until T5.2")
      })

    const launch = (run: Run): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (run.status === "waiting") {
          yield* ignoreDomain(writer.transition({ runId: run.id, event: "start" }))
        }

        yield* Ref.update(active, (ids) => new Set(ids).add(run.id))
        yield* Effect.forkDetach(session(run.id))
      })

    const start = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.flatMap(begin(runId), (found) =>
        Option.isNone(found) ? Effect.void : launch(found.value),
      )

    const cancel = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.gen(function* () {
        yield* engine.abort(runId)
        yield* forget(runId)
      })

    const signal = (runId: RunId, value: ExecutionSignal): Effect.Effect<void, ExecutionError> =>
      value === "cancel"
        ? cancel(runId)
        : Effect.fail(failure(runId, "signal-unsupported", "signal is not implemented in M1"))

    return ExecutionBackend.of({ start, signal, cancel })
  }),
)
