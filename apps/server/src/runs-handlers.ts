import type { RunDto, RunNotFound, RunStaleWrite, StepDto } from "@worca-next/contracts"
import {
  ProjectsRepository,
  RunCommandsRepository,
  RunsRepository,
  StepsRepository,
  WorkflowsRepository,
  type PipelineStep,
  type RunActivation,
} from "@worca-next/db"
import {
  AgentRegistry,
  ExecutionBackend,
  ExecutionIds,
  RunCommandDispatcher,
  RunStatusWriter,
} from "@worca-next/execution"
import type { Run, RunTransitionError } from "@worca-next/domain"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { OmpPreflight } from "./omp-preflight-service.ts"
import { GuardrailModes } from "./guardrail-registry.ts"
import { WorktreeService } from "./worktree.ts"
import { Api } from "./api/index.ts"
import { reject } from "./api/reject.ts"
import {
  projectNotFound,
  unprocessable,
  rejectWorkflowIssues,
  staleRunWrite,
  toApiError,
  toTransitionError,
  workflowGraphInvalid,
  workflowNotFound,
} from "./api/errors.ts"
import { cancelRun, createRun, getRun, listRuns, pauseRun, resumeRun } from "./application/runs.ts"
import { storageFault } from "./application/storage-defects.ts"

const activationFields = (activation: RunActivation | undefined): Partial<RunDto> => {
  const { workflowId, projectId, graphSnapshotHash, engine } = activation ?? {}

  return {
    ...(workflowId === undefined ? {} : { workflowId }),
    ...(projectId === undefined ? {} : { projectId }),
    ...(graphSnapshotHash === undefined ? {} : { graphSnapshotHash }),
    ...(engine === "mock" || engine === "omp" ? { engine } : {}),
  }
}

const toRunDto = (
  run: Run,
  guardrails: RunDto["guardrails"],
  activation: RunActivation | undefined,
): RunDto => ({
  id: run.id,
  prompt: run.prompt,
  status: run.status,
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
  ...(run.startedAt === undefined ? {} : { startedAt: run.startedAt }),
  ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
  ...(guardrails === undefined ? {} : { guardrails }),
  ...activationFields(activation),
})

const toStepDto = (step: PipelineStep): StepDto => ({
  id: step.id,
  runId: step.runId,
  nodeExecutionId: step.nodeExecutionId,
  nodeId: step.nodeId,
  state: step.state,
  attempt: step.attempt,
  cycle: step.cycle,
  availableAt: step.availableAt,
  createdAt: step.createdAt,
  updatedAt: step.updatedAt,
})

const stepsToDtos = (steps: ReadonlyArray<PipelineStep>): ReadonlyArray<StepDto> =>
  steps.map((step) => toStepDto(step))

type RunHandlersServices =
  | RunsRepository
  | RunStatusWriter
  | ExecutionBackend
  | OmpPreflight
  | GuardrailModes
  | RunCommandsRepository
  | RunCommandDispatcher
  | ExecutionIds
  | StepsRepository
  | WorkflowsRepository
  | ProjectsRepository
  | AgentRegistry
  | WorktreeService

const provideRunServices = <A, E>(
  services: {
    readonly repository: RunsRepository["Service"]
    readonly writer: RunStatusWriter["Service"]
    readonly backend: ExecutionBackend["Service"]
    readonly preflight: OmpPreflight["Service"]
    readonly guardrails: GuardrailModes["Service"]
    readonly commands: RunCommandsRepository["Service"]
    readonly dispatcher: RunCommandDispatcher["Service"]
    readonly ids: ExecutionIds["Service"]
    readonly steps: StepsRepository["Service"]
    readonly workflows: WorkflowsRepository["Service"]
    readonly projects: ProjectsRepository["Service"]
    readonly registry: AgentRegistry["Service"]
    readonly worktrees: WorktreeService["Service"]
  },
  effect: Effect.Effect<A, E, RunHandlersServices>,
): Effect.Effect<A, E> =>
  effect.pipe(
    Effect.provideService(RunsRepository, services.repository),
    Effect.provideService(RunStatusWriter, services.writer),
    Effect.provideService(ExecutionBackend, services.backend),
    Effect.provideService(OmpPreflight, services.preflight),
    Effect.provideService(RunCommandsRepository, services.commands),
    Effect.provideService(RunCommandDispatcher, services.dispatcher),
    Effect.provideService(ExecutionIds, services.ids),
    Effect.provideService(GuardrailModes, services.guardrails),
    Effect.provideService(StepsRepository, services.steps),
    Effect.provideService(WorkflowsRepository, services.workflows),
    Effect.provideService(ProjectsRepository, services.projects),
    Effect.provideService(AgentRegistry, services.registry),
    Effect.provideService(WorktreeService, services.worktrees),
  )

