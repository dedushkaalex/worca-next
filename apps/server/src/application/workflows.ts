import {
  GraphTemplateSchema,
  ProjectNotFound,
  WorkflowIdSchema,
  type CreateWorkflowInput,
  type GraphIssue,
  type GraphTemplate,
  type ProjectId,
  type UpdateWorkflowInput,
  type WorkflowId,
  type WorkflowValidationResult,
} from "@worca-next/contracts"
import {
  ForeignKeyViolationError,
  InvalidWorkflowInputError,
  ProjectsRepository,
  RowNotFoundError,
  UniqueViolationError,
  WorkflowsCasRepository,
  WorkflowsRepository,
  type Workflow,
  type WorkflowsRepositoryError,
} from "@worca-next/db"
import type { AgentRegistry } from "@worca-next/execution"
import { validateGraph, type Issue, type PortsFn } from "@worca-next/domain"
import { DateTime, Effect, Option, Schema } from "effect"
import { storage, storageFault } from "./storage-defects.ts"
import {
  WorkflowGraphInvalid,
  WorkflowNameConflict,
  WorkflowNotFound,
  WorkflowStale,
} from "./workflow-errors.ts"

const mintWorkflowId = (): WorkflowId => Schema.decodeSync(WorkflowIdSchema)(crypto.randomUUID())

const MAX_ISSUE_MESSAGE = 240

const safeMessage = (value: string): string => {
  const singleLine = value.replaceAll("\n", " ").trim()

  return singleLine.length <= MAX_ISSUE_MESSAGE
    ? singleLine
    : `${singleLine.slice(0, MAX_ISSUE_MESSAGE)}…`
}

/** Domain issue → wire issue; optional findings keep their locations, but any
 *  message is single-line/truncated so a rejected graph cannot smuggle schema
 *  internals or control characters into the envelope. */
const toWireIssue = (issue: Issue): GraphIssue => ({
  code: issue.code,
  message: safeMessage(issue.message),
  ...(issue.nodeId === undefined ? {} : { nodeId: issue.nodeId }),
  ...(issue.wireId === undefined ? {} : { wireId: issue.wireId }),
  ...(issue.wireIds === undefined ? {} : { wireIds: [...issue.wireIds] }),
  ...(issue.portId === undefined ? {} : { portId: issue.portId }),
  ...(issue.sessionId === undefined ? {} : { sessionId: issue.sessionId }),
  ...(issue.incomplete === undefined ? {} : { incomplete: issue.incomplete }),
})

interface GraphInspection {
  readonly validation: WorkflowValidationResult
  readonly graph: GraphTemplate | undefined
}

/** The contract decode is the first gate; a document the contract cannot decode
 *  becomes ONE structured `GRAPH_SHAPE` issue so callers always see
 *  `{code,message}` issues, never raw schema internals. The optional `portsFn`
 *  is the engine/script registry seam: without it the validator runs all rules
 *  that do not need sidecar port resolution (the registry lands with the engine
 *  work; see docs/api/WORKFLOWS.md). */
export const inspectGraph = (graph: unknown, portsFn?: PortsFn): GraphInspection => {
  const decoded = Schema.decodeUnknownOption(GraphTemplateSchema)(graph)

  if (Option.isNone(decoded)) {
    return {
      validation: {
        ok: false,
        errors: [{ code: "GRAPH_SHAPE", message: "graph is not a GraphTemplate" }],
        warnings: [],
      },
      graph: undefined,
    }
  }

  const result = validateGraph(decoded.value, portsFn)

  return {
    validation: {
      ok: result.ok,
      errors: result.errors.map(toWireIssue),
      warnings: result.warnings.map(toWireIssue),
    },
    graph: decoded.value,
  }
}

/** Validation surface: always the full result (200 on the wire). */
export const validateWorkflowGraph = (
  graph: unknown,
  portsFn?: PortsFn,
): WorkflowValidationResult => inspectGraph(graph, portsFn).validation

