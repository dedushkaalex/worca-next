import {
  ApiErrorEnvelope,
  RunIdSchema,
  RunNotFound,
  RunStatusSchema,
  type ApiErrorBody,
} from "@worca-next/contracts"
import { RunsRepository, UnexpectedSqlError } from "@worca-next/db"
import { Run, newRun, transitionRun } from "@worca-next/domain"
import { cancelRun } from "../application/runs.ts"
import { assert, layer } from "@effect/vitest"
import { Cause, DateTime, Effect, Exit, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { describe, expect, it } from "vitest"
import { staleRunWrite, toApiError, toTransitionError } from "../api/errors.ts"
import { storage } from "../application/storage-defects.ts"
import { Api } from "../api/index.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import {
  errorLogs,
  getJson,
  postJson,
  releaseApp,
  requestLogs,
  runsLoggingTestApp,
  runsTestApp,
  type CapturedLog,
} from "./support.ts"

const ApiClient = HttpApiTest.groups(Api, ["runs"])

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provideMerge(RunsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

/** The run wire shape decoded from response text: the ISO strings stay strings
 *  (the DTO's `DateTimeUtc` codec is exercised by the client tests). */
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

const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

const scopedApp = Effect.scoped(Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp))

/** A seeded repository layer, so ordering can be fixed (the live clock cannot
 *  produce distinct created_at values inside one test). */
const seededRepository = (runs: ReadonlyArray<Run>): Layer.Layer<RunsRepository> =>
  Layer.succeed(
    RunsRepository,
    RunsRepository.of({
      insert: () => Effect.void,
      findById: () => Effect.succeedNone,
      list: Effect.succeed(runs),
      update: () => Effect.succeed(false),
    }),
  )

const seededApp = (runs: ReadonlyArray<Run>) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() => runsTestApp(seededRepository(runs))),
      releaseApp,
    ),
  )

const seededRun = (id: string, createdAt: string): Run =>
  new Run({
    id: Schema.decodeSync(RunIdSchema)(id),
    prompt: "seeded",
    status: "waiting",
    createdAt: DateTime.makeUnsafe(createdAt),
    updatedAt: DateTime.makeUnsafe(createdAt),
  })

const loggingApp = (entries: CapturedLog[]) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() => runsLoggingTestApp(entries)),
      releaseApp,
    ),
  )

const jsonOf = <A>(response: Response, decode: (input: string) => A): Effect.Effect<A> =>
  Effect.map(
    Effect.promise(() => response.text()),
    decode,
  )

const envelopeOf = (response: Response): Effect.Effect<ApiErrorBody> =>
  jsonOf(response, decodeEnvelope)

const createRun = (
  handler: (request: Request) => Promise<Response>,
  body: unknown,
): Effect.Effect<Response> => postJson(handler, "/api/runs", body)

