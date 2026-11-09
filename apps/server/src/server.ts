import { NodeHttpServer } from "@effect/platform-node"
import {
  DbLive,
  ProjectsRepository,
  RunEventsRepository,
  RunsRepository,
  WorkflowsCasRepository,
  WorkflowsRepository,
} from "@worca-next/db"
import { MockEngineLive, OmpEngineLive, type EngineAdapter } from "@worca-next/engines"
import {
  engineRouterLive,
  ExecutionIds,
  InProcessExecutionBackendLive,
  RunStatusWriter,
} from "@worca-next/execution"
import { Layer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { createServer } from "node:http"
import { ApiErrorMiddleware } from "./api/errors.ts"
import { ObservabilityMiddleware } from "./api/observability.ts"
import { Api } from "./api/index.ts"
import { ProjectsHandlers, RunsHandlers, SystemHandlers, WorkflowsHandlers } from "./handlers.ts"
import { InstanceIdentityLive } from "./identity.ts"
import { OmpPreflight } from "./omp-preflight-service.ts"
import { guardrailsFor, ompConfigForRun } from "./omp-run-config.ts"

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
export const executionLive = <RE, RA>(options: {
  readonly events: Layer.Layer<RunEventsRepository, never, RE>
  readonly engine: Layer.Layer<EngineAdapter, never, RA>
}) => {
  const base = Layer.mergeAll(options.events, options.engine, ExecutionIds.layer)
  const writer = RunStatusWriter.layer.pipe(Layer.provideMerge(base))

  return InProcessExecutionBackendLive.pipe(Layer.provideMerge(writer))
}

/** Per-run engine dispatch: `runs.engine` pins mock or the real OMP adapter. */
const EngineRouterLive = engineRouterLive({
  mock: MockEngineLive,
  omp: OmpEngineLive,
  ompConfig: (runId) =>
    ompConfigForRun(runId, process.env, {
      baseCwd: process.cwd(),
      guardrails: guardrailsFor(runId),
    }),
})

export const ExecutionLive = executionLive({
  events: RunEventsRepository.layer,
  engine: EngineRouterLive,
})

export const ServerLive = (options: { readonly port: number; readonly pgliteDataDir?: string }) =>
  HttpRouter.serve(Layer.mergeAll(ApiFoundationLayer, DocsRoute)).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { port: options.port })),
    Layer.provide(ExecutionLive),
    Layer.provide(OmpPreflight.layer()),
    Layer.provide(RunsRepository.layer),
    Layer.provide(ProjectsRepository.layer),
    Layer.provide(WorkflowsRepository.layer),
    Layer.provide(WorkflowsCasRepository.layer),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(
      options.pgliteDataDir === undefined
        ? DbLive()
        : DbLive({ pgliteDataDir: options.pgliteDataDir }),
    ),
  )