/** The registry-backed ports seam for one graph: decode the canonical template
 *  and let the agent registry resolve every node (flow ports + sidecars). An
 *  undecodable graph has no nodes to resolve; the validator reports its shape
 *  issue instead. */
export const portsFnForGraph = (
  registry: AgentRegistry["Service"],
  graph: unknown,
): PortsFn | undefined => {
  const decoded = Schema.decodeUnknownOption(GraphTemplateSchema)(graph)

  return Option.isSome(decoded) ? registry.portsFnFor(decoded.value.nodes) : undefined
}

const graphInvalid = (issues: ReadonlyArray<GraphIssue>): WorkflowGraphInvalid =>
  new WorkflowGraphInvalid({ issues })

/** Graph for a write: refuse with the structured issues before any persistence. */
const requireValidGraph = (
  graph: unknown,
  portsFn?: PortsFn,
): Effect.Effect<GraphTemplate, WorkflowGraphInvalid> => {
  const inspected = inspectGraph(graph, portsFn)

  return inspected.validation.ok && inspected.graph !== undefined
    ? Effect.succeed(inspected.graph)
    : Effect.fail(graphInvalid(inspected.validation.errors))
}

/** Storage helper for the repository's WIDER error channel (reads/deletes):
 *  every unexpected repository failure is logged and answered as a 500. */
const storageOf = <A>(effect: Effect.Effect<A, WorkflowsRepositoryError>): Effect.Effect<A> =>
  effect.pipe(Effect.catch(storageFault))

const requireProject = (
  projectId: ProjectId,
): Effect.Effect<void, ProjectNotFound, ProjectsRepository> =>
  Effect.flatMap(ProjectsRepository, (repository) =>
    storage(repository.findById(projectId)).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new ProjectNotFound({ id: projectId })),
          onSome: () => Effect.void,
        }),
      ),
    ),
  )

/** Client-fixable input failures (graph/name) become 422 issues; the `times`
 *  kind is a server-side timestamp/CHECK fault (server-generated clock) and is a
 *  logged 500, never a graph issue the client could fix. */
const inputFailure = (
  error: InvalidWorkflowInputError,
): Effect.Effect<never, WorkflowGraphInvalid> =>
  error.kind === "times"
    ? storageFault(error)
    : Effect.fail(
        graphInvalid([
          { code: `WORKFLOW_${error.kind.toUpperCase()}`, message: safeMessage(error.message) },
        ]),
      )

const nameConflictFailure = (
  error: WorkflowsRepositoryError,
  projectId: ProjectId,
  workflowName: string,
): WorkflowNameConflict | undefined =>
  error instanceof UniqueViolationError && error.constraint === "workflows_project_name_key"
    ? new WorkflowNameConflict({ projectId, workflowName })
    : undefined

/** Create-side repository failures: FK → 404 project, duplicate name → 409,
 *  typed input → 422, everything else a logged 500. */
const createFailure = (
  error: WorkflowsRepositoryError,
  projectId: ProjectId,
  workflowName: string,
): Effect.Effect<never, ProjectNotFound | WorkflowGraphInvalid | WorkflowNameConflict> => {
  const conflict = nameConflictFailure(error, projectId, workflowName)

  if (conflict !== undefined) {
    return Effect.fail(conflict)
  }

  if (error instanceof ForeignKeyViolationError) {
    return Effect.fail(new ProjectNotFound({ id: projectId }))
  }

  return error instanceof InvalidWorkflowInputError ? inputFailure(error) : storageFault(error)
}

/** Update-side repository failures: missing row → 404 workflow, duplicate
 *  name → 409, typed input → 422, everything else a logged 500. */
