import { NodeHttpServer } from "@effect/platform-node"
import { DbLive, RunsRepository } from "@worca-next/db"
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

export const ServerLive = (options: { readonly port: number; readonly pgliteDataDir?: string }) =>
  // Observability registers first: global middleware apply in reverse layer
  // order, so it wraps the error middleware and every route (headers + logs).
  HttpRouter.serve(
    Layer.mergeAll(ObservabilityMiddleware, ApiRoutes, DocsRoute, ApiErrorMiddleware),
  ).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { port: options.port })),
    Layer.provide(RunsRepository.layer),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(
      options.pgliteDataDir === undefined
        ? DbLive()
        : DbLive({ pgliteDataDir: options.pgliteDataDir }),
    ),
  )
