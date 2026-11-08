import {
  ApiErrorEnvelope,
  RunIdSchema,
  RunNotFound,
  type ApiErrorBody,
} from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiTest,
} from "effect/http-api"
import { describe, expect, it } from "vitest"
import { ApiErrorMiddleware, NotFoundEnvelope, invalidRequest, toApiError } from "../api/errors.ts"
import { ObservabilityMiddleware } from "../api/observability.ts"
import { Api } from "../api/index.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import { ApiRoutes } from "../server.ts"

const ApiClient = HttpApiTest.groups(Api, ["system", "runs"])

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provide(RunsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(ApiErrorEnvelope))

const runId = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

/** A throwaway API for the failure classes the runs routes cannot reach yet. */
class ProbeApi extends HttpApi.make("probe").add(
  HttpApiGroup.make("probe", { topLevel: true }).add(
    HttpApiEndpoint.get("params", "/probe/params/:id", {
      params: { id: Schema.Int },
      success: Schema.Int,
    }),
    HttpApiEndpoint.get("query", "/probe/query", {
      query: { limit: Schema.Int },
      success: Schema.Int,
    }),
    HttpApiEndpoint.get("defect", "/probe/defect", { success: Schema.Int }),
    HttpApiEndpoint.get("encode", "/probe/encode", { success: Schema.NonEmptyString }),
  ),
) {}

const ProbeHandlers = HttpApiBuilder.group(ProbeApi, "probe", (handlers) =>
  Effect.succeed(
    handlers.handleAll({
      params: ({ params }) => Effect.succeed(params.id),
      query: ({ query }) => Effect.succeed(query.limit),
      defect: () => Effect.die(new Error("probe defect")),
      encode: () => Effect.succeed(""),
    }),
  ),
)

/** The API routes plus the one error middleware, exercised in-process through the
 *  router's web handler: same routing/encoding pipeline as ServerLive, no port.
 *  ServerLive itself starts PGlite migrations and listens on a socket, so the
 *  pipeline is composed the same way (`ApiRoutes` + `ApiErrorMiddleware`) here. */
const makeWebApp = (appLayer: Layer.Layer<never, never, HttpRouter.HttpRouter>) =>
  HttpRouter.toWebHandler(appLayer, { disableLogger: true })

const runsApp = () =>
  makeWebApp(
    Layer.mergeAll(ObservabilityMiddleware, ApiRoutes, ApiErrorMiddleware).pipe(
      Layer.provide(RunsRepository.layerMemory),
      Layer.provide(InstanceIdentityLive),
      Layer.provide(HttpServer.layerServices),
    ),
  )

const probeApp = () =>
  makeWebApp(
    Layer.mergeAll(
      ObservabilityMiddleware,
      HttpApiBuilder.layer(ProbeApi),
      ApiErrorMiddleware,
    ).pipe(Layer.provide(ProbeHandlers), Layer.provide(HttpServer.layerServices)),
  )

const releaseApp = (app: { readonly dispose: () => Promise<void> }): Effect.Effect<void> =>
  Effect.promise(app.dispose)

const getJson = (
  handler: (request: Request) => Promise<Response>,
  path: string,
): Effect.Effect<Response> => Effect.promise(() => handler(new Request(`http://localhost${path}`)))

const postRaw = (
  handler: (request: Request) => Promise<Response>,
  path: string,
  body: string,
): Effect.Effect<Response> =>
  Effect.promise(() =>
    handler(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    ),
  )

const bodyOf = (response: Response): Effect.Effect<ApiErrorBody> =>
  Effect.map(
    Effect.promise(() => response.text()),
    decodeBody,
  )

const expectEnvelope = (
  response: Response,
  status: number,
  body: ApiErrorBody,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    assert.strictEqual(response.status, status)
    assert.deepStrictEqual(yield* bodyOf(response), body)
  })