const updateFailure = (
  error: WorkflowsRepositoryError,
  context: {
    readonly id: WorkflowId
    readonly projectId: ProjectId
    readonly workflowName: string
  },
): Effect.Effect<never, WorkflowNotFound | WorkflowGraphInvalid | WorkflowNameConflict> => {
  const conflict = nameConflictFailure(error, context.projectId, context.workflowName)

  if (conflict !== undefined) {
    return Effect.fail(conflict)
  }

  if (error instanceof RowNotFoundError) {
    return Effect.fail(new WorkflowNotFound({ id: context.id }))
  }

  return error instanceof InvalidWorkflowInputError ? inputFailure(error) : storageFault(error)
}

export const createWorkflow = (
  projectId: ProjectId,
  input: CreateWorkflowInput,
  portsFn?: PortsFn,
): Effect.Effect<
  Workflow,
  ProjectNotFound | WorkflowGraphInvalid | WorkflowNameConflict,
  ProjectsRepository | WorkflowsRepository
> =>
  Effect.gen(function* () {
    const repository = yield* WorkflowsRepository
    const at = yield* DateTime.now

    yield* requireProject(projectId)

    const graph = yield* requireValidGraph(input.graph, portsFn)

    const draft = {
      id: mintWorkflowId(),
      projectId,
      name: input.name,
      graph,
      createdAt: at,
      updatedAt: at,
    }

    yield* repository
      .insert(draft)
      .pipe(Effect.catch((error) => createFailure(error, projectId, input.name)))

    return draft
  })

export const listWorkflows = (
  projectId: ProjectId,
): Effect.Effect<
  ReadonlyArray<Workflow>,
  ProjectNotFound,
  ProjectsRepository | WorkflowsRepository
> =>
  Effect.gen(function* () {
    const repository = yield* WorkflowsRepository

    yield* requireProject(projectId)

    return yield* storageOf(repository.listByProject(projectId))
  })

export const getWorkflow = (
  id: WorkflowId,
): Effect.Effect<Workflow, WorkflowNotFound, WorkflowsRepository> =>
  Effect.gen(function* () {
    const repository = yield* WorkflowsRepository
    const found = yield* storageOf(repository.findById(id))

    if (Option.isNone(found)) {
      return yield* new WorkflowNotFound({ id })
    }

    return found.value
  })

export const updateWorkflow = (
  id: WorkflowId,
  input: UpdateWorkflowInput,
  portsFn?: PortsFn,
): Effect.Effect<
  Workflow,
  WorkflowNotFound | WorkflowGraphInvalid | WorkflowNameConflict | WorkflowStale,
  WorkflowsRepository | WorkflowsCasRepository
> =>
  Effect.gen(function* () {
    const repository = yield* WorkflowsRepository
    const cas = yield* WorkflowsCasRepository
    const existing = yield* getWorkflow(id)

    const graph =
      input.graph === undefined ? existing.graph : yield* requireValidGraph(input.graph, portsFn)

    const at = yield* DateTime.now

    const draft = {
      id,
      projectId: existing.projectId,
      name: input.name ?? existing.name,
      graph,
      createdAt: existing.createdAt,
      updatedAt: at,
    }

    const stored = yield* cas.updateIfUnchanged(draft, input.expectedUpdatedAt).pipe(
      Effect.catch((error) =>
        updateFailure(error, {
          id,
          projectId: existing.projectId,
          workflowName: draft.name,
        }),
      ),
    )

    if (!stored) {
      // A concurrent delete is a 404 on every layer; only a surviving row whose
      // updated_at moved under us is the retryable 409.
      const current = yield* storageOf(repository.findById(id))

      return yield* Option.isNone(current)
        ? new WorkflowNotFound({ id })
        : new WorkflowStale({ id })
    }

    return yield* getWorkflow(id)
  })

export const deleteWorkflow = (id: WorkflowId): Effect.Effect<void, never, WorkflowsRepository> =>
  Effect.gen(function* () {
    const repository = yield* WorkflowsRepository

    yield* storageOf(repository.delete(id))
  })
