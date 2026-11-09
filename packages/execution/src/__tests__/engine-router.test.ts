import { EngineError, RunIdSchema, type EngineEvent, type RunId } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { EngineAdapter, type EngineAdapterPort } from "@worca-next/engines"
import { newRun } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Layer, Schema, Stream } from "effect"
import { isFailure } from "effect/Result"
import { engineRouterLive } from "../engine-router.ts"

const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000b1")
const OTHER_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000b2")
const UNPINNED_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000b3")
const AT = DateTime.makeUnsafe("2026-03-01T00:00:00.000Z")

/** A marker adapter: every session ends done with its own name (+ config cwd). */
const markerAdapter = (name: string, withConfig: boolean): Layer.Layer<EngineAdapter> =>
  Layer.succeed(
    EngineAdapter,
    EngineAdapter.of({
      name,
      capabilities: { resume: false, stream: true, abort: false },
      start: (request): Stream.Stream<EngineEvent> =>
        Stream.succeed({
          _tag: "done",
          outcome: "done",
          message:
            withConfig && typeof request.config?.["cwd"] === "string"
              ? `${name}:${request.config["cwd"]}`
              : name,
        }),
      abort: () => Effect.void,
    } satisfies EngineAdapterPort),
  )

const RouterLayer = engineRouterLive({
  mock: markerAdapter("mock", false),
  omp: markerAdapter("omp", true),
  ompConfig: (runId: RunId) => ({ cwd: `/tmp/${runId}` }),
}).pipe(Layer.provideMerge(RunsRepository.layerMemory))

const insertPinned = (runId: RunId, engine: string): Effect.Effect<void, never, RunsRepository> =>
  Effect.gen(function* () {
    const runs = yield* RunsRepository

    yield* runs.insertExecution({
      run: newRun("router", { id: runId, now: AT }),
      engine,
      graphSnapshotHash: undefined,
    })
  }).pipe(Effect.orDie)

const collectOutcome = (
  runId: RunId,
): Effect.Effect<string | undefined, EngineError, EngineAdapter> =>
  Effect.gen(function* () {
    const adapter = yield* EngineAdapter
    const events = yield* Stream.runCollect(adapter.start({ runId, prompt: "x" }))
    const last = events.at(-1)

    return last !== undefined && "outcome" in last ? last.message : undefined
  })

layer(RouterLayer)("Engine router", (it) => {
  it.effect("dispatches the mock pin to the mock adapter", () =>
    Effect.gen(function* () {
      yield* insertPinned(RUN_ID, "mock")

      assert.strictEqual(yield* collectOutcome(RUN_ID), "mock")
    }),
  )

  it.effect("dispatches the omp pin to the OMP adapter with its per-run config", () =>
    Effect.gen(function* () {
      yield* insertPinned(OTHER_ID, "omp")

      assert.strictEqual(yield* collectOutcome(OTHER_ID), `omp:/tmp/${OTHER_ID}`)
    }),
  )

  it.effect("an unknown or missing pin is a typed EngineError, not a defect", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const missing = newRun("no pin", { id: UNPINNED_ID, now: AT })

      // Deliberately no engine pin.
      yield* runs.insert(missing)

      const result = yield* Effect.result(collectOutcome(UNPINNED_ID))

      assert.isTrue(isFailure(result))

      if (isFailure(result)) {
        assert.isTrue(result.failure instanceof EngineError)
        assert.strictEqual(result.failure.reason, "protocol")
      }
    }),
  )

  it.effect("aborting an unknown run is a no-op", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter

      yield* adapter.abort(OTHER_ID)
      yield* adapter.abort(OTHER_ID)
    }),
  )
})
