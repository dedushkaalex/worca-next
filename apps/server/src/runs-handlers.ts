/* eslint-disable max-lines -- the runs group co-locates run/step/artifact endpoints with their service wiring. */
import type {
  ArtifactDto,
  ArtifactId,
  RunDto,
  RunEventDto,
  RunEventEnvelope,
  RunNotFound,
  RunStaleWrite,
  StepDto,
} from "@worca-next/contracts"
import {
  API_ERROR_CODES,
  ARTIFACT_KINDS,
  RUN_EVENTS_DEFAULT_LIMIT,
  apiError,
} from "@worca-next/contracts"
import {
  ArtifactsRepository,
  ProjectsRepository,
  RunEventsRepository,
  RunCommandsRepository,
  RunsRepository,
  StepsRepository,
  WorkflowsRepository,
  type Artifact,
  type PipelineStep,
  type RunActivation,
} from "@worca-next/db"
import {
  AgentRegistry,
  ArtifactStore,
  ExecutionBackend,
  ExecutionIds,
  RunCommandDispatcher,
  RunStatusWriter,
} from "@worca-next/execution"
import type { Run, RunTransitionError } from "@worca-next/domain"
import { Effect, Option, Schema, Stream } from "effect"
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api"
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

/** The wire event DTO drops the internal `schemaVersion`; everything else is
 *  the persisted envelope unchanged (append-only, ascending sequence). */
const toRunEventDto = (event: RunEventEnvelope): RunEventDto => ({
  eventId: event.eventId,
  runId: event.runId,
  ...(event.nodeExecutionId === undefined ? {} : { nodeExecutionId: event.nodeExecutionId }),
  sequence: event.sequence,
  type: event.type,
  occurredAt: event.occurredAt,
  payload: event.payload,
})

const eventsToDtos = (events: ReadonlyArray<RunEventEnvelope>): ReadonlyArray<RunEventDto> =>
  events.map((event) => toRunEventDto(event))

const ArtifactKindSchema = Schema.Literals(ARTIFACT_KINDS)

const artifactKindOf = (kind: string): ArtifactDto["kind"] =>
  Option.getOrElse(Schema.decodeUnknownOption(ArtifactKindSchema)(kind), () => "output")

const toArtifactDto = (artifact: Artifact): ArtifactDto => ({
  id: artifact.id,
  runId: artifact.runId,
  nodeExecutionId: artifact.nodeExecutionId,
  kind: artifactKindOf(artifact.kind),
  mediaType: artifact.mediaType,
  byteSize: artifact.byteSize,
  sha256: artifact.sha256,
  attempt: artifact.attempt ?? 0,
  createdAt: artifact.createdAt,
})

const noArtifact = (artifactId: ArtifactId) =>
  apiError(API_ERROR_CODES.notFound, "not found", `artifact '${artifactId}' not found`)

const mediaTypeOf = (artifact: Artifact): string => artifact.mediaType ?? "application/octet-stream"

const toArtifactDtos = (list: ReadonlyArray<Artifact>): ReadonlyArray<ArtifactDto> =>
  list.map((artifact) => toArtifactDto(artifact))

const dispositionOf = (artifact: Artifact): string => {
  const extension =
    artifact.mediaType === "text/markdown"
      ? "md"
      : artifact.mediaType === "application/json"
        ? "json"
        : artifact.mediaType === "text/x-diff"
          ? "patch"
          : "txt"

  return `inline; filename="${artifact.kind}-${artifact.id}.${extension}"`
}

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
  | RunEventsRepository
  | WorkflowsRepository
  | ProjectsRepository
  | ArtifactsRepository
  | ArtifactStore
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
    readonly runEvents: RunEventsRepository["Service"]
    readonly workflows: WorkflowsRepository["Service"]
    readonly projects: ProjectsRepository["Service"]
    readonly artifacts: ArtifactsRepository["Service"]
    readonly artifactStore: ArtifactStore["Service"]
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
    Effect.provideService(RunEventsRepository, services.runEvents),
    Effect.provideService(WorkflowsRepository, services.workflows),
    Effect.provideService(ProjectsRepository, services.projects),
    Effect.provideService(ArtifactsRepository, services.artifacts),
    Effect.provideService(ArtifactStore, services.artifactStore),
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

const readEventPage = (
  services: Services,
  id: Run["id"],
  query: { readonly after?: number | undefined; readonly limit?: number | undefined },
) =>
  provideRunServices(
    services,
    services.runEvents.listByRunPage(id, {
      after: query.after,
      limit: query.limit ?? RUN_EVENTS_DEFAULT_LIMIT,
    }),
  ).pipe(Effect.catch(storageFault))

const eventsHandler = (
  services: Services,
  id: Run["id"],
  query: { readonly after?: number | undefined; readonly limit?: number | undefined },
) =>
  provideRunServices(services, getRun(id)).pipe(
    Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
    Effect.flatMap(() => readEventPage(services, id, query)),
    Effect.map(eventsToDtos),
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
  // eslint-disable-next-line max-statements, max-lines-per-function -- one group captures the run services and wires the endpoint helpers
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
    const runEvents = yield* RunEventsRepository
    const workflows = yield* WorkflowsRepository
    const projects = yield* ProjectsRepository
    const artifacts = yield* ArtifactsRepository
    const artifactStore = yield* ArtifactStore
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
      runEvents,
      workflows,
      projects,
      artifacts,
      artifactStore,
      registry,
      worktrees,
    }

    return handlers.handleAll({
      create: ({ payload }) => createHandler(services, payload),
      getById: ({ params }) => getHandler(services, params.id),
      list: () => listHandler(services),
      steps: ({ params }) => stepsHandler(services, params.id),
      events: ({ params, query }) => eventsHandler(services, params.id, query),
      artifacts: ({ params }) =>
        provideRunServices(services, getRun(params.id)).pipe(
          Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
          Effect.flatMap(() =>
            services.artifacts.listByRun(params.id).pipe(Effect.orDie, Effect.map(toArtifactDtos)),
          ),
        ),
      artifactContent: ({ params }) =>
        provideRunServices(services, getRun(params.id)).pipe(
          Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
          Effect.flatMap(() => services.artifacts.findById(params.artifactId).pipe(Effect.orDie)),
          Effect.flatMap((found) => {
            if (Option.isNone(found) || found.value.runId !== params.id) {
              return reject(noArtifact(params.artifactId))
            }

            const artifact = found.value

            return Effect.map(
              services.artifactStore
                .read(artifact.storageRef)
                .pipe(
                  Effect.catchTag("ArtifactStoreError", (error) =>
                    error.reason === "not-found"
                      ? reject(noArtifact(params.artifactId))
                      : reject(
                          apiError(
                            API_ERROR_CODES.internal,
                            "internal error",
                            `artifact '${params.artifactId}' storage is unavailable`,
                          ),
                        ),
                  ),
                ),
              (bytes) =>
                HttpApiSchema.withHeaders({
                  body: Stream.fromIterable([bytes]),
                  headers: {
                    "content-disposition": dispositionOf(artifact),
                    "x-worca-sha256": artifact.sha256,
                    "content-type": mediaTypeOf(artifact),
                  },
                }),
            )
          }),
        ),
      cancel: ({ params }) => cancelHandler(services, params.id),
      pause: ({ params }) => pauseHandler(services, params.id),
      resume: ({ params }) => resumeHandler(services, params.id),
    })
  }),
)
