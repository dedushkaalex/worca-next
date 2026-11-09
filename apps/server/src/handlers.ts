import type { ProjectDto } from "@worca-next/contracts"
import {
  ProjectsRepository,
  WorkflowsCasRepository,
  WorkflowsRepository,
  type Workflow,
} from "@worca-next/db"
import { AgentRegistry } from "@worca-next/execution"
import type { Project } from "@worca-next/domain"
import { type Context, Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import {
  invalidProjectName,
  invalidProjectPath,
  projectNotFound,
  projectPathConflict,
  rejectWorkflowIssues,
  workflowGraphInvalid,
  workflowNameConflict,
  workflowNotFound,
  workflowStale,
} from "./api/errors.ts"
import { Api } from "./api/index.ts"
import { reject } from "./api/reject.ts"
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
import { identity } from "./identity.ts"

/** The DTO the API publishes: the domain entity minus anything storage-only.
 *  `guardrails` is the effective mode recorded at create time (T5.3); it is
 *  omitted for runs this process did not create (M1 in-memory choice). */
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

export { RunsHandlers } from "./runs-handlers.ts"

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