type Services = Parameters<typeof provideRunServices>[0]

const activationOf = (services: Services, id: Run["id"]) =>
  services.repository.activationOf(id).pipe(Effect.orDie, Effect.map(Option.getOrUndefined))

const dtoEffect = (services: Services, run: Run) =>
  Effect.map(activationOf(services, run.id), (activation) =>
    toRunDto(run, services.guardrails.lookup(run.id), activation),
  )

const runDtoFor = (
  services: Services,
  run: Run,
  activations: ReadonlyMap<Run["id"], RunActivation>,
) => toRunDto(run, services.guardrails.lookup(run.id), activations.get(run.id))

const createHandler = (services: Services, payload: Parameters<typeof createRun>[0]) =>
  provideRunServices(services, createRun(payload)).pipe(
    Effect.catchTags({
      RunEngineUnavailable: (error) =>
        rejectWorkflowIssues({
          error: "unprocessable",
          code: "UNPROCESSABLE",
          message: `OMP engine unavailable: ${error.reason}`,
          issues: [{ code: "ENGINE_UNAVAILABLE", message: error.reason }],
        }),
      RunWorktreeFailed: (error) => reject(unprocessable(`worktree unavailable: ${error.reason}`)),
      WorkflowNotFound: (error) => reject(workflowNotFound(error.id)),
      ProjectNotFound: (error) => reject(projectNotFound(error.id)),
      WorkflowGraphInvalid: (error) => rejectWorkflowIssues(workflowGraphInvalid(error.issues)),
    }),
    Effect.flatMap((run) => dtoEffect(services, run)),
  )

const getHandler = (services: Services, id: Run["id"]) =>
  provideRunServices(services, getRun(id)).pipe(
    Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
    Effect.flatMap((run) => dtoEffect(services, run)),
  )

const listHandler = (services: Services) =>
  provideRunServices(services, listRuns).pipe(
    Effect.flatMap((runs) =>
      Effect.map(services.repository.listActivations.pipe(Effect.orDie), (activations) =>
        runs.map((run) => runDtoFor(services, run, activations)),
      ),
    ),
  )

const stepsHandler = (services: Services, id: Run["id"]) =>
  provideRunServices(services, getRun(id)).pipe(
    Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
    Effect.flatMap(() =>
      provideRunServices(services, services.steps.listByRun(id)).pipe(Effect.catch(storageFault)),
    ),
    Effect.map(stepsToDtos),
  )

const controlHandler = (
  services: Services,
  id: Run["id"],
  effect: Effect.Effect<Run, RunNotFound | RunStaleWrite | RunTransitionError, RunHandlersServices>,
) =>
  provideRunServices(services, effect).pipe(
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
    Effect.flatMap((run) => dtoEffect(services, run)),
  )

const cancelHandler = (services: Services, id: Run["id"]) =>
  controlHandler(services, id, cancelRun(id))

const pauseHandler = (services: Services, id: Run["id"]) =>
  controlHandler(services, id, pauseRun(id))

const resumeHandler = (services: Services, id: Run["id"]) =>
  controlHandler(services, id, resumeRun(id))

export const RunsHandlers = HttpApiBuilder.group(
  Api,
  "runs",
  Effect.fn(function* (handlers) {
    const repository = yield* RunsRepository
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend
    const preflight = yield* OmpPreflight
    const commands = yield* RunCommandsRepository
    const dispatcher = yield* RunCommandDispatcher
    const ids = yield* ExecutionIds
    const guardrails = yield* GuardrailModes
    const steps = yield* StepsRepository
    const workflows = yield* WorkflowsRepository
    const projects = yield* ProjectsRepository
    const registry = yield* AgentRegistry
    const worktrees = yield* WorktreeService

    const services = {
      repository,
      writer,
      backend,
      preflight,
      commands,
      dispatcher,
      ids,
      guardrails,
      steps,
      workflows,
      projects,
      registry,
      worktrees,
    }

    return handlers.handleAll({
      create: ({ payload }) => createHandler(services, payload),
      getById: ({ params }) => getHandler(services, params.id),
      list: () => listHandler(services),
      steps: ({ params }) => stepsHandler(services, params.id),
      cancel: ({ params }) => cancelHandler(services, params.id),
      pause: ({ params }) => pauseHandler(services, params.id),
      resume: ({ params }) => resumeHandler(services, params.id),
    })
  }),
)
