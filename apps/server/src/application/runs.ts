import { RunNotFound, type CreateRunInput, type RunId } from "@worca-next/contracts"
import { RunsRepository, type MappedSqlError } from "@worca-next/db"
import { RunMockUnsupported } from "./run-mock-unsupported.ts"
import { RunStaleWrite } from "./run-stale-write.ts"
import { newRun, transitionRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { DateTime, Effect, Option } from "effect"

/** Create a `waiting` run; refuses a mock request instead of ignoring it. */
export const createRun = (
  input: CreateRunInput,
): Effect.Effect<Run, RunMockUnsupported | MappedSqlError, RunsRepository> =>
  input.mock === true
    ? Effect.fail(new RunMockUnsupported())
    : Effect.gen(function* () {
        const repository = yield* RunsRepository
        const run = newRun(input.prompt)

        yield* repository.insert(run)

        return run
      })

/** Load one run or fail with the typed not-found the API maps to 404. */
export const getRun = (
  id: RunId,
): Effect.Effect<Run, RunNotFound | MappedSqlError, RunsRepository> =>
  Effect.gen(function* () {
    const repository = yield* RunsRepository
    const found = yield* repository.findById(id)

    if (Option.isNone(found)) {
      return yield* new RunNotFound({ id })
    }

    return found.value
  })

/** The newest-first list the repository contract defines. */
export const listRuns: Effect.Effect<
  ReadonlyArray<Run>,
  MappedSqlError,
  RunsRepository
> = Effect.gen(function* () {
  const repository = yield* RunsRepository

  return yield* repository.list
})

/** Cancel one run: load → lifecycle event → compare-and-set persist. The
 *  clock is the Effect clock (injectable), and a stale write is its own typed
 *  failure so the API can answer 409 rather than claim a state it did not
 *  persist. */
export const cancelRun = (
  id: RunId,
): Effect.Effect<
  Run,
  RunNotFound | RunStaleWrite | RunTransitionError | MappedSqlError,
  RunsRepository
> =>
  Effect.gen(function* () {
    const repository = yield* RunsRepository
    const found = yield* repository.findById(id)

    if (Option.isNone(found)) {
      return yield* new RunNotFound({ id })
    }

    const run = found.value
    const at = yield* DateTime.now
    const cancelled = yield* transitionRun(run, "cancel", at)
    const stored = yield* repository.update(cancelled, run.updatedAt)

    if (!stored) {
      return yield* new RunStaleWrite({ id })
    }

    return cancelled
  })
