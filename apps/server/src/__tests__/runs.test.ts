import { EngineError, RunIdSchema, RunNotFound, type ApiErrorBody } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { toApiError } from "../api/errors.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import { OmpPreflight } from "../omp-preflight-service.ts"
import {
  errorLogs,
  executionTestLayer,
  preflightTestLayer,
  decodeEnvelope,
  decodeRun,
  decodeRuns,
  getJson,
  jsonOf,
  postJson,
  releaseApp,
  requestLogs,
  runsLoggingTestApp,
  runsTestApp,
  type CapturedLog,
  type RawRun,
  guardrailTestLayer,
} from "./support.ts"

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provide(executionTestLayer()),
  Layer.provide(guardrailTestLayer),
  Layer.provide(preflightTestLayer()),
  Layer.provide(RunsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

const DOCTOR_RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

const scopedApp = Effect.scoped(Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp))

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

const sortedStrings = (values: ReadonlyArray<string>): string[] =>
  [...values].toSorted((left, right) => (left < right ? -1 : left > right ? 1 : 0))

const promptsOf = (runs: ReadonlyArray<{ readonly prompt: string }>): string[] =>
  runs.map((run) => run.prompt)

layer(TestLayer)("runs endpoints", (test) => {
  test.effect("creates a mock run, answers 201/waiting and executes it to done", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* createRun(app.handler, { prompt: "Ship it", mock: true })

      assert.strictEqual(response.status, 201)
      assert.isNotNull(response.headers.get("x-request-id"))

      const created = yield* jsonOf(response, decodeRun)

      assert.strictEqual(created.prompt, "Ship it")
      assert.strictEqual(created.status, "waiting")

      const finished = yield* pollTerminal(app.handler, created.id)

      assert.strictEqual(finished.status, "done")
      assert.isDefined(finished.startedAt)
      assert.isDefined(finished.finishedAt)
    }),
  )

  test.effect("creates a non-mock run through the router and executes it to done", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* createRun(app.handler, { prompt: "Real run" })

      assert.strictEqual(response.status, 201)

      const created = yield* jsonOf(response, decodeRun)

      const finished = yield* pollTerminal(app.handler, created.id)

      assert.strictEqual(finished.status, "done")

      const explicit = yield* createRun(app.handler, { prompt: "Real run 2", mock: false })

      assert.strictEqual(explicit.status, 201)

      const listed = yield* jsonOf(yield* getJson(app.handler, "/api/runs"), decodeRuns)

      assert.strictEqual(listed.length, 2)
    }),
  )

  test.effect("returns a typed 422 with the doctor hint when OMP is unavailable", () =>
    Effect.gen(function* () {
      const entries: CapturedLog[] = []
      const failing = OmpPreflight.layerOf(
        Effect.fail(
          new EngineError({
            runId: DOCTOR_RUN_ID,
            reason: "spawn-failed",
            message: "cannot run 'omp' (ENOENT). Install oh-my-pi and put omp on PATH",
          }),
        ),
      )
      const app = yield* loggingApp(entries, failing)
      const response = yield* createRun(app.handler, { prompt: "Real run" })

      assert.strictEqual(response.status, 422)
      assert.deepStrictEqual(yield* envelopeOf(response), {
        error: "unprocessable",
        message:
          "OMP engine unavailable: cannot run 'omp' (ENOENT). Install oh-my-pi and put omp on PATH",
        code: "UNPROCESSABLE",
      })
      assert.strictEqual(requestLogs(entries).length, 1)
      assert.strictEqual(errorLogs(entries).length, 1)
      assert.strictEqual(errorLogs(entries)[0]?.annotations.errorCode, "UNPROCESSABLE")
      assert.deepStrictEqual(
        yield* jsonOf(yield* getJson(app.handler, "/api/runs"), decodeRuns),
        [],
      )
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

  test.effect("lists mock runs with their full DTO payload", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp

      for (const prompt of ["first", "second"]) {
        yield* createRun(app.handler, { prompt, mock: true })
      }

      const listed = yield* jsonOf(yield* getJson(app.handler, "/api/runs"), decodeRuns)

      assert.strictEqual(listed.length, 2)
      assert.deepStrictEqual(sortedStrings(promptsOf(listed)), ["first", "second"])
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
})
