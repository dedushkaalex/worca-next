import {
  RunEngineUnavailable,
  RunNotFound,
  type CreateRunInput,
  type RunId,
  type RunStaleWrite,
} from "@worca-next/contracts"
import { RunCommandsRepository, RunsRepository } from "@worca-next/db"
import { newRun, type Run, type RunTransitionError } from "@worca-next/domain"
import {
  ExecutionBackend,
  ExecutionIds,
  RunCommandDispatcher,
  RunStatusWriter,
} from "@worca-next/execution"
import { engineSelectionFor, type EngineSelection } from "@worca-next/engines"
import { OmpPreflight } from "../omp-preflight-service.ts"
import { GuardrailModes } from "../guardrail-registry.ts"
import { DateTime, Effect, Option } from "effect"
import { storage } from "./storage-defects.ts"

/** OMP doctor preflight for non-mock creates (cached in OmpPreflight). */
const ensureEngineReady = (
  engine: EngineSelection,
): Effect.Effect<void, RunEngineUnavailable, OmpPreflight> =>
  engine === "omp"
    ? Effect.gen(function* () {
        const preflight = yield* OmpPreflight

        yield* preflight.check.pipe(
          Effect.mapError(
            (error) => new RunEngineUnavailable({ reason: error.message ?? error.reason }),
          ),
        )
      })
    : Effect.void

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
  | RunsRepository
  | RunStatusWriter
  | ExecutionBackend
  | OmpPreflight
  | GuardrailModes
  | RunCommandsRepository
  | RunCommandDispatcher
  | ExecutionIds
> =>
  Effect.gen(function* () {
    const engine = engineSelectionFor(input.mock)

    yield* ensureEngineReady(engine)

    const commands = yield* RunCommandsRepository
    const dispatcher = yield* RunCommandDispatcher
    const ids = yield* ExecutionIds
    const writer = yield* RunStatusWriter
    const guardrails = yield* GuardrailModes
    const at = yield* DateTime.now
    const run = newRun(input.prompt, { now: at })
    const commandId = yield* ids.nextId

    // ONE transaction: the waiting run and its start command are written
    // together, so a crash can never leave a run that no dispatcher will start.
    yield* storage(
      commands.createWithRun({
        run,
        engine,
        graphSnapshotHash: undefined,
        command: {
          commandId,
          type: "start",
          payload: {},
          availableAt: run.createdAt,
        },
      }),
    )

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

    // Inline dispatch keeps the create response deterministic; the daemon
    // retries anything this pass misses. The durable row is already committed,
    // so a dispatch defect must not fail the create response.
    yield* dispatcher.runOnce.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("execution.inline-dispatch-failed").pipe(
          Effect.annotateLogs({ runId: run.id, cause: String(cause) }),
        ),
      ),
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
