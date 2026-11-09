import { EngineError, RunIdSchema } from "@worca-next/contracts"
import { assert, layer } from "@effect/vitest"
import { Effect, Ref, Schema } from "effect"
import { OmpPreflight } from "../omp-preflight-service.ts"

const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

const fakeRunner = (calls: Ref.Ref<number>, failFirst: boolean) => {
  const failed = { value: false }

  return (_command: string, args: readonly string[]) =>
    Effect.gen(function* () {
      yield* Ref.update(calls, (count) => count + 1)

      if (failFirst && !failed.value) {
        failed.value = true

        return yield* new EngineError({
          runId: RUN_ID,
          reason: "spawn-failed",
          message: "omp missing",
        })
      }

      return {
        code: 0,
        stdout: args[0] === "--version" ? "omp v18.16.0" : "FLAGS\n      --mode=<value> rpc",
        stderr: "",
      }
    })
}

const RETRY_CALLS = Ref.makeUnsafe(0)
const OK_CALLS = Ref.makeUnsafe(0)

layer(OmpPreflight.layer(fakeRunner(RETRY_CALLS, true)))(
  "OmpPreflight cache (failure is retried)",
  (it) => {
    it.effect("a failed doctor is retried and a success is cached", () =>
      Effect.gen(function* () {
        const preflight = yield* OmpPreflight

        yield* Effect.flip(preflight.check)
        yield* preflight.check
        yield* preflight.check

        assert.strictEqual(yield* Ref.get(RETRY_CALLS), 3)
      }),
    )
  },
)

layer(OmpPreflight.layer(fakeRunner(OK_CALLS, false)))(
  "OmpPreflight cache (success is cached)",
  (it) => {
    it.effect("two checks share one doctor run", () =>
      Effect.gen(function* () {
        const preflight = yield* OmpPreflight

        yield* preflight.check
        yield* preflight.check

        assert.strictEqual(yield* Ref.get(OK_CALLS), 2)
      }),
    )
  },
)
