import { RunNotFound, type CreateRunInput, type RunId } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { newRun, transitionRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { DateTime, Effect, Option } from "effect"
import { RunMockUnsupported } from "./run-mock-unsupported.ts"
import { RunStaleWrite } from "./run-stale-write.ts"
import { storage } from "./storage-defects.ts"

/** Create a `waiting` run; refuses a mock request instead of ignoring it. The
 *  creation instant comes from the Effect clock, so it is injectable/testable. */
export const createRun = (
  input: CreateRunInput,
): Effect.Effect<Run, RunMockUnsupported, RunsRepository> =>
  input.mock === true
    ? Effect.fail(new RunMockUnsupported())
    : Effect.gen(function* () {
        const repository = yield* RunsRepository
        const at = yield* DateTime.now
        const run = newRun(input.prompt, { now: at })

        yield* storage(repository.insert(run))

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

/** Cancel one run: load → lifecycle event → compare-and-set persist. The
 *  clock is the Effect clock (injectable), and a lost compare-and-set is its
 *  own typed failure so the API answers 409 instead of claiming a state it did
 *  not persist. */
export const cancelRun = (
  id: RunId,
): Effect.Effect<Run, RunNotFound | RunStaleWrite | RunTransitionError, RunsRepository> =>
  Effect.gen(function* () {
    const repository = yield* RunsRepository
    const found = yield* storage(repository.findById(id))

    if (Option.isNone(found)) {
      return yield* new RunNotFound({ id })
    }

    const run = found.value
    const at = yield* DateTime.now
    const cancelled = yield* transitionRun(run, "cancel", at)

    const stored = yield* storage(
      repository.update(cancelled, { status: run.status, updatedAt: run.updatedAt }),
    )

    if (!stored) {
      return yield* new RunStaleWrite({ id })
    }

    return cancelled
  })
