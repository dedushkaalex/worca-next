/* eslint-disable max-lines -- T5.5c graph delegation lives with the M1 session tracker; splitting would scatter the claim/settle invariants. */
import type { EngineEvent, RunEvent, RunId } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { LIVE_STATUSES, type Run } from "@worca-next/domain"
import {
  EngineAdapter,
  isEngineSelection,
  runEventOf,
  UNKNOWN_ENGINE_PIN_MESSAGE,
} from "@worca-next/engines"
import { Deferred, Duration, Effect, Layer, Option, Ref, Stream } from "effect"
import {
  ExecutionBackend,
  ExecutionError,
  type ExecutionErrorReason,
  type ExecutionSignal,
} from "./execution-backend.ts"
import { WorkflowExecutor } from "./workflow-executor.ts"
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

/** The per-run session bookkeeping: the active claim (start idempotency), the
 *  settle deferred the pause path waits on, and the claim release. */
interface SessionTracker {
  readonly claim: (runId: RunId) => Effect.Effect<boolean>
  readonly forget: (runId: RunId) => Effect.Effect<void>
  readonly settle: (runId: RunId) => Effect.Effect<void>
  readonly awaitDone: (runId: RunId) => Effect.Effect<boolean>
  readonly track: (runId: RunId, done: Deferred.Deferred<void>) => Effect.Effect<void>
}

const makeSessionTracker = Effect.gen(function* () {
  const active = yield* Ref.make(new Set<string>())
  const sessions = yield* Ref.make(new Map<string, Deferred.Deferred<void>>())

  const forget = (runId: RunId): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* Ref.update(active, (ids) => {
        const next = new Set(ids)

        next.delete(runId)

        return next
      })

      yield* Ref.update(sessions, (map) => {
        const next = new Map(map)

        next.delete(runId)

        return next
      })
    })

  const tracker: SessionTracker = {
    claim: (runId) =>
      Ref.modify(active, (ids) =>
        ids.has(runId) ? [false, ids] : [true, new Set(ids).add(runId)],
      ),
    forget,
    settle: (runId) =>
      Effect.gen(function* () {
        const done = (yield* Ref.get(sessions)).get(runId)

        // Release the claim BEFORE waking the pause waiter: a resume that wakes
        // up must see the claim free, otherwise its `start` is a silent no-op.
        yield* forget(runId)

        if (done !== undefined) {
          Deferred.doneUnsafe(done, Effect.void)
        }
      }),
    awaitDone: (runId) =>
      Effect.gen(function* () {
        const done = (yield* Ref.get(sessions)).get(runId)

        if (done === undefined) {
          return true
        }

        const settled = yield* Deferred.await(done).pipe(Effect.timeoutOption(Duration.seconds(5)))

        return Option.isSome(settled)
      }),
    track: (runId, done) =>
      Ref.update(sessions, (map) => new Map(map).set(runId, done)).pipe(Effect.asVoid),
  }

  return tracker
})

/** Fold one engine event through the single status writer. Telemetry (`log`,
 *  `artifact`) never moves the lifecycle and is not persisted in M1. */
const handleEvent = (input: {
  readonly runId: RunId
  readonly event: EngineEvent
  readonly writer: RunStatusWriter["Service"]
  readonly runs: RunsRepository["Service"]
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const runEvent: RunEvent | undefined = runEventOf(input.event)

    if (runEvent === undefined) {
      // Telemetry (`log`/`artifact`) never moves the lifecycle; skip the read.
      return
    }

    if (input.event["_tag"] === "status" && input.event.status === "starting") {
      // The backend already claimed waiting→starting; the adapter's own first
      // starting status is a duplicate, not an illegal transition.
      return
    }

    // A paused run's engine session is being aborted: its trailing events
    // (including the adapter's `done`) must not move the paused lifecycle.
    const current = yield* input.runs.findById(input.runId).pipe(Effect.orDie)

    if (Option.isSome(current) && current.value.status === "paused") {
      return
    }

    yield* ignoreDomain(input.writer.transition({ runId: input.runId, event: runEvent }))
  })

