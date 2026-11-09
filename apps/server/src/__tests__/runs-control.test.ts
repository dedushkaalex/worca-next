import { RunIdSchema, RunNotFound } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { mockEngineLive } from "@worca-next/engines"
import { assert, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { toApiError } from "../api/errors.ts"
import {
  decodeEnvelope,
  decodeRun,
  getJson,
  jsonOf,
  postJson,
  releaseApp,
  runsTestApp,
  type RawRun,
} from "./support.ts"

const slowEngine = mockEngineLive({ stepDelay: Duration.millis(40) })

const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

const scopedApp = Effect.scoped(Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp))

const scopedSlowApp = Effect.scoped(
  Effect.acquireRelease(
    Effect.sync(() => runsTestApp(RunsRepository.layerMemory, slowEngine)),
    releaseApp,
  ),
)

const isLive = (run: RawRun): boolean => run.status === "starting" || run.status === "working"

const isDone = (run: RawRun): boolean => run.status === "done"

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

      yield* Effect.sleep(Duration.millis(5))

      return yield* attempt(remaining - 1)
    })

  return attempt(300)
}

const createMock = (handler: (request: Request) => Promise<Response>, prompt: string) =>
  Effect.gen(function* () {
    const response = yield* postJson(handler, "/api/runs", { prompt, mock: true })

    assert.strictEqual(response.status, 201)

    return yield* jsonOf(response, decodeRun)
  })

it.live("pause aborts the session (trailing done discarded), resume re-arms to done", () =>
  Effect.gen(function* () {
    const app = yield* scopedSlowApp
    const created = yield* createMock(app.handler, "Pausable")

    yield* pollUntil(app.handler, created.id, isLive)

    const pausedResponse = yield* postJson(app.handler, `/api/runs/${created.id}/pause`, {})

    assert.strictEqual(pausedResponse.status, 200)

    const paused = yield* jsonOf(pausedResponse, decodeRun)

    assert.strictEqual(paused.status, "paused")

    // The aborted session emits its trailing `done`; the paused lifecycle
    // must ignore it (otherwise the run would become cancelled/done).
    yield* Effect.sleep(Duration.millis(80))

    const stillPaused = yield* jsonOf(
      yield* getJson(app.handler, `/api/runs/${created.id}`),
      decodeRun,
    )

    assert.strictEqual(stillPaused.status, "paused")

    const pausedAgain = yield* postJson(app.handler, `/api/runs/${created.id}/pause`, {})

    assert.strictEqual(pausedAgain.status, 409)
    assert.include(
      (yield* jsonOf(pausedAgain, decodeEnvelope)).message,
      "cannot pause from status 'paused'",
    )

    const resumedResponse = yield* postJson(app.handler, `/api/runs/${created.id}/resume`, {})

    assert.strictEqual(resumedResponse.status, 200)
    assert.strictEqual((yield* jsonOf(resumedResponse, decodeRun)).status, "waiting")

    const finished = yield* pollUntil(app.handler, created.id, isDone)

    assert.strictEqual(finished.status, "done")
  }),
)

it.live("answers pause of a finished run with 409 and resume of a non-paused run with 409", () =>
  Effect.gen(function* () {
    const app = yield* scopedApp
    const created = yield* createMock(app.handler, "Finished")

    yield* pollUntil(app.handler, created.id, isDone)

    const paused = yield* postJson(app.handler, `/api/runs/${created.id}/pause`, {})
    const resumed = yield* postJson(app.handler, `/api/runs/${created.id}/resume`, {})

    assert.strictEqual(paused.status, 409)
    assert.strictEqual(resumed.status, 409)
    assert.include(
      (yield* jsonOf(paused, decodeEnvelope)).message,
      "cannot pause from status 'done'",
    )
    assert.include((yield* jsonOf(resumed, decodeEnvelope)).message, "cannot resume from status")
  }),
)

it.live("answers pause/resume of a missing run with a 404 envelope", () =>
  Effect.gen(function* () {
    const app = yield* scopedApp
    const paused = yield* postJson(app.handler, `/api/runs/${missingId}/pause`, {})
    const resumed = yield* postJson(app.handler, `/api/runs/${missingId}/resume`, {})

    assert.strictEqual(paused.status, 404)
    assert.strictEqual(resumed.status, 404)
    assert.deepStrictEqual(
      yield* jsonOf(paused, decodeEnvelope),
      toApiError(new RunNotFound({ id: missingId })),
    )
    assert.deepStrictEqual(
      yield* jsonOf(resumed, decodeEnvelope),
      toApiError(new RunNotFound({ id: missingId })),
    )
  }),
)
