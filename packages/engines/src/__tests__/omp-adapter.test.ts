import { EngineError, RunIdSchema, type EngineEvent } from "@worca-next/contracts"
import { assert, layer } from "@effect/vitest"
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Queue,
  Schema,
  Stream,
  type Cause,
} from "effect"
import { isFailure } from "effect/Result"
import { readFileSync } from "node:fs"
import { EngineAdapter } from "../engine-adapter.ts"
import { ompEngineFromSpawner } from "../omp-adapter.ts"
import { OmpSpawner, type OmpSession, type OmpSpawnSpec } from "../omp-spawner.ts"
import { collectEvents, engineAdapterContract, REQUEST } from "./adapter-contract.ts"

const fixtureLines = (): readonly string[] =>
  readFileSync(new URL("./fixtures/omp-rpc-success.jsonl", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => line.length > 0)

type LineQueue = Queue.Queue<string, EngineError | Cause.Done>

const UNKNOWN_RUN_ID = Schema.decodeSync(RunIdSchema)("11111111-1111-4111-8111-111111111111")

interface FakeScript {
  readonly kind: "success" | "abortable" | "failure" | "cost"
}

const fakeSpawner = (script: FakeScript): Layer.Layer<OmpSpawner> =>
  Layer.succeed(
    OmpSpawner,
    OmpSpawner.of({
      spawn: (spec: OmpSpawnSpec) =>
        Effect.gen(function* () {
          if (script.kind === "failure") {
            return yield* new EngineError({
              runId: spec.runId,
              reason: "spawn-failed",
              message: "omp binary not found",
            })
          }

          const exit = yield* Deferred.make<number>()
          const cancelled = yield* Deferred.make<void>()

          const offer = (queue: LineQueue, line: string): void => {
            Queue.offerUnsafe(queue, line)
          }

          const settle = (queue: LineQueue, code: number): Effect.Effect<void> =>
            Effect.sync(() => {
              Queue.endUnsafe(queue)
            }).pipe(Effect.andThen(Deferred.succeed(exit, code)))

          const emitLines = (queue: LineQueue, lines: readonly string[]): void => {
            for (const line of lines) {
              offer(queue, line)
            }
          }

          const drive = (queue: LineQueue): Effect.Effect<void> =>
            Effect.gen(function* () {
              emitLines(queue, fixtureLines().slice(0, 2))

              if (script.kind === "success") {
                emitLines(queue, fixtureLines().slice(2))
                yield* settle(queue, 0)
                return
              }

              if (script.kind === "cost") {
                offer(
                  queue,
                  JSON.stringify({
                    type: "prompt_result",
                    id: "prompt",
                    agentInvoked: true,
                    status: "error",
                    error: { message: "budget", code: "cost_cap", retryable: false },
                    sessionSettled: true,
                  }),
                )
                yield* settle(queue, 3)
                return
              }

              const emitAborted = (): Effect.Effect<void> => {
                offer(
                  queue,
                  JSON.stringify({
                    type: "prompt_result",
                    id: "prompt",
                    agentInvoked: true,
                    status: "aborted",
                    sessionSettled: true,
                  }),
                )

                return settle(queue, 130)
              }

              const waitForCancel = Deferred.await(cancelled).pipe(
                Effect.andThen(Effect.suspend(emitAborted)),
              )

              yield* Effect.forkDetach(waitForCancel)
            })

          const lines = Stream.callback<string, EngineError>((queue) => drive(queue))

          const session: OmpSession = {
            runId: spec.runId,
            lines,
            exitCode: Deferred.await(exit),
            write: () => Effect.void,
            endInput: Deferred.done(cancelled, Exit.void),
            signal: () => Effect.void,
            stderr: Effect.succeed(""),
          }

          return session
        }),
    }),
  )

const tagOf = (event: { readonly _tag?: string }): string => event["_tag"] ?? ""

const tagsOf = (events: readonly { readonly _tag?: string }[]): string[] =>
  events.map((event) => tagOf(event))

const terminalOf = (events: readonly EngineEvent[]): readonly EngineEvent[] =>
  events.filter((event) => "outcome" in event)

const outcomeOf = (event: EngineEvent | undefined): string | undefined =>
  event !== undefined && "outcome" in event ? event.outcome : undefined

const artifactPathOf = (
  events: readonly { readonly _tag?: string; readonly path?: string }[],
): string | undefined => events.find((event) => event["_tag"] === "artifact")?.path

const adapterLayer = (script: FakeScript): Layer.Layer<EngineAdapter> =>
  ompEngineFromSpawner.pipe(Layer.provide(fakeSpawner(script)))

const SUCCESS = adapterLayer({ kind: "success" })
const ABORTABLE = adapterLayer({ kind: "abortable" })
const FAILURE = adapterLayer({ kind: "failure" })
const COST = adapterLayer({ kind: "cost" })

engineAdapterContract({
  name: "omp",
  layer: SUCCESS,
  abortFixture: {
    layer: ABORTABLE,
    request: REQUEST,
    totalDuration: Duration.millis(1),
  },
  failureFixture: { layer: FAILURE, request: REQUEST },
})

layer(SUCCESS, { buildPerTest: true })("OmpEngine session", (it) => {
  it.effect("maps the recorded transcript to status/artifact/progress/done", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(tagsOf(events), ["status", "artifact", "status", "progress", "done"])
      assert.isTrue(artifactPathOf(events)?.endsWith("run-01.jsonl") === true)
    }),
  )

  it.effect("abort of an unknown run is a no-op and abort is idempotent", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      yield* adapter.abort(UNKNOWN_RUN_ID)
      yield* adapter.abort(UNKNOWN_RUN_ID)

      assert.strictEqual(adapter.name, "omp")
    }),
  )
})

layer(FAILURE)("OmpEngine failure", (it) => {
  it.effect("a spawn failure fails the stream with a typed EngineError", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const result = yield* Effect.result(Stream.runCollect(adapter.start(REQUEST)))

      assert.isTrue(isFailure(result) && result.failure instanceof EngineError)
    }),
  )
})

layer(ABORTABLE, { buildPerTest: true })("OmpEngine abort lifecycle", (it) => {
  it.effect("abort keeps the per-run flag until settle: exactly one done/cancelled", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const fiber = yield* Effect.forkChild(Stream.runCollect(adapter.start(REQUEST)))

      yield* Effect.yieldNow
      yield* adapter.abort(REQUEST.runId)

      const events = yield* Fiber.join(fiber)
      const done = terminalOf(events)

      assert.strictEqual(done.length, 1)
      assert.strictEqual(outcomeOf(done[0]), "cancelled")
    }),
  )
})

layer(COST)("OmpEngine cost limit", (it) => {
  it.effect("a cost-cap prompt_result ends with a typed cost-limit error", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const result = yield* Effect.result(Stream.runCollect(adapter.start(REQUEST)))

      assert.isTrue(isFailure(result))

      if (!isFailure(result)) {
        return
      }

      const failure: unknown = result.failure

      assert.isTrue(failure instanceof EngineError)

      if (failure instanceof EngineError) {
        assert.strictEqual(failure.reason, "non-zero-exit")
        assert.include(failure.message ?? "", "cost limit")
      }
    }),
  )
})
