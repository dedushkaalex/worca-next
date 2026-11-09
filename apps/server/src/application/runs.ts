import {
  RunEngineUnavailable,
  RunNotFound,
  type CreateRunInput,
  type RunId,
  type RunStaleWrite,
} from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { newRun, RunTransitionError, type Run } from "@worca-next/domain"
import { ExecutionBackend, RunStatusWriter } from "@worca-next/execution"
import { engineSelectionFor } from "@worca-next/engines"
import { OmpPreflight } from "../omp-preflight-service.ts"
import { GuardrailModes } from "../guardrail-registry.ts"
import { DateTime, Effect, Option } from "effect"
import { storage } from "./storage-defects.ts"

/** Create a `waiting` run and start it. Frozen D5: `mock: true` runs the
 *  deterministic mock; any other create runs the real OMP engine. A non-mock
 *  create is preflighted (cached doctor) and fails with a typed 422 when OMP is
 *  missing/too old. The returned snapshot is the pre-engine run
 *  (status `waiting`), so the wire response is deterministic. */
export const createRun = (
  input: CreateRunInput,
): Effect.Effect<
  Run,
  RunEngineUnavailable,
  RunsRepository | RunStatusWriter | ExecutionBackend | OmpPreflight | GuardrailModes
> =>
  Effect.gen(function* () {
    const engine = engineSelectionFor(input.mock)

    if (engine === "omp") {
      const preflight = yield* OmpPreflight

      yield* preflight.check.pipe(
        Effect.mapError(
          (error) => new RunEngineUnavailable({ reason: error.message ?? error.reason }),
        ),
      )
    }

    const repository = yield* RunsRepository
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend
    const guardrails = yield* GuardrailModes
    const at = yield* DateTime.now
    const run = newRun(input.prompt, { now: at })

    yield* storage(repository.insertExecution({ run, engine, graphSnapshotHash: undefined }))

    // Recorded only after the row exists: a failed insert leaves no entry. The
    // effective mode is observable through the run DTO while this process lives.
    guardrails.record(run.id, input.guardrails ?? guardrails.defaultMode)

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

    yield* backend
      .cancel(id)
      .pipe(
        Effect.catchTag("ExecutionError", (error) =>
          Effect.logWarning("execution.cancel-failed").pipe(
            Effect.annotateLogs({ runId: id, reason: error.reason }),
          ),
        ),
      )

    return cancelled
  })

/** Pause one run: move the status through the single writer, then stop the engine
 *  session (the backend waits briefly for the session stream to end). A lost CAS
 *  or a forbidden transition is the typed 409 the API maps. */
export const pauseRun = (
  id: RunId,
): Effect.Effect<
  Run,
  RunNotFound | RunStaleWrite | RunTransitionError,
  RunStatusWriter | ExecutionBackend
> =>
  Effect.gen(function* () {
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend
    const paused = yield* writer.transition({ runId: id, event: "pause" })

    yield* backend
      .signal(id, "pause")
      .pipe(
        Effect.catchTag("ExecutionError", (error) =>
          Effect.logWarning("execution.pause-failed").pipe(
            Effect.annotateLogs({ runId: id, reason: error.reason }),
          ),
        ),
      )

    return paused
  })

/** Resume a paused run: the lifecycle event re-arms it into `waiting`, then the
 *  normal start path claims it (`execution-backend.start`). The returned DTO is
 *  the pre-engine snapshot, like create. Full OMP `--restore` resume is T5.5d;
 *  M1 starts a fresh session. */
export const resumeRun = (
  id: RunId,
): Effect.Effect<
  Run,
  RunNotFound | RunStaleWrite | RunTransitionError,
  RunStatusWriter | ExecutionBackend | RunsRepository
> =>
  Effect.gen(function* () {
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend
    const repository = yield* RunsRepository
    const current = yield* storage(repository.findById(id))

    if (Option.isNone(current)) {
      return yield* new RunNotFound({ id })
    }

    // D-M2-4 strict resume: only a paused run re-arms. The lifecycle table also
    // has interrupted → working, but the M1 endpoint is paused-only by ticket.
    if (current.value.status !== "paused") {
      return yield* new RunTransitionError({
        status: current.value.status,
        event: "resume",
        reason: "forbidden",
      })
    }

    const resumed = yield* writer.transition({ runId: id, event: "resume" })

    yield* backend
      .signal(id, "resume")
      .pipe(
        Effect.catchTag("ExecutionError", (error) =>
          Effect.logWarning("execution.resume-failed").pipe(
            Effect.annotateLogs({ runId: id, reason: error.reason }),
          ),
        ),
      )

    return resumed
  })
