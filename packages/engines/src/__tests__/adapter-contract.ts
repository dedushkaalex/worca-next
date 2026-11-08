import {
  EngineEventSchema,
  RunIdSchema,
  type EngineError,
  type EngineEvent,
  type EngineRequest,
} from "@worca-next/contracts"
import { newRun } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Schema, Stream } from "effect"
import type { Layer } from "effect"
import { EngineAdapter } from "../engine-adapter.ts"
import { applyEngineEvents, runStatusOfOutcome } from "../lifecycle.ts"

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

export interface AdapterContractOptions {
  readonly name: string
  readonly layer: Layer.Layer<EngineAdapter>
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

        assert.strictEqual(finished.status, runStatusOfOutcome(last.outcome))
      }),
    )

    it.effect("aborts idempotently after a completed session", () =>
      Effect.gen(function* () {
        const adapter = yield* EngineAdapter

        yield* collectEvents()
        yield* adapter.abort(REQUEST.runId)
        yield* adapter.abort(REQUEST.runId)
      }),
    )
  })
}
