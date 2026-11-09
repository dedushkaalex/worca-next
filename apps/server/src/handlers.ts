import type {
  ApiErrorBodyWithCode,
  ProjectDto,
  RunDto,
  RunId,
  RunNotFound,
  RunStaleWrite,
} from "@worca-next/contracts"
import {
  ProjectsRepository,
  RunsRepository,
  WorkflowsCasRepository,
  WorkflowsRepository,
} from "@worca-next/db"
import { AgentRegistry, ExecutionBackend, RunStatusWriter } from "@worca-next/execution"
import { OmpPreflight } from "./omp-preflight-service.ts"
import type { Project, Run, RunTransitionError } from "@worca-next/domain"
import type { Workflow } from "@worca-next/db"
import { type Context, Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import {
  invalidProjectName,
  rejectWorkflowIssues,
  workflowGraphInvalid,
  workflowNameConflict,
  workflowNotFound,
  workflowStale,
  invalidProjectPath,
  logApiFailure,
  projectNotFound,
  projectPathConflict,
  staleRunWrite,
  statusOfErrorCode,
  toApiError,
  toTransitionError,
  unprocessable,
} from "./api/errors.ts"
import { Api } from "./api/index.ts"
import { createProject, deleteProject, getProject, listProjects } from "./application/projects.ts"
import {
  createWorkflow,
  portsFnForGraph,
  deleteWorkflow,
  getWorkflow,
  listWorkflows,
  updateWorkflow,
  validateWorkflowGraph,
} from "./application/workflows.ts"
import { cancelRun, createRun, getRun, listRuns, pauseRun, resumeRun } from "./application/runs.ts"
import { GuardrailModes } from "./guardrail-registry.ts"
import { identity } from "./identity.ts"

/** The DTO the API publishes: the domain entity minus anything storage-only.
 *  `guardrails` is the effective mode recorded at create time (T5.3); it is
 *  omitted for runs this process did not create (M1 in-memory choice). */
const toRunDto = (run: Run, guardrails: RunDto["guardrails"]): RunDto => ({
  id: run.id,
  prompt: run.prompt,
  status: run.status,
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
  ...(run.startedAt === undefined ? {} : { startedAt: run.startedAt }),
  ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
  ...(guardrails === undefined ? {} : { guardrails }),
})

/** Provide one repository instance to a use case; every group uses this so the
 *  handler layer never reaches into storage directly. */
const withRepository = <Id, Service, A, E>(
  repository: Context.Service<Id, Service>,
  instance: Service,
  effect: Effect.Effect<A, E, Id>,
): Effect.Effect<A, E> => Effect.provideService(effect, repository, instance)

/** The project DTO the API publishes: the domain entity as the contract's wire
 *  shape (the row's `updated_at` bookkeeping stays storage-only). */
const toProjectDto = (project: Project): ProjectDto => ({
  id: project.id,
  name: project.name,
  workspacePath: project.workspacePath,
  createdAt: project.createdAt,
})

/** The workflow DTO: the domain entity as the contract wire shape. */
const toWorkflowDto = (workflow: Workflow) => ({
  id: workflow.id,
  projectId: workflow.projectId,
  name: workflow.name,
  graph: workflow.graph,
  createdAt: workflow.createdAt,
  updatedAt: workflow.updatedAt,
})

/** The one failure response helper: logs exactly one `http.error`, then fails
 *  with the status-annotated envelope body. */
const reject = (
  body: ApiErrorBodyWithCode,
): Effect.Effect<never, ApiErrorBodyWithCode, HttpServerRequest.HttpServerRequest> =>
  logApiFailure({ status: statusOfErrorCode(body.code), body }).pipe(
    Effect.flatMap(() => Effect.fail(body)),
  )

/** The shared 409/404 mapping for the three run-control endpoints. */
type RunControlFailure = RunNotFound | RunStaleWrite | RunTransitionError

const withRunControlErrors = <A, R>(
  id: RunId,
  effect: Effect.Effect<A, RunControlFailure, R>,
): Effect.Effect<A, ApiErrorBodyWithCode, R | HttpServerRequest.HttpServerRequest> =>
  effect.pipe(
    Effect.catchTags({
      RunNotFound: (error) => reject(toApiError(error)),
      RunStaleWrite: (error) => reject(staleRunWrite(error.id)),
      RunTransitionError: (error) =>
        reject(
          toTransitionError({
            id,
            status: error.status,
            event: error.event,
            reason: error.reason,
          }),
        ),
    }),
  )

export const SystemHandlers = HttpApiBuilder.group(
  Api,
  "system",
  Effect.fn(function* (handlers) {
    const instance = yield* identity

    return handlers.handleAll({
      health: () => Effect.succeed({ ok: true as const, service: instance.service }),
      identity: () => Effect.succeed(instance),
    })
  }),
)

export const RunsHandlers = HttpApiBuilder.group(
  Api,
  "runs",
  Effect.fn(function* (handlers) {
    const repository = yield* RunsRepository
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend
    const preflight = yield* OmpPreflight
    const guardrails = yield* GuardrailModes

    const withServices = <A, E>(
      effect: Effect.Effect<
        A,
        E,
        RunsRepository | RunStatusWriter | ExecutionBackend | OmpPreflight | GuardrailModes
      >,
    ) =>
      effect.pipe(
        Effect.provideService(RunsRepository, repository),
        Effect.provideService(RunStatusWriter, writer),
        Effect.provideService(ExecutionBackend, backend),
        Effect.provideService(OmpPreflight, preflight),
        Effect.provideService(GuardrailModes, guardrails),
      )

    const mapControl = (
      id: RunId,
      effect: Effect.Effect<
        Run,
        RunControlFailure,
        RunsRepository | RunStatusWriter | ExecutionBackend | OmpPreflight | GuardrailModes
      >,
    ) =>
      withRunControlErrors(id, withServices(effect)).pipe(
        Effect.map((run) => toRunDto(run, guardrails.lookup(run.id))),
      )

    return handlers.handleAll({
      create: ({ payload }) =>
        withServices(createRun(payload)).pipe(
          Effect.catchTag("RunEngineUnavailable", (error) =>
            reject(unprocessable(`OMP engine unavailable: ${error.reason}`)),
          ),
          Effect.map((run) => toRunDto(run, guardrails.lookup(run.id))),
        ),
      getById: ({ params }) =>
        withServices(getRun(params.id)).pipe(
          Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
          Effect.map((run) => toRunDto(run, guardrails.lookup(run.id))),
        ),
      list: () =>
        withServices(listRuns).pipe(
          Effect.map((runs) => runs.map((run) => toRunDto(run, guardrails.lookup(run.id)))),
        ),
      cancel: ({ params }) => mapControl(params.id, cancelRun(params.id)),
      pause: ({ params }) => mapControl(params.id, pauseRun(params.id)),
      resume: ({ params }) => mapControl(params.id, resumeRun(params.id)),
    })
  }),
)

export const ProjectsHandlers = HttpApiBuilder.group(
  Api,
  "projects",
  Effect.fn(function* (handlers) {
    const repository = yield* ProjectsRepository

    return handlers.handleAll({
      create: ({ payload }) =>
        withRepository(ProjectsRepository, repository, createProject(payload)).pipe(
          Effect.catchTags({
            InvalidProjectNameError: (error) => reject(invalidProjectName(error)),
            InvalidProjectPathError: (error) => reject(invalidProjectPath(error)),
            ProjectPathConflict: (error) => reject(projectPathConflict(error.workspacePath)),
          }),
          Effect.map(toProjectDto),
        ),
      list: () =>
        withRepository(ProjectsRepository, repository, listProjects).pipe(
          Effect.map((projects) => projects.map((project) => toProjectDto(project))),
        ),
      getById: ({ params }) =>
        withRepository(ProjectsRepository, repository, getProject(params.id)).pipe(
          Effect.catchTag("ProjectNotFound", (error) => reject(projectNotFound(error.id))),
          Effect.map(toProjectDto),
        ),
      delete: ({ params }) =>
        withRepository(ProjectsRepository, repository, deleteProject(params.id)),
    })
  }),
)

export const WorkflowsHandlers = HttpApiBuilder.group(
  Api,
  "workflows",
  Effect.fn(function* (handlers) {
    const workflowRepository = yield* WorkflowsRepository
    const projects = yield* ProjectsRepository
    const cas = yield* WorkflowsCasRepository
    const registry = yield* AgentRegistry

    const provide = <A, E>(
      effect: Effect.Effect<
        A,
        E,
        ProjectsRepository | WorkflowsRepository | WorkflowsCasRepository | AgentRegistry
      >,
    ) =>
      effect.pipe(
        Effect.provideService(WorkflowsRepository, workflowRepository),
        Effect.provideService(ProjectsRepository, projects),
        Effect.provideService(WorkflowsCasRepository, cas),
        Effect.provideService(AgentRegistry, registry),
      )

    return handlers.handleAll({
      create: ({ params, payload }) =>
        provide(
          createWorkflow(params.projectId, payload, portsFnForGraph(registry, payload.graph)),
        ).pipe(
          Effect.catchTags({
            ProjectNotFound: (error) => reject(projectNotFound(error.id)),
            WorkflowGraphInvalid: (error) =>
              rejectWorkflowIssues(workflowGraphInvalid(error.issues)),
            WorkflowNameConflict: (error) =>
              reject(workflowNameConflict(error.projectId, error.workflowName)),
          }),
          Effect.map(toWorkflowDto),
        ),
      list: ({ params }) =>
        provide(listWorkflows(params.projectId)).pipe(
          Effect.catchTag("ProjectNotFound", (error) => reject(projectNotFound(error.id))),
          Effect.map((workflows) => workflows.map((workflow) => toWorkflowDto(workflow))),
        ),
      getById: ({ params }) =>
        provide(getWorkflow(params.id)).pipe(
          Effect.catchTag("WorkflowNotFound", (error) => reject(workflowNotFound(error.id))),
          Effect.map(toWorkflowDto),
        ),
      update: ({ params, payload }) =>
        provide(updateWorkflow(params.id, payload, portsFnForGraph(registry, payload.graph))).pipe(
          Effect.catchTags({
            WorkflowNotFound: (error) => reject(workflowNotFound(error.id)),
            WorkflowGraphInvalid: (error) =>
              rejectWorkflowIssues(workflowGraphInvalid(error.issues)),
            WorkflowNameConflict: (error) =>
              reject(workflowNameConflict(error.projectId, error.workflowName)),
            WorkflowStale: (error) => reject(workflowStale(error.id)),
          }),
          Effect.map(toWorkflowDto),
        ),
      delete: ({ params }) => provide(deleteWorkflow(params.id)),
      validate: ({ payload }) =>
        Effect.succeed(
          validateWorkflowGraph(payload.graph, portsFnForGraph(registry, payload.graph)),
        ),
    })
  }),
)