const idsOf = (runs: ReadonlyArray<{ readonly id: string }>): string[] => runs.map((run) => run.id)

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
      const app = yield* scopedApp
      const response = yield* createRun(app.handler, { prompt: "Ship it" })

      assert.strictEqual(response.status, 201)
      assert.isNotNull(response.headers.get("x-request-id"))

      const created = yield* jsonOf(response, decodeRun)

      assert.strictEqual(created.prompt, "Ship it")
      assert.strictEqual(created.status, "waiting")
      assert.isUndefined(created.startedAt)
    }),
  )

  test.effect("refuses mock runs with a typed 422, logs it, and creates nothing", () =>
    Effect.gen(function* () {
      const entries: CapturedLog[] = []
      const app = yield* loggingApp(entries)
      const response = yield* createRun(app.handler, { prompt: "Dry run", mock: true })

      assert.strictEqual(response.status, 422)
      assert.deepStrictEqual(yield* envelopeOf(response), {
        error: "unprocessable",
        message: "mock runs are not supported yet",
        code: "UNPROCESSABLE",
      })
      // Every non-2xx answers exactly one http.error, plus one access line.
      assert.strictEqual(requestLogs(entries).length, 1)
      assert.strictEqual(errorLogs(entries).length, 1)
      assert.strictEqual(errorLogs(entries)[0]?.annotations.errorCode, "UNPROCESSABLE")

      const list = yield* getJson(app.handler, "/api/runs")

      assert.deepStrictEqual(yield* jsonOf(list, decodeRuns), [])

      // An explicit mock: false is a normal request.
      const real = yield* createRun(app.handler, { prompt: "Real run", mock: false })

      assert.strictEqual(real.status, 201)
    }),
  )

  test.effect("rejects an empty prompt with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* createRun(app.handler, { prompt: "" })

      assert.strictEqual(response.status, 400)
      assert.deepStrictEqual(yield* envelopeOf(response), {
        error: "invalid request",
        message: "payload did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect("orders by created_at DESC before the id tie-break", () =>
    Effect.gen(function* () {
      // Ids are chosen so id-only ordering would give the reverse of created_at.
      const runs = [
        seededRun("00000000-0000-4000-8000-000000000001", "2040-01-01T00:02:00.000Z"),
        seededRun("00000000-0000-4000-8000-000000000002", "2040-01-01T00:01:00.000Z"),
        seededRun("00000000-0000-4000-8000-000000000003", "2040-01-01T00:00:00.000Z"),
      ]
      const app = yield* seededApp(runs)
      const listed = yield* jsonOf(yield* getJson(app.handler, "/api/runs"), decodeRuns)

      assert.deepStrictEqual(idsOf(listed), idsOf(runs))
    }),
  )

  test.effect("answers an unknown run with a 404 envelope", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* getJson(app.handler, `/api/runs/${missingId}`)

      assert.strictEqual(response.status, 404)
      assert.deepStrictEqual(
        yield* envelopeOf(response),
        toApiError(new RunNotFound({ id: missingId })),
      )
    }),
  )

  test.effect("cancels a waiting run and persists the new state", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const created = yield* jsonOf(
        yield* createRun(app.handler, { prompt: "Cancel me" }),
        decodeRun,
      )
      const cancelled = yield* postJson(app.handler, `/api/runs/${created.id}/cancel`, {})

      assert.strictEqual(cancelled.status, 200)

      const body = yield* jsonOf(cancelled, decodeRun)

      assert.strictEqual(body.status, "cancelled")
      assert.strictEqual(body.id, created.id)
      assert.isUndefined(body.finishedAt)

      const fetched = yield* getJson(app.handler, `/api/runs/${created.id}`)

      assert.strictEqual((yield* jsonOf(fetched, decodeRun)).status, "cancelled")
    }),
  )

  test.effect("sets finishedAt when cancelling a started run", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const nowMillis = DateTime.toEpochMillis(yield* DateTime.now)
      const t0 = DateTime.makeUnsafe(nowMillis - 120_000)
      const t1 = DateTime.makeUnsafe(nowMillis - 60_000)
      const run = newRun("started", { now: t0 })

      yield* repository.insert(run)

      const started = yield* transitionRun(run, "start", t1)

      yield* repository.update(started, { status: run.status, updatedAt: run.updatedAt })

      const cancelled = yield* cancelRun(run.id)

      assert.strictEqual(cancelled.status, "cancelled")
      assert.isDefined(cancelled.startedAt)
      assert.isAtLeast(
        DateTime.toEpochMillis(cancelled.finishedAt ?? t0),
        DateTime.toEpochMillis(t1),
      )
    }),
  )

  test.effect("answers a repeated cancel with a 409 conflict envelope, logged once", () =>
    Effect.gen(function* () {
      const entries: CapturedLog[] = []
      const app = yield* loggingApp(entries)
      const created = yield* jsonOf(yield* createRun(app.handler, { prompt: "Twice" }), decodeRun)

      yield* postJson(app.handler, `/api/runs/${created.id}/cancel`, {})
      const conflict = yield* postJson(app.handler, `/api/runs/${created.id}/cancel`, {})

      assert.strictEqual(conflict.status, 409)
      assert.deepStrictEqual(yield* envelopeOf(conflict), {
        error: "conflict",
        message: `run '${created.id}' cannot cancel from status 'cancelled'`,
        code: "CONFLICT",
      })
      assert.strictEqual(errorLogs(entries).length, 1)
    }),
  )

  test.effect("answers cancelling a missing run with a 404 envelope, logged once", () =>
    Effect.gen(function* () {
      const entries: CapturedLog[] = []
      const app = yield* loggingApp(entries)
      const response = yield* postJson(app.handler, `/api/runs/${missingId}/cancel`, {})

      assert.strictEqual(response.status, 404)
      assert.strictEqual(errorLogs(entries).length, 1)
      assert.deepStrictEqual(
        yield* envelopeOf(response),
        toApiError(new RunNotFound({ id: missingId })),
      )
    }),
  )

  test.effect("accepts a cancel whose expected state is still current (CAS)", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const t0 = DateTime.makeUnsafe("2033-02-01T00:00:00.000Z")
      const t1 = DateTime.makeUnsafe("2033-02-01T00:01:00.000Z")
      const run = newRun("cas", { now: t0 })
      const cancelled = yield* transitionRun(run, "cancel", t1)

      yield* repository.insert(run)

      assert.isTrue(
        yield* repository.update(cancelled, { status: run.status, updatedAt: run.updatedAt }),
      )
      // The same expected version is now stale: a second writer loses.
      assert.isFalse(
        yield* repository.update(cancelled, { status: run.status, updatedAt: run.updatedAt }),
      )

      // A run id that was never stored is also a failed compare-and-set.
      const orphan = new Run({
        id: missingId,
        prompt: run.prompt,
        status: run.status,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      })

      assert.isFalse(
        yield* repository.update(orphan, { status: orphan.status, updatedAt: run.updatedAt }),
      )
    }),
  )
})

describe("runs error mapping", () => {
  it("maps storage failures to defects (500 path)", () => {
    const storageEffect = storage(Effect.fail(new UnexpectedSqlError({ message: "boom" })))
    const exit = Effect.runSyncExit(storageEffect)

    expect(Exit.isFailure(exit)).toBe(true)
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
  })

  const id = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

  it("maps a forbidden transition and a stale write to 409 bodies", () => {
    expect(
      toTransitionError({ id, status: "cancelled", event: "cancel", reason: "forbidden" }),
    ).toEqual({
      error: "conflict",
      message: `run '${id}' cannot cancel from status 'cancelled'`,
      code: "CONFLICT",
    })
    expect(
      toTransitionError({ id, status: "waiting", event: "cancel", reason: "timestamp" }).message,
    ).toContain("backwards in time")
    expect(staleRunWrite(id)).toEqual({
      error: "conflict",
      message: `run '${id}' changed while the request was applied — retry`,
      code: "CONFLICT",
    })
  })
})
