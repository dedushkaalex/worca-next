import { NodeHttpServer } from "@effect/platform-node"
import { DbLive, RunEventsRepository, RunsRepository } from "@worca-next/db"
import { MockEngineLive, type EngineAdapter } from "@worca-next/engines"
import { ExecutionIds, InProcessExecutionBackendLive, RunStatusWriter } from "@worca-next/execution"
import { Layer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { createServer } from "node:http"
import { ApiErrorMiddleware } from "./api/errors.ts"
import { ObservabilityMiddleware } from "./api/observability.ts"
import { Api } from "./api/index.ts"
import { RunsHandlers, SystemHandlers } from "./handlers.ts"
import { InstanceIdentityLive } from "./identity.ts"

export const ApiRoutes = HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
  Layer.provide([SystemHandlers, RunsHandlers]),
)

export const DocsRoute = HttpApiScalar.layer(Api, { path: "/docs" })

/** The one API pipeline order: observability wraps the error middleware wraps
 *  the routes. Global middleware apply in reverse registration order, so this
 *  list is the single source of order for the production app and every test. */
export const apiPipeline = <A, E, R>(routes: Layer.Layer<A, E, R>) =>
  Layer.mergeAll(ObservabilityMiddleware, routes, ApiErrorMiddleware)

export const ApiFoundationLayer = apiPipeline(ApiRoutes)

/** Execution composition: one writer + one in-process backend over the shared
 *  repositories, with the mock engine as the M1 adapter. */
/** The execution layer factory: the writer+backend graph over one event store
 *  and engine. Production uses the SQL store + mock engine; tests swap either. */
export const executionLive = <RE, RE2>(options: {
  readonly events: Layer.Layer<RunEventsRepository, never, RE>
  readonly engine: Layer.Layer<EngineAdapter, never, RE2>
}) => {
  const base = Layer.mergeAll(options.events, options.engine, ExecutionIds.layer)
  const writer = RunStatusWriter.layer.pipe(Layer.provideMerge(base))

  return InProcessExecutionBackendLive.pipe(Layer.provideMerge(writer))
}

export const ExecutionLive = executionLive({
  events: RunEventsRepository.layer,
  engine: MockEngineLive,
})

export const ServerLive = (options: { readonly port: number; readonly pgliteDataDir?: string }) =>
  HttpRouter.serve(Layer.mergeAll(ApiFoundationLayer, DocsRoute)).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { port: options.port })),
    Layer.provide(ExecutionLive),
    Layer.provide(RunsRepository.layer),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(
      options.pgliteDataDir === undefined
        ? DbLive()
        : DbLive({ pgliteDataDir: options.pgliteDataDir }),
    ),
  )
