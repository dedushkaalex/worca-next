import {
  ProjectNotFound,
  type ProjectId,
  type RunId,
  type RunWorktreeFailed,
} from "@worca-next/contracts"
import { ProjectsRepository, RunsRepository } from "@worca-next/db"
import { Effect, Option } from "effect"
import { WorktreeService } from "../worktree.ts"
import { storageFault } from "./storage-defects.ts"

export interface WorkdirActivation {
  readonly projectId?: ProjectId | undefined
}

/** Isolate a project/workflow run in its own worktree/copy (T5.6). A failure is
 *  typed and happens before the run row or outbox command exists. */
export const prepareWorkdir = (input: {
  readonly runId: RunId
  readonly activation: WorkdirActivation
}): Effect.Effect<
  { readonly workdirPath?: string | undefined },
  ProjectNotFound | RunWorktreeFailed,
  ProjectsRepository | WorktreeService
> =>
  Effect.gen(function* () {
    if (input.activation.projectId === undefined) {
      return {}
    }

    const projects = yield* ProjectsRepository
    const worktrees = yield* WorktreeService

    const found = yield* projects
      .findById(input.activation.projectId)
      .pipe(Effect.catch(storageFault))

    if (Option.isNone(found)) {
      return yield* new ProjectNotFound({ id: input.activation.projectId })
    }

    const prepared = yield* worktrees.prepare({
      runId: input.runId,
      workspacePath: found.value.workspacePath,
    })

    return { workdirPath: prepared.workdir }
  })

/** Remove the isolated worktree on a successful cancel (D-M2-3: failed runs
 *  keep theirs; done runs are handled after the diff capture / startup sweep). */
export const cleanupCancelledWorktree = (
  runId: RunId,
): Effect.Effect<void, never, RunsRepository | ProjectsRepository | WorktreeService> =>
  Effect.gen(function* () {
    const runs = yield* RunsRepository
    const projects = yield* ProjectsRepository
    const worktrees = yield* WorktreeService
    const activation = yield* runs.activationOf(runId).pipe(Effect.orDie)

    if (Option.isNone(activation) || activation.value.projectId === undefined) {
      return
    }

    const project = yield* projects.findById(activation.value.projectId).pipe(Effect.orDie)

    if (Option.isSome(project)) {
      yield* worktrees.cleanup({ runId, workspacePath: project.value.workspacePath })
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("worktree.cancel-cleanup-failed").pipe(
        Effect.annotateLogs({ runId, cause: String(cause) }),
        Effect.asVoid,
      ),
    ),
  )
