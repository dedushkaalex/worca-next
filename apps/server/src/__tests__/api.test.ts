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
import { HttpApiTest } from "effect/http-api"
import { describe, expect, it } from "vitest"
import {
  ApiErrorMiddleware,
  BadRequestEnvelope,
  ConflictEnvelope,
  ForbiddenEnvelope,
  NotFoundEnvelope,
  conflict,
  forbidden,
  invalidRequest,
  notFound,
  toApiError,
} from "../api/errors.ts"
import { Api } from "../api/index.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"
import { ApiRoutes } from "../server.ts"

const ApiClient = HttpApiTest.groups(Api, ["system", "runs"])

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provide(RunsRepository.layerMemory),
)

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(ApiErrorEnvelope))

const releaseApp = (app: ReturnType<typeof makeApp>): Effect.Effect<void> =>
  Effect.promise(app.dispose)

const runId = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

const makeApp = () =>
  HttpRouter.toWebHandler(
    Layer.mergeAll(ApiRoutes, ApiErrorMiddleware).pipe(
      Layer.provide(RunsRepository.layerMemory),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  )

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
      assert.strictEqual(created.status, "queued")

      const fetched = yield* client.runs.getById({ params: { id: created.id } })
      assert.strictEqual(fetched.prompt, "Add /search")

      const missing = yield* Effect.flip(client.runs.getById({ params: { id: missingId } }))
      assert.isTrue("code" in missing && missing.code === "NOT_FOUND")
      assert.isTrue("error" in missing && missing.error === "not found")

      const all = yield* client.runs.list()
      assert.strictEqual(all.length, 1)
    })
  })

  test.effect("answers an undecodable body with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(makeApp), releaseApp)
      const response = yield* postRaw(app.handler, "/api/runs", "{not json")

      assert.strictEqual(response.status, 400)
      assert.deepStrictEqual(yield* bodyOf(response), {
        error: "invalid request",
        message: "payload did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect("answers a missing run with a 404 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(makeApp), releaseApp)
      const response = yield* getJson(app.handler, `/api/runs/${runId}`)

      assert.strictEqual(response.status, 404)
      assert.deepStrictEqual(yield* bodyOf(response), {
        error: "not found",
        message: `run '${runId}' not found`,
        code: "NOT_FOUND",
      })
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

  it("builds the 400/403/404/409 bodies with stable codes", () => {
    expect(invalidRequest("payload did not decode")).toEqual({
      error: "invalid request",
      message: "payload did not decode",
      code: "BAD_REQUEST",
    })
    expect(forbidden("no token")).toEqual({
      error: "forbidden",
      message: "no token",
      code: "FORBIDDEN",
    })
    expect(notFound("no run")).toEqual({
      error: "not found",
      message: "no run",
      code: "NOT_FOUND",
    })
    expect(conflict("already running")).toEqual({
      error: "conflict",
      message: "already running",
      code: "CONFLICT",
    })
  })

  it("encodes every documented body through its status-annotated schema", () => {
    const cases = [
      [BadRequestEnvelope, invalidRequest("bad")],
      [ForbiddenEnvelope, forbidden("no token")],
      [NotFoundEnvelope, notFound("no run")],
      [ConflictEnvelope, conflict("already running")],
    ] as const

    expect(cases.map(([schema, body]) => Schema.encodeSync(schema)(body))).toEqual([
      { error: "invalid request", message: "bad", code: "BAD_REQUEST" },
      { error: "forbidden", message: "no token", code: "FORBIDDEN" },
      { error: "not found", message: "no run", code: "NOT_FOUND" },
      { error: "conflict", message: "already running", code: "CONFLICT" },
    ])
  })
})
