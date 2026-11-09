import {
  ProjectNotFound,
  RunEngineUnavailable,
  type RunWorktreeFailed,
  RunNotFound,
  type CreateRunInput,
  type ProjectId,
  type RunId,
  type RunStaleWrite,
  type WorkflowId,
} from "@worca-next/contracts"
import {
  ProjectsRepository,
  RunCommandsRepository,
  RunsRepository,
  WorkflowsRepository,
} from "@worca-next/db"
import { newRun, type Run, type RunTransitionError } from "@worca-next/domain"
import {
  AgentRegistry,
  ExecutionBackend,
  ExecutionIds,
  RunCommandDispatcher,
  RunStatusWriter,
} from "@worca-next/execution"
import { engineSelectionFor, type EngineSelection } from "@worca-next/engines"
import { OmpPreflight } from "../omp-preflight-service.ts"
import { GuardrailModes } from "../guardrail-registry.ts"
import { WorktreeService } from "../worktree.ts"
import { DateTime, Effect, Option } from "effect"
import { freezeGraph, m2UnsupportedIssues } from "./graph-snapshot.ts"
import { storage, storageFault } from "./storage-defects.ts"
import { WorkflowGraphInvalid, WorkflowNotFound } from "./workflow-errors.ts"
import { inspectGraph, portsFnForGraph } from "./workflows.ts"

interface RunActivationDraft {
  readonly workflowId?: WorkflowId
  readonly projectId?: ProjectId
  readonly graphSnapshotHash?: string
  readonly snapshot?: unknown
}

/** Freeze a workflow-backed run: load the workflow, validate the graph with the
 *  registry ports, refuse unsupported M2.0 features, and freeze snapshot+hash. */
const workflowActivation = (
  workflowId: WorkflowId,
): Effect.Effect<
  RunActivationDraft,
  WorkflowNotFound | WorkflowGraphInvalid,
  WorkflowsRepository | AgentRegistry
> =>
  Effect.gen(function* () {
    const workflows = yield* WorkflowsRepository
    const registry = yield* AgentRegistry
    const found = yield* workflows.findById(workflowId).pipe(Effect.catch(storageFault))

    if (Option.isNone(found)) {
      return yield* new WorkflowNotFound({ id: workflowId })
    }

    const graph = found.value.graph
    const inspected = inspectGraph(graph, portsFnForGraph(registry, graph))
    const unsupported = m2UnsupportedIssues(graph, yield* registry.listAgents)
    const issues = [...inspected.validation.errors, ...unsupported]

    if (!inspected.validation.ok || unsupported.length > 0) {
      return yield* new WorkflowGraphInvalid({ issues })
    }

    const frozen = freezeGraph(graph)

    return {
      workflowId,
      projectId: found.value.projectId,
      graphSnapshotHash: frozen.hash,
      snapshot: frozen.snapshot,
    }
  })

/** A prompt-only run's optional project context must exist (404 otherwise). */
const projectActivation = (
  projectId: ProjectId,
): Effect.Effect<RunActivationDraft, ProjectNotFound, ProjectsRepository> =>
  Effect.gen(function* () {
    const projects = yield* ProjectsRepository
    const project = yield* projects.findById(projectId).pipe(Effect.catch(storageFault))

    if (Option.isNone(project)) {
      return yield* new ProjectNotFound({ id: projectId })
    }

    return { projectId }
  })

const activationForRun = (
  input: CreateRunInput,
): Effect.Effect<
  RunActivationDraft,
  ProjectNotFound | WorkflowNotFound | WorkflowGraphInvalid,
  WorkflowsRepository | ProjectsRepository | AgentRegistry
> =>
  input.workflowId === undefined
    ? input.projectId === undefined
      ? Effect.succeed({})
      : projectActivation(input.projectId)
    : workflowActivation(input.workflowId)

/** Isolate a project/workflow run in its own worktree/copy (T5.6). A failure is
 *  typed and happens before the run row or outbox command exists. */
const prepareWorkdir = (input: {
  readonly runId: RunId
  readonly activation: RunActivationDraft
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

/** Guardrail record + the created projection event, written after the row. */
const recordCreated = (input: {
  readonly guardrails: GuardrailModes["Service"]
  readonly writer: RunStatusWriter["Service"]
  readonly run: Run
  readonly requestedMode: CreateRunInput["guardrails"]
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { guardrails, writer, run } = input

    guardrails.record(run.id, input.requestedMode ?? guardrails.defaultMode)

    yield* writer
      .record({
        runId: run.id,
        type: "created",
        payload: { prompt: run.prompt, status: run.status },
      })
      .pipe(Effect.orDie)
  })

/** Inline dispatch keeps the create response deterministic; the daemon retries
 *  anything this pass misses. A dispatch defect must not fail the create. */
const dispatchInline = (
  dispatcher: RunCommandDispatcher["Service"],
  runId: RunId,
): Effect.Effect<void> =>
  dispatcher.runOnce.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("execution.inline-dispatch-failed").pipe(
        Effect.annotateLogs({ runId, cause: String(cause) }),
      ),
    ),
  )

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
  | RunEngineUnavailable
  | ProjectNotFound
  | WorkflowNotFound
  | WorkflowGraphInvalid
  | RunWorktreeFailed,
  | RunsRepository
  | RunStatusWriter
  | OmpPreflight
  | GuardrailModes
  | RunCommandsRepository
  | RunCommandDispatcher
  | ExecutionIds
  | WorkflowsRepository
  | ProjectsRepository
  | AgentRegistry
  | WorktreeService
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
    const activation = yield* activationForRun(input)
    const workdir = yield* prepareWorkdir({ runId: run.id, activation })

    // ONE transaction: the waiting run and its start command are written
    // together, so a crash can never leave a run that no dispatcher will start.
    yield* storage(
      commands.createWithRun({
        run,
        engine,
        graphSnapshotHash: activation.graphSnapshotHash,
        ...(activation.workflowId === undefined ? {} : { workflowId: activation.workflowId }),
        ...(activation.projectId === undefined ? {} : { projectId: activation.projectId }),
        ...(activation.snapshot === undefined ? {} : { graphSnapshot: activation.snapshot }),
        ...(workdir.workdirPath === undefined ? {} : { workdirPath: workdir.workdirPath }),
        command: {
          commandId: yield* ids.nextId,
          type: "start",
          payload: {},
          availableAt: run.createdAt,
        },
      }),
    )

    yield* recordCreated({ guardrails, writer, run, requestedMode: input.guardrails })

    yield* dispatchInline(dispatcher, run.id)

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
/** Remove the isolated worktree on a successful cancel (D-M2-3: failed runs
 *  keep theirs; done runs are handled after the diff capture / startup sweep). */
const cleanupCancelled = (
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

export const cancelRun = (
  id: RunId,
): Effect.Effect<
  Run,
  RunNotFound | RunStaleWrite | RunTransitionError,
  RunStatusWriter | ExecutionBackend | RunsRepository | ProjectsRepository | WorktreeService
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

    yield* cleanupCancelled(id)

    return cancelled
  })