layer(TestLayer)("worca-next API", (test) => {
  test.effect("answers the health endpoint", () =>
    Effect.gen(function* () {
      const client = yield* ApiClient
      const health = yield* client.health()
      assert.strictEqual(health.service, "worca-next")
    }),
  )

  test.effect("creates a run and reads it back", () => {
    const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

    return Effect.gen(function* () {
      const client = yield* ApiClient
      const created = yield* client.runs.create({ payload: { prompt: "Add /search" } })
      assert.strictEqual(created.status, "waiting")

      const fetched = yield* client.runs.getById({ params: { id: created.id } })
      assert.strictEqual(fetched.prompt, "Add /search")
      assert.strictEqual(fetched.status, created.status)

      const missing = yield* Effect.flip(client.runs.getById({ params: { id: missingId } }))
      assert.isTrue("code" in missing && missing.code === "NOT_FOUND")
      assert.isTrue("error" in missing && missing.error === "not found")

      const all = yield* client.runs.list()
      assert.strictEqual(all.length, 1)
      assert.strictEqual(all[0]?.status, created.status)
    })
  })

  test.effect("answers an undecodable body with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(runsApp), releaseApp)
      const response = yield* postRaw(app.handler, "/api/runs", "{not json")

      yield* expectEnvelope(response, 400, {
        error: "invalid request",
        message: "payload did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect("answers a missing run with a 404 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(runsApp), releaseApp)
      const response = yield* getJson(app.handler, `/api/runs/${runId}`)

      yield* expectEnvelope(response, 404, {
        error: "not found",
        message: `run '${runId}' not found`,
        code: "NOT_FOUND",
      })
    }),
  )

  test.effect("answers an unknown route with a 404 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(runsApp), releaseApp)
      const response = yield* getJson(app.handler, "/api/no-such-route")

      yield* expectEnvelope(response, 404, { error: "not found", code: "NOT_FOUND" })
    }),
  )

  test.effect("answers a bad path param with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(probeApp), releaseApp)
      const response = yield* getJson(app.handler, "/probe/params/not-a-number")

      yield* expectEnvelope(response, 400, {
        error: "invalid request",
        message: "params did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect("answers a bad query value with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(probeApp), releaseApp)
      const response = yield* getJson(app.handler, "/probe/query?limit=not-a-number")

      yield* expectEnvelope(response, 400, {
        error: "invalid request",
        message: "query did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect(
    "answers an unexpected defect and a response encode failure with a 500 envelope",
    () =>
      Effect.gen(function* () {
        const app = yield* Effect.acquireRelease(Effect.sync(probeApp), releaseApp)
        const defect = yield* getJson(app.handler, "/probe/defect")
        const encodeFailure = yield* getJson(app.handler, "/probe/encode")
        const internal: ApiErrorBody = { error: "internal error", code: "INTERNAL" }

        yield* expectEnvelope(defect, 500, internal)
        yield* expectEnvelope(encodeFailure, 500, internal)
        // The error middleware answers defects itself, so observability still
        // sets the correlation header on a 500.
        assert.isNotNull(defect.headers.get("x-request-id"))
      }),
  )
})

describe("api error mapping", () => {
  it("maps a domain RunNotFound to the 404 envelope", () => {
    expect(toApiError(new RunNotFound({ id: runId }))).toEqual({
      error: "not found",
      message: `run '${runId}' not found`,
      code: "NOT_FOUND",
    })
  })

  it("builds the shared 400 body from a decode slot", () => {
    expect(invalidRequest("payload did not decode")).toEqual({
      error: "invalid request",
      message: "payload did not decode",
      code: "BAD_REQUEST",
    })
  })

  it("declares the runs 404 error as the contract envelope", () => {
    const body = toApiError(new RunNotFound({ id: runId }))

    expect(Schema.encodeSync(NotFoundEnvelope)(body)).toEqual({
      error: "not found",
      message: `run '${runId}' not found`,
      code: "NOT_FOUND",
    })
  })
})
