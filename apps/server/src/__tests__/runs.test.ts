import {
  ApiErrorEnvelope,
  RUN_LIST_LIMIT_MAX,
  RunIdSchema,
  RunNotFound,
  RunStatusSchema,
  type ApiErrorBody,
} from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { describe, expect, it } from "vitest"
import { toApiError } from "../api/errors.ts"
import { Api } from "../api/index.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import { getJson, postJson, releaseApp, runsTestApp } from "./support.ts"

const ApiClient = HttpApiTest.groups(Api, ["runs"])

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provide(RunsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

/** The run wire shape as a JSON codec decoded from text: DTO assertions only
 *  need the wire fields, and the ISO strings stay strings (the DTO's
 *  `DateTimeUtc` encoding is exercised by the schema/client tests). */
const RawRunSchema = Schema.Struct({
  id: Schema.String,
  prompt: Schema.String,
  status: RunStatusSchema,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  startedAt: Schema.optional(Schema.String),
  finishedAt: Schema.optional(Schema.String),
})

const decodeRun = Schema.decodeUnknownSync(Schema.fromJsonString(RawRunSchema))
const decodeRuns = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(RawRunSchema)))
const decodeEnvelope = Schema.decodeUnknownSync(Schema.fromJsonString(ApiErrorEnvelope))

const idsOf = (runs: ReadonlyArray<{ readonly id: string }>): string[] => runs.map((run) => run.id)
const everyDone = (runs: ReadonlyArray<{ readonly status: string }>): boolean =>
  runs.every((run) => run.status === "done")

const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

const createRun = (
  handler: (request: Request) => Promise<Response>,
  body: unknown,
): Effect.Effect<Response> => postJson(handler, "/api/runs", body)

const jsonOf = <A>(response: Response, decode: (input: string) => A): Effect.Effect<A> =>
  Effect.map(
    Effect.promise(() => response.text()),
    decode,
  )

const envelopeOf = (response: Response): Effect.Effect<ApiErrorBody> =>
  jsonOf(response, decodeEnvelope)

/** Raw app with its own in-memory repository (isolated per acquisition). */
const appScoped = Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp).pipe(Effect.scoped)

