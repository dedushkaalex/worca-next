import { Effect, Layer, Logger, Schema } from "effect"
import { HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { describe, expect, it } from "vitest"
import { ApiErrorMiddleware } from "../api/errors.ts"
import { ObservabilityMiddleware } from "../api/observability.ts"
import { REQUEST_ID_HEADER } from "../api/request-id.ts"
import {
  captureLogger,
  errorLogs,
  getJson,
  makeWebApp,
  releaseApp,
  requestLogs,
  type CapturedLog,
} from "./support.ts"

/** A throwaway API for the failure classes the runs routes cannot reach. */
class ProbeApi extends HttpApi.make("foundation-probe").add(
  HttpApiGroup.make("probe", { topLevel: true }).add(
    HttpApiEndpoint.get("params", "/probe/params/:id", {
      params: { id: Schema.Int },
      success: Schema.Int,
    }),
    HttpApiEndpoint.get("defect", "/probe/defect", { success: Schema.Int }),
  ),
) {}

const ProbeHandlers = HttpApiBuilder.group(ProbeApi, "probe", (handlers) =>
  Effect.succeed(
    handlers.handleAll({
      params: ({ params }) => Effect.succeed(params.id),
      defect: () => Effect.die(new Error("probe defect")),
    }),
  ),
)

const probeLoggingApp = (entries: CapturedLog[]) => {
  const loggerLayer = Logger.layer([captureLogger(entries)])
  const appLayer = Layer.mergeAll(
    ObservabilityMiddleware,
    HttpApiBuilder.layer(ProbeApi),
    ApiErrorMiddleware,
  ).pipe(
    Layer.provide(ProbeHandlers),
    Layer.provide(HttpServer.layerServices),
    Layer.provideMerge(loggerLayer),
  )

  return makeWebApp(appLayer, { logs: true })
}

describe("error middleware logging", () => {
  it("logs a classified decode failure with BAD_REQUEST and the access line", async () => {
    const entries: CapturedLog[] = []
    const app = probeLoggingApp(entries)

    try {
      const response = await Effect.runPromise(getJson(app.handler, "/probe/params/not-a-number"))
      const access = requestLogs(entries)
      const errors = errorLogs(entries)

      expect(response.status).toBe(400)
      expect(response.headers.get(REQUEST_ID_HEADER)).not.toBeNull()
      expect(access).toHaveLength(1)
      expect(access[0]?.annotations).toMatchObject({
        method: "GET",
        path: "/probe/params/not-a-number",
        status: 400,
      })
      expect(errors).toHaveLength(1)
      expect(errors[0]?.annotations).toMatchObject({
        status: 400,
        errorCode: "BAD_REQUEST",
      })
    } finally {
      await Effect.runPromise(releaseApp(app))
    }
  })

  it("answers a defect with the 500 envelope, header and INTERNAL log (no internals)", async () => {
    const entries: CapturedLog[] = []
    const app = probeLoggingApp(entries)

    try {
      const response = await Effect.runPromise(getJson(app.handler, "/probe/defect"))
      const body: unknown = await response.json()
      const access = requestLogs(entries)
      const errors = errorLogs(entries)

      expect(response.status).toBe(500)
      expect(body).toEqual({ error: "internal error", code: "INTERNAL" })
      expect(response.headers.get(REQUEST_ID_HEADER)).not.toBeNull()
      expect(access).toHaveLength(1)
      expect(access[0]?.annotations).toMatchObject({ status: 500 })
      expect(errors).toHaveLength(1)
      expect(errors[0]?.annotations).toMatchObject({ status: 500, errorCode: "INTERNAL" })
      expect(Object.keys(errors[0]?.annotations ?? {}).toSorted()).toEqual([
        "durationMs",
        "errorCode",
        "method",
        "path",
        "requestId",
        "status",
      ])
    } finally {
      await Effect.runPromise(releaseApp(app))
    }
  })
})
