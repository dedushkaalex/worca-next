import {
  EngineEventSchema,
  RunIdSchema,
  type EngineError,
  type EngineEvent,
  type EngineRequest,
} from "@worca-next/contracts"
import { newRun } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Fiber, Schema, Stream } from "effect"
import * as TestClock from "effect/testing/TestClock"
import type { Layer } from "effect"
import { EngineAdapter } from "../engine-adapter.ts"
import { applyEngineEvents } from "../lifecycle.ts"

export const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000a1")
export const T0 = DateTime.makeUnsafe(0)
export const REQUEST: EngineRequest = { runId: RUN_ID, prompt: "Do the work" }

/** Run one session to completion and return its events in order. */
export const collectEvents = (
  request: EngineRequest = REQUEST,
): Effect.Effect<readonly EngineEvent[], EngineError, EngineAdapter> =>
  Effect.gen(function* () {
    const adapter = yield* EngineAdapter

    return yield* Stream.runCollect(adapter.start(request))
  })

const stamped = (
  events: readonly EngineEvent[],
): readonly { readonly event: EngineEvent; readonly at: DateTime.Utc }[] =>
  events.map((event, index) => ({ event, at: DateTime.add(T0, { minutes: index + 1 }) }))

export interface AdapterAbortFixture {
  /** A layer whose sessions can be paused mid-run (e.g. a slow script). */
  readonly layer: Layer.Layer<EngineAdapter>
  readonly request: EngineRequest
}

export interface AdapterContractOptions {
  readonly name: string
  readonly layer: Layer.Layer<EngineAdapter>
  /** Optional slow fixture proving the abort half of the port contract. */
  readonly abortFixture?: AdapterAbortFixture | undefined
}

/** The shared adapter contract: every adapter's test file runs it, so a real
 *  engine (T5.2+) is held to exactly the port shape the mock satisfies. */
export const engineAdapterContract = (options: AdapterContractOptions): void => {
  layer(options.layer, { buildPerTest: true })(`EngineAdapter contract: ${options.name}`, (it) => {
    it.effect("declares its name and capabilities", () =>
      Effect.gen(function* () {
        const adapter = yield* EngineAdapter

        assert.strictEqual(adapter.name, options.name)
        assert.strictEqual(typeof adapter.capabilities.resume, "boolean")
        assert.strictEqual(typeof adapter.capabilities.stream, "boolean")
        assert.strictEqual(typeof adapter.capabilities.abort, "boolean")
      }),
    )

    it.effect("streams contract events and ends with exactly one done", () =>
      Effect.gen(function* () {
        const events = yield* collectEvents()
        const last = events.at(-1)
        let doneCount = 0

        for (const event of events) {
          if ("outcome" in event) {
            doneCount += 1
          }

          const encoded = yield* Schema.encodeEffect(EngineEventSchema)(event)
          const decoded = yield* Schema.decodeEffect(EngineEventSchema)(encoded)

          assert.deepStrictEqual(decoded, event)
        }

        assert.isTrue(events.length > 0)
        assert.strictEqual(doneCount, 1)
        assert.isTrue(last !== undefined && "outcome" in last)
      }),
    )

    it.effect("folds into legal run transitions from waiting", () =>
      Effect.gen(function* () {
        const events = yield* collectEvents()
        const run = newRun(REQUEST.prompt, { id: RUN_ID, now: T0 })
        const finished = yield* applyEngineEvents(run, stamped(events))
        const last = events.at(-1)

        assert.isTrue(last !== undefined && "outcome" in last)

        if (last === undefined || !("outcome" in last)) {
          return
        }

        // The terminal run statuses and the done outcomes share their names.
        assert.strictEqual(finished.status, last.outcome)
      }),
    )

    it.effect("aborts idempotently after a completed session", () =>
      Effect.gen(function* () {
        const adapter = yield* EngineAdapter

        yield* collectEvents()
        yield* adapter.abort(REQUEST.runId)
        yield* adapter.abort(REQUEST.runId)

        // The adapter is still usable: a fresh session plays to its own done.
        const replay = yield* collectEvents()

        assert.isTrue(replay.length > 0)
        assert.isTrue(replay.at(-1) !== undefined && "outcome" in (replay.at(-1) ?? {}))
      }),
    )
  })

  if (options.abortFixture !== undefined) {
    const fixture = options.abortFixture
    const adapter = fixture.request.runId

    layer(fixture.layer, { buildPerTest: true })(
      `EngineAdapter abort contract: ${options.name}`,
      (it) => {
        it.effect("stops a running session with done/cancelled", () =>
          Effect.gen(function* () {
            const engine = yield* EngineAdapter
            const fiber = yield* Effect.forkChild(Stream.runCollect(engine.start(fixture.request)))

            yield* Effect.yieldNow
            yield* TestClock.adjust(1_000)
            yield* engine.abort(adapter)

            const events = yield* Fiber.join(fiber)
            const last = events.at(-1)

            assert.isTrue(last !== undefined && "outcome" in last)

            if (last === undefined || !("outcome" in last)) {
              return
            }

            assert.strictEqual(last.outcome, "cancelled")
          }),
        )
      },
    )
  }
}
