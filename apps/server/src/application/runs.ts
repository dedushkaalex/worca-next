import {
  RunEngineUnsupported,
  RunNotFound,
  type CreateRunInput,
  type RunId,
  type RunStaleWrite,
} from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { newRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { ExecutionBackend, RunStatusWriter } from "@worca-next/execution"
import { engineSelectionFor } from "@worca-next/engines"
import { DateTime, Effect, Option } from "effect"
import { storage } from "./storage-defects.ts"

/** Create a `waiting` run and start it. Frozen D5: `mock: true` executes on the
 *  mock engine (the only pin T5.1b-1 writes); any other create is refused with a
 *  typed 422 (never parked).
 *  The returned snapshot is the pre-engine run (status `waiting`), so the wire
 *  response is deterministic while the session proceeds in the background. */
export const createRun = (
  input: CreateRunInput,
): Effect.Effect<Run, RunEngineUnsupported, RunsRepository | RunStatusWriter | ExecutionBackend> =>
  Effect.gen(function* () {
    const engine = engineSelectionFor(input.mock)

    if (engine !== "mock") {
      return yield* new RunEngineUnsupported()
    }

    const repository = yield* RunsRepository
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend
    const at = yield* DateTime.now
    const run = newRun(input.prompt, { now: at })

    yield* storage(repository.insertExecution({ run, engine, graphSnapshotHash: undefined }))

    yield* writer
      .record({
        runId: run.id,
        type: "created",
        payload: { prompt: run.prompt, status: run.status },
      })
      .pipe(Effect.orDie)

    yield* backend.start(run.id).pipe(
      Effect.tapError((error) =>
        Effect.logError("execution.start-failed").pipe(
          Effect.annotateLogs({ runId: run.id, reason: error.reason }),
        ),
      ),
      Effect.orDie,
    )

    return run
  })

/** Load one run or fail with the typed not-found the API maps to 404. */
export const getRun = (id: RunId): Effect.Effect<Run, RunNotFound, RunsRepository> =>
  Effect.gen(function* () {
    const repository = yield* RunsRepository
    const found = yield* storage(repository.findById(id))

    if (Option.isNone(found)) {
      return yield* new RunNotFound({ id })
    }

    return found.value
  })

/** The newest-first list the repository contract defines. */
export const listRuns: Effect.Effect<ReadonlyArray<Run>, never, RunsRepository> = Effect.gen(
  function* () {
    const repository = yield* RunsRepository

    return yield* storage(repository.list)
  },
)

/** Cancel one run through the single writer (CAS + projection event) and stop
 *  the engine session. A lost compare-and-set or a forbidden transition is the
 *  typed 409 the API maps; a missing run is the typed 404. */
export const cancelRun = (
  id: RunId,
): Effect.Effect<
  Run,
  RunNotFound | RunStaleWrite | RunTransitionError,
  RunStatusWriter | ExecutionBackend
> =>
  Effect.gen(function* () {
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend
    // The writer loads the run itself for the CAS; the 404 for a missing run
    // comes from that load, so no extra pre-read is needed here.
    const cancelled = yield* writer.transition({ runId: id, event: "cancel" })

    yield* backend.cancel(id).pipe(
      Effect.tapError((error) =>
        Effect.logError("execution.cancel-failed").pipe(
          Effect.annotateLogs({ runId: id, reason: error.reason }),
        ),
      ),
      Effect.orDie,
    )

    return cancelled
  })
