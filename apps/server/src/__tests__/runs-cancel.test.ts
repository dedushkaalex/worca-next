import { RunIdSchema, RunNotFound, type ApiErrorBody } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { mockEngineLive } from "@worca-next/engines"
import { Run } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Duration, Effect, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { staleRunWrite, toApiError } from "../api/errors.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import type { OmpPreflight } from "../omp-preflight-service.ts"
import {
  errorLogs,
  executionTestLayer,
  preflightTestLayer,
  decodeEnvelope,
  decodeRun,
  getJson,
  jsonOf,
  postJson,
  releaseApp,
  runsLoggingTestApp,
  runsTestApp,
  type CapturedLog,
  type RawRun,
  guardrailTestLayer,
} from "./support.ts"

const slowEngine = mockEngineLive({ stepDelay: Duration.millis(30) })

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provide(executionTestLayer()),
  Layer.provide(guardrailTestLayer),
  Layer.provide(preflightTestLayer()),
  Layer.provide(RunsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

const scopedSlowApp = Effect.scoped(
  Effect.acquireRelease(
    Effect.sync(() => runsTestApp(RunsRepository.layerMemory, slowEngine)),
    releaseApp,
  ),
)

/** A repository stub: every write loses, the run is always readable. */
const staleRepositoryLayer = (run: Run): Layer.Layer<RunsRepository> =>
  Layer.succeed(
    RunsRepository,
    RunsRepository.of({
      insert: () => Effect.void,
      insertExecution: () => Effect.void,
      findById: () => Effect.succeedSome(run),
      list: Effect.succeed([]),
      update: () => Effect.succeed(false),
      engineOf: () => Effect.succeedSome("mock"),
      listStaleActive: () => Effect.succeed([]),
    }),
  )

const staleApp = (entries: CapturedLog[], run: Run) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() => runsLoggingTestApp(entries, staleRepositoryLayer(run))),
      releaseApp,
    ),
  )

const loggingApp = (
  entries: CapturedLog[],
  preflight: Layer.Layer<OmpPreflight> = preflightTestLayer(),
) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() => runsLoggingTestApp(entries, RunsRepository.layerMemory, { preflight })),
      releaseApp,
    ),
  )

const envelopeOf = (response: Response): Effect.Effect<ApiErrorBody> =>
  jsonOf(response, decodeEnvelope)

const createRun = (
  handler: (request: Request) => Promise<Response>,
  body: unknown,
): Effect.Effect<Response> => postJson(handler, "/api/runs", body)

/** Poll one run (bounded, real-time) until `done`; the mock session is a
 *  background fiber the API can only observe. */
const pollTerminal = (
  handler: (request: Request) => Promise<Response>,
  id: string,
): Effect.Effect<RawRun> => pollUntil(handler, id, (run) => isTerminal(run.status))

const isTerminal = (status: string): boolean =>
  status === "done" || status === "failed" || status === "cancelled"

const isLive = (run: RawRun): boolean => run.status === "starting" || run.status === "working"

const pollUntil = (
  handler: (request: Request) => Promise<Response>,
  id: string,
  predicate: (run: RawRun) => boolean,
): Effect.Effect<RawRun> => {
  const attempt = (remaining: number): Effect.Effect<RawRun> =>
    Effect.gen(function* () {
      if (remaining <= 0) {
        return yield* Effect.die("run did not reach the awaited state")
      }

      const response = yield* getJson(handler, `/api/runs/${id}`)
      const body = yield* jsonOf(response, decodeRun)

      if (predicate(body)) {
        return body
      }

      yield* Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, 10)
          }),
      )

      return yield* attempt(remaining - 1)
    })

  return attempt(300)
}

layer(TestLayer)("runs control", (test) => {
  test.effect("cancels a running mock run and persists the new state", () =>
    Effect.gen(function* () {
      const app = yield* scopedSlowApp
      const created = yield* jsonOf(
        yield* createRun(app.handler, { prompt: "Cancel me", mock: true }),
        decodeRun,
      )
      // The poll proves the run left `waiting` (the slow engine started it).
      yield* pollUntil(app.handler, created.id, isLive)

      const cancelled = yield* postJson(app.handler, `/api/runs/${created.id}/cancel`, {})

      assert.strictEqual(cancelled.status, 200)

      const body = yield* jsonOf(cancelled, decodeRun)

      assert.strictEqual(body.status, "cancelled")
      assert.strictEqual(body.id, created.id)

      const fetched = yield* getJson(app.handler, `/api/runs/${created.id}`)

      assert.strictEqual((yield* jsonOf(fetched, decodeRun)).status, "cancelled")
    }),
  )

  test.effect(
    "answers a cancel of an already-finished run with a 409 conflict envelope, logged once",
    () =>
      Effect.gen(function* () {
        const entries: CapturedLog[] = []
        const app = yield* loggingApp(entries)
        const created = yield* jsonOf(
          yield* createRun(app.handler, { prompt: "Twice", mock: true }),
          decodeRun,
        )

        // Default engine is instant: wait for the run to finish, then cancel it.
        yield* pollTerminal(app.handler, created.id)

        const conflict = yield* postJson(app.handler, `/api/runs/${created.id}/cancel`, {})

        assert.strictEqual(conflict.status, 409)
        assert.deepStrictEqual(yield* envelopeOf(conflict), {
          error: "conflict",
          message: `run '${created.id}' cannot cancel from status 'done'`,
          code: "CONFLICT",
        })
        assert.strictEqual(errorLogs(entries).length, 1)
      }),
  )

  test.effect("maps a lost compare-and-set to the 409 retry envelope", () =>
    Effect.gen(function* () {
      const entries: CapturedLog[] = []
      const at = DateTime.makeUnsafe(DateTime.toEpochMillis(yield* DateTime.now) - 60_000)
      const run = new Run({
        id: missingId,
        prompt: "stale",
        status: "waiting",
        createdAt: at,
        updatedAt: at,
      })
      const app = yield* staleApp(entries, run)
      const response = yield* postJson(app.handler, `/api/runs/${missingId}/cancel`, {})

      assert.strictEqual(response.status, 409)
      assert.deepStrictEqual(yield* envelopeOf(response), staleRunWrite(missingId))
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
})
