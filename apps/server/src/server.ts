import { NodeHttpServer } from "@effect/platform-node"
import { DbLive, RunsRepository } from "@worca-next/db"
import { Layer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { createServer } from "node:http"
import { Api } from "./api/index.ts"
import { RunsHandlers, SystemHandlers } from "./handlers.ts"

export const ApiRoutes = HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
  Layer.provide([SystemHandlers, RunsHandlers]),
)

export const DocsRoute = HttpApiScalar.layer(Api, { path: "/docs" })

export const ServerLive = (options: { readonly port: number; readonly pgliteDataDir?: string }) =>
  HttpRouter.serve(Layer.mergeAll(ApiRoutes, DocsRoute)).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { port: options.port })),
    Layer.provide(RunsRepository.layer),
    Layer.provide(
      options.pgliteDataDir === undefined
        ? DbLive()
        : DbLive({ pgliteDataDir: options.pgliteDataDir }),
    ),
  )