const failLive = (input: {
  readonly runs: RunsRepository["Service"]
  readonly writer: RunStatusWriter["Service"]
  readonly runId: RunId
  readonly message: string
}) =>
  Effect.gen(function* () {
    yield* Effect.logWarning("execution.engine-failed").pipe(
      Effect.annotateLogs({ runId: input.runId, message: input.message }),
    )

    // A paused run is a tombstone for its dying session: the pause already owns
    // the lifecycle, so a protocol error during the abort must not turn paused
    // into failed behind the API's back.
    const current = yield* input.runs.findById(input.runId).pipe(Effect.orDie)

    if (Option.isSome(current) && current.value.status === "paused") {
      return
    }

    yield* ignoreDomain(input.writer.transition({ runId: input.runId, event: "fail" }))
  })

/** One forked session: fold the engine stream, then release the claim. */
const runSession = (input: {
  readonly runId: RunId
  readonly runs: RunsRepository["Service"]
  readonly writer: RunStatusWriter["Service"]
  readonly engine: EngineAdapter["Service"]
  readonly executor: WorkflowExecutor["Service"]
  readonly tracker: SessionTracker
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const snapshot = yield* input.runs.snapshotOf(input.runId).pipe(Effect.orDie)

    if (Option.isSome(snapshot) && snapshot.value.graphSnapshot !== undefined) {
      yield* input.executor.run(input.runId)
      return
    }

    const found = yield* input.runs.findById(input.runId).pipe(Effect.orDie)

    // Paused in the launch window (between `start` and the fork): the session is
    // a tombstone, never spawn the engine for a paused run.
    if (Option.isSome(found) && found.value.status === "paused") {
      return
    }

    const prompt = Option.isSome(found) ? found.value.prompt : ""
    const activation = yield* input.runs.activationOf(input.runId).pipe(Effect.orDie)
    const workdir = Option.isSome(activation) ? activation.value.workdirPath : undefined

    yield* input.engine
      .start({
        runId: input.runId,
        prompt,
        ...(workdir === undefined ? {} : { config: { cwd: workdir } }),
      })
      .pipe(
        Stream.runForEach((event) =>
          handleEvent({ runId: input.runId, event, writer: input.writer, runs: input.runs }),
        ),
        Effect.catchTag("EngineError", (error) =>
          failLive({
            runs: input.runs,
            writer: input.writer,
            runId: input.runId,
            message: error.message ?? error.reason,
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logError("execution.session-failed").pipe(
            Effect.annotateLogs({ runId: input.runId, cause: String(cause) }),
            Effect.andThen(
              failLive({
                runs: input.runs,
                writer: input.writer,
                runId: input.runId,
                message: "execution session interrupted",
              }),
            ),
          ),
        ),
      )
  }).pipe(Effect.ensuring(input.tracker.settle(input.runId)))

/** Resume re-arms through the start path; when a settling session still holds
 *  the claim, wait (bounded) and retry once instead of silently staying waiting. */
const resumeSession = (input: {
  readonly runId: RunId
  readonly start: (runId: RunId) => Effect.Effect<boolean, ExecutionError>
  readonly tracker: SessionTracker
}): Effect.Effect<void, ExecutionError> =>
  input.start(input.runId).pipe(
    Effect.flatMap((launched) =>
      launched
        ? Effect.void
        : input.tracker.awaitDone(input.runId).pipe(
            Effect.andThen(input.start(input.runId)),
            Effect.flatMap((again) =>
              again
                ? Effect.void
                : Effect.logWarning("execution.resume-noop").pipe(
                    Effect.annotateLogs({ runId: input.runId }),
                  ),
            ),
          ),
    ),
  )

/** The in-process backend: one layer, one backend for the whole app. Sessions
 *  are forked fibers (never exposed); `start` is idempotent by run id. */
export const InProcessExecutionBackendLive = Layer.effect(
  ExecutionBackend,
  // eslint-disable-next-line max-lines-per-function -- one layer wires the M1 tracker + T5.5c handoff
  Effect.gen(function* () {
    const runs = yield* RunsRepository
    const writer = yield* RunStatusWriter
    const engine = yield* EngineAdapter
    const executor = yield* WorkflowExecutor
    const tracker = yield* makeSessionTracker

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
        const claimed = yield* tracker.claim(runId)

        if (!claimed) {
          return Option.none()
        }

        const selected = yield* readEnginePin(runs, runId)

        if (isEngineSelection(selected)) {
          return Option.some(found.value)
        }

        yield* tracker.forget(runId)

        return yield* failure(runId, "unsupported-engine", UNKNOWN_ENGINE_PIN_MESSAGE)
      })

    const launch = (run: Run): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (run.status === "waiting") {
          yield* ignoreDomain(writer.transition({ runId: run.id, event: "start" }))
        }

        const done = yield* Deferred.make<void>()

        yield* tracker.track(run.id, done)

        yield* Effect.forkDetach(
          runSession({ runId: run.id, runs, writer, engine, executor, tracker }),
        )

        return true
      }).pipe(Effect.onError(() => tracker.forget(run.id)))

    const start = (runId: RunId): Effect.Effect<boolean, ExecutionError> =>
      Effect.flatMap(begin(runId), (found) =>
        Option.isNone(found) ? Effect.succeed(false) : launch(found.value),
      )

    /** Abort only: the session's own finalizer releases the active claim once
     *  the stream settles. Releasing here would let a concurrent `start` fork a
     *  second session while the aborted one may still append events. */
    const cancel = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.gen(function* () {
        const snapshot = yield* runs.snapshotOf(runId).pipe(Effect.orDie)

        if (Option.isSome(snapshot) && snapshot.value.graphSnapshot !== undefined) {
          yield* executor.cancel(runId)
          return
        }

        yield* engine.abort(runId)
      })

    /** Pause: stop the engine session and wait (bounded) for its stream to end.
     *  The application moves the status through the single writer FIRST, so the
     *  session's trailing events are ignored by `handleEvent` (status paused). */
    const pause = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.gen(function* () {
        const snapshot = yield* runs.snapshotOf(runId).pipe(Effect.orDie)

        if (Option.isSome(snapshot) && snapshot.value.graphSnapshot !== undefined) {
          yield* executor.pause(runId)
          yield* tracker.awaitDone(runId)

          return
        }

        yield* engine.abort(runId)

        const settled = yield* tracker.awaitDone(runId)

        if (!settled) {
          yield* Effect.logWarning("execution.pause-timeout").pipe(
            Effect.annotateLogs({ runId, waitSeconds: 5 }),
          )
        }
      })

    /** Graph resume is symmetric with start: claim + track a session and fork
     *  the executor, so the API returns immediately and a following pause can
     *  await the settled done-deferred. */
    const resumeGraph = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.gen(function* () {
        const claim = yield* tracker.claim(runId)

        if (!claim) {
          const settled = yield* tracker.awaitDone(runId)

          if (!settled) {
            yield* Effect.logWarning("execution.resume-noop").pipe(
              Effect.annotateLogs({ runId, reason: "session-still-active" }),
            )

            return
          }

          const again = yield* tracker.claim(runId)

          if (!again) {
            return
          }
        }

        const done = yield* Deferred.make<void>()

        yield* tracker.track(runId, done)

        const resumed = executor.resume(runId).pipe(Effect.ensuring(tracker.settle(runId)))

        yield* Effect.forkDetach(resumed)
      })

    const resume = (runId: RunId): Effect.Effect<void, ExecutionError> =>
      Effect.gen(function* () {
        const snapshot = yield* runs.snapshotOf(runId).pipe(Effect.orDie)

        if (Option.isSome(snapshot) && snapshot.value.graphSnapshot !== undefined) {
          yield* resumeGraph(runId)
          return
        }

        yield* resumeSession({ runId, start, tracker })
      })

    const signal = (runId: RunId, value: ExecutionSignal): Effect.Effect<void, ExecutionError> => {
      switch (value) {
        case "cancel":
          return cancel(runId)
        case "pause":
          return pause(runId)
        case "resume":
          return resume(runId)
        default: {
          const exhaustive: never = value

          return Effect.fail(
            failure(runId, "signal-unsupported", `unknown signal ${String(exhaustive)}`),
          )
        }
      }
    }

    return ExecutionBackend.of({ start, signal, cancel })
  }),
)
