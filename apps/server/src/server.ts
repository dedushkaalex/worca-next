import { NodeHttpServer } from "@effect/platform-node"
import {
  DbLive,
  ProjectsRepository,
  RunCommandsSqlLive,
  RunEventsRepository,
  RunsRepository,
  ArtifactsRepository,
  StepsRepository,
  WorkflowsCasRepository,
  WorkflowsRepository,
} from "@worca-next/db"
import type { EngineAdapter } from "@worca-next/engines"
import {
  agentRegistryLayer,
  ExecutionIds,
  ExecutionRecovery,
  RunCommandDispatcher,
  ArtifactStore,
  WorkflowExecutor,
  InProcessExecutionBackendLive,
  RunStatusWriter,
} from "@worca-next/execution"
import { Duration, Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { createServer } from "node:http"
import { EngineRouterLive, GuardrailModesLive, GuardrailsEnvWarning } from "./engine-router-live.ts"
import { ApiErrorMiddleware } from "./api/errors.ts"
import { ObservabilityMiddleware } from "./api/observability.ts"
import { Api } from "./api/index.ts"
import { WorktreeService } from "./worktree.ts"
import { ProjectsHandlers, RunsHandlers, SystemHandlers, WorkflowsHandlers } from "./handlers.ts"
import { InstanceIdentityLive } from "./identity.ts"
import { OmpPreflight } from "./omp-preflight-service.ts"

export const ApiRoutes = HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
  Layer.provide([SystemHandlers, RunsHandlers, ProjectsHandlers, WorkflowsHandlers]),
)

export const DocsRoute = HttpApiScalar.layer(Api, { path: "/docs" })

/** The one API pipeline order: observability wraps the error middleware wraps
 *  the routes. Global middleware apply in reverse registration order, so this
 *  list is the single source of order for the production app and every test. */
export const apiPipeline = <A, E, R>(routes: Layer.Layer<A, E, R>) =>
  Layer.mergeAll(ObservabilityMiddleware, routes, ApiErrorMiddleware)

export const ApiFoundationLayer = apiPipeline(ApiRoutes)

/** The execution layer factory: one writer + one in-process backend over one
 *  event store and engine. Production uses the SQL store + the per-run engine
 *  router (mock or OMP by `runs.engine`); tests swap either. */
export const executionLive = <RE, RA, RW = never>(options: {
  readonly events: Layer.Layer<RunEventsRepository, never, RE>
  readonly engine: Layer.Layer<EngineAdapter, never, RA>
  /** The graph scheduler (T5.5c); omitted by tests that only exercise prompt runs. */
  readonly workflow?: Layer.Layer<WorkflowExecutor, never, RW> | undefined
}) => {
  const base = Layer.mergeAll(options.events, options.engine, ExecutionIds.layer)
  const writer = RunStatusWriter.layer.pipe(Layer.provideMerge(base))

  const workflowLayer = options.workflow ?? WorkflowExecutor.disabledLayer

  const workflow = workflowLayer.pipe(Layer.provide(writer))

  const runtime = Layer.mergeAll(writer, workflow)

  return InProcessExecutionBackendLive.pipe(Layer.provideMerge(runtime))
}

export const ExecutionLive = executionLive({
  events: RunEventsRepository.layer,
  engine: EngineRouterLive,
  workflow: WorkflowExecutor.layer,
})

const dispatcherOptions = {
  dispatcherId: "worca-server",
  lease: Duration.seconds(30),
  maxAttempts: 3,
  retryDelay: Duration.seconds(2),
  pollInterval: Duration.seconds(1),
}

/** Outbox runtime: SQL command store, dispatcher and startup recovery. */
const OutboxLive = Layer.mergeAll(
  RunCommandDispatcher.layer(dispatcherOptions),
  ExecutionRecovery.layer({ staleAfter: Duration.minutes(2) }),
  ExecutionIds.layer,
).pipe(Layer.provideMerge(RunCommandsSqlLive))

/** Startup: recover crash leftovers, then keep the dispatcher daemon alive. */
const StartupLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const recovery = yield* ExecutionRecovery
    const dispatcher = yield* RunCommandDispatcher
    const worktrees = yield* WorktreeService

    yield* recovery.runOnce
    yield* worktrees.sweep
    yield* dispatcher.start
  }),
)

export const ServerLive = (options: { readonly port: number; readonly pgliteDataDir?: string }) =>
  HttpRouter.serve(
    Layer.mergeAll(ApiFoundationLayer, DocsRoute, GuardrailsEnvWarning, StartupLive),
  ).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { port: options.port })),
    Layer.provide(OutboxLive),
    Layer.provide(ExecutionLive),
    Layer.provide(OmpPreflight.layer()),
    Layer.provide(GuardrailModesLive),
    Layer.provide(WorktreeService.layer()),
    Layer.provide(RunsRepository.layer),
    Layer.provide(StepsRepository.layer),
    Layer.provide(ArtifactsRepository.layer),
    Layer.provide(ArtifactStore.layer()),
    Layer.provide(ProjectsRepository.layer),
    Layer.provide(WorkflowsRepository.layer),
    Layer.provide(WorkflowsCasRepository.layer),
    Layer.provide(agentRegistryLayer),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(
      options.pgliteDataDir === undefined
        ? DbLive()
        : DbLive({ pgliteDataDir: options.pgliteDataDir }),
    ),
  )
