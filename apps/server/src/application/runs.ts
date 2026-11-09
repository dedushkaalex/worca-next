import {
  ProjectNotFound,
  RunEngineUnavailable,
  RunNotFound,
  type CreateRunInput,
  type GuardrailsMode,
  type ProjectId,
  type RunId,
  type RunStaleWrite,
  type WorkflowId,
} from "@worca-next/contracts"
import { ProjectsRepository, RunsRepository, WorkflowsRepository } from "@worca-next/db"
import { newRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { AgentRegistry, ExecutionBackend, RunStatusWriter } from "@worca-next/execution"
import { engineSelectionFor } from "@worca-next/engines"
import { OmpPreflight } from "../omp-preflight-service.ts"
import { GuardrailModes } from "../guardrail-registry.ts"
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

/** Resolve/clamp the run's M2 activation: a `workflowId` freezes the workflow's
 *  canonical graph (registry-aware validation + M2.0 preflight first, so an
 *  unknown agent key or an unsupported feature is a structured 422 and nothing
 *  is persisted); a prompt-only `projectId` must exist (404 otherwise). */
const activationForRun = (
  input: CreateRunInput,
): Effect.Effect<
  RunActivationDraft,
  ProjectNotFound | WorkflowNotFound | WorkflowGraphInvalid,
  WorkflowsRepository | ProjectsRepository | AgentRegistry
> => {
  if (input.workflowId !== undefined) {
    return workflowActivation(input.workflowId)
  }

  return input.projectId === undefined ? Effect.succeed({}) : projectActivation(input.projectId)
}

interface PersistAndStartInput {
  readonly repository: RunsRepository["Service"]
  readonly writer: RunStatusWriter["Service"]
  readonly backend: ExecutionBackend["Service"]
  readonly guardrails: GuardrailModes["Service"]
  readonly run: Run
  readonly engine: string | undefined
  readonly activation: RunActivationDraft
  readonly mode: GuardrailsMode
}

/** Persist the waiting run with its frozen activation, then record and start it
 *  — the statement-heavy half of create, kept out of the use-case body. */
const persistAndStart = (input: PersistAndStartInput): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* storage(
      input.repository.insertExecution({
        run: input.run,
        engine: input.engine,
        graphSnapshotHash: input.activation.graphSnapshotHash,
        ...(input.activation.workflowId === undefined
          ? {}
          : { workflowId: input.activation.workflowId }),
        ...(input.activation.projectId === undefined
          ? {}
          : { projectId: input.activation.projectId }),
        ...(input.activation.snapshot === undefined
          ? {}
          : { graphSnapshot: input.activation.snapshot }),
      }),
    )

    input.guardrails.record(input.run.id, input.mode)

    yield* input.writer
      .record({
        runId: input.run.id,
        type: "created",
        payload: { prompt: input.run.prompt, status: input.run.status },
      })
      .pipe(Effect.orDie)

    yield* input.backend.start(input.run.id).pipe(
      Effect.tapError((error) =>
        Effect.logError("execution.start-failed").pipe(
          Effect.annotateLogs({ runId: input.run.id, reason: error.reason }),
        ),
      ),
      Effect.orDie,
    )
  })

/** Create a `waiting` run and start it. Frozen D5: `mock: true` runs the
 *  deterministic mock; any other create runs the real OMP engine. A non-mock
 *  create is preflighted (cached doctor) and fails with a typed 422 when OMP is
 *  missing/too old. The returned snapshot is the pre-engine run
 *  (status `waiting`), so the wire response is deterministic. */
export const createRun = (
  input: CreateRunInput,
): Effect.Effect<
  Run,
  RunEngineUnavailable | ProjectNotFound | WorkflowNotFound | WorkflowGraphInvalid,
  | RunsRepository
  | RunStatusWriter
  | ExecutionBackend
  | OmpPreflight
  | GuardrailModes
  | WorkflowsRepository
  | ProjectsRepository
  | AgentRegistry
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
    const activation = yield* activationForRun(input)

    yield* persistAndStart({
      repository,
      writer,
      backend,
      guardrails,
      run,
      engine,
      activation,
      mode: input.guardrails ?? guardrails.defaultMode,
    })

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