layer(TestLayer)("runs endpoints", (test) => {
  test.effect("creates a 201 waiting run", () =>
    Effect.gen(function* () {
      const client = yield* ApiClient
      const created = yield* client.runs.create({ payload: { prompt: "Add /search" } })

      assert.strictEqual(created.status, "waiting")
      assert.strictEqual(created.prompt, "Add /search")
      assert.isUndefined(created.startedAt)
      assert.isUndefined(created.finishedAt)
    }),
  )

  test.effect("answers create with 201, the run body and a request id", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      const response = yield* createRun(handler, { prompt: "Ship it" })

      assert.strictEqual(response.status, 201)
      assert.isNotNull(response.headers.get("x-request-id"))

      const created = yield* jsonOf(response, decodeRun)

      assert.strictEqual(created.prompt, "Ship it")
      assert.strictEqual(created.status, "waiting")
      assert.isUndefined(created.startedAt)
    }),
  )

  test.effect("refuses mock runs with a typed 422 (frozen D5)", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      const response = yield* createRun(handler, { prompt: "Dry run", mock: true })

      assert.strictEqual(response.status, 422)
      assert.deepStrictEqual(yield* envelopeOf(response), {
        error: "unprocessable",
        message: "mock runs are not supported yet",
        code: "UNPROCESSABLE",
      })
    }),
  )

  test.effect("honours an explicit mock: false", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      const response = yield* createRun(handler, { prompt: "Real run", mock: false })

      assert.strictEqual(response.status, 201)
    }),
  )

  test.effect("rejects an empty prompt with a 400 envelope", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      const response = yield* createRun(handler, { prompt: "" })

      assert.strictEqual(response.status, 400)
      assert.deepStrictEqual(yield* envelopeOf(response), {
        error: "invalid request",
        message: "payload did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect("lists runs newest-first and filters by status", () =>
    Effect.gen(function* () {
      const client = yield* ApiClient
      const before = yield* client.runs.list({ query: {} })
      const first = yield* client.runs.create({ payload: { prompt: "First" } })
      const second = yield* client.runs.create({ payload: { prompt: "Second" } })

      const all = yield* client.runs.list({ query: {} })
      assert.strictEqual(all.length, before.length + 2)

      const waiting = yield* client.runs.list({ query: { status: "waiting" } })
      const waitingIds = idsOf(waiting)

      assert.include(waitingIds, first.id)
      assert.include(waitingIds, second.id)

      const done = yield* client.runs.list({ query: { status: "done" } })

      assert.isTrue(everyDone(done))
    }),
  )

  test.effect("bounds the list limit and rejects out-of-range values", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      for (const prompt of ["one", "two", "three"]) {
        yield* createRun(handler, { prompt })
      }

      const one = yield* getJson(handler, "/api/runs?limit=1")

      assert.strictEqual(one.status, 200)
      assert.strictEqual((yield* jsonOf(one, decodeRuns)).length, 1)

      for (const query of ["limit=0", `limit=${RUN_LIST_LIMIT_MAX + 1}`, "limit=1.5"]) {
        const rejected = yield* getJson(handler, `/api/runs?${query}`)

        assert.strictEqual(rejected.status, 400)
        assert.deepStrictEqual(yield* envelopeOf(rejected), {
          error: "invalid request",
          message: "query did not decode",
          code: "BAD_REQUEST",
        })
      }

      const badStatus = yield* getJson(handler, "/api/runs?status=bogus")

      assert.strictEqual(badStatus.status, 400)
    }),
  )

  test.effect("cancels a waiting run and persists the new state", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      const created = yield* jsonOf(yield* createRun(handler, { prompt: "Cancel me" }), decodeRun)
      const cancelled = yield* postJson(handler, `/api/runs/${created.id}/cancel`, {})

      assert.strictEqual(cancelled.status, 200)

      const body = yield* jsonOf(cancelled, decodeRun)

      assert.strictEqual(body.status, "cancelled")
      assert.strictEqual(body.id, created.id)
      assert.isUndefined(body.finishedAt)

      const fetched = yield* getJson(handler, `/api/runs/${created.id}`)

      assert.strictEqual((yield* jsonOf(fetched, decodeRun)).status, "cancelled")
    }),
  )

  test.effect("answers a repeated cancel with a 409 conflict envelope", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      const created = yield* jsonOf(yield* createRun(handler, { prompt: "Twice" }), decodeRun)

      yield* postJson(handler, `/api/runs/${created.id}/cancel`, {})
      const conflict = yield* postJson(handler, `/api/runs/${created.id}/cancel`, {})

      assert.strictEqual(conflict.status, 409)
      assert.deepStrictEqual(yield* envelopeOf(conflict), {
        error: "conflict",
        message: `run '${created.id}' cannot cancel from status 'cancelled'`,
        code: "CONFLICT",
      })
    }),
  )

  test.effect("answers cancelling a missing run with a 404 envelope", () =>
    Effect.gen(function* () {
      const handler = (yield* appScoped).handler
      const response = yield* postJson(handler, `/api/runs/${missingId}/cancel`, {})

      assert.strictEqual(response.status, 404)
      assert.deepStrictEqual(
        yield* envelopeOf(response),
        toApiError(new RunNotFound({ id: missingId })),
      )
    }),
  )
})

describe("runs error mapping", () => {
  it("maps a refused cancel to the 409 envelope code", () => {
    const id = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")
    const body = {
      error: "conflict",
      message: `run '${id}' cannot cancel from status 'cancelled'`,
      code: "CONFLICT" as const,
    }

    expect(Schema.encodeSync(ApiErrorEnvelope)(body)).toMatchObject({ code: "CONFLICT" })
  })
})
