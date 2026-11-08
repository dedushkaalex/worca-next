import { RunIdSchema } from "@worca-next/contracts"
import { assert, layer } from "@effect/vitest"
import { Duration, Effect, Schema, Stream } from "effect"
import { describe } from "vitest"
import { EngineAdapter } from "../engine-adapter.ts"
import { OmpEngineLive } from "../omp-adapter.ts"

/** Opt-in local smoke: real `omp` spawn, never in CI (no network/auth there).
 *  Run with: WORCA_OMP_SMOKE=1 pnpm exec vitest run packages/engines/src/__tests__/omp-smoke.test.ts */
const enabled = process.env["WORCA_OMP_SMOKE"] === "1"

const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000ff")

const program = Effect.gen(function* () {
  const adapter = yield* EngineAdapter
  const runId = RUN_ID
  const events = yield* Stream.runCollect(
    adapter.start({
      runId,
      prompt: "Reply with exactly: ok",
      config: { maxTime: "2m", maxCost: 1, cwd: process.cwd() },
    }),
  ).pipe(Effect.timeout(Duration.minutes(3)))

  assert.isTrue(events.length > 0)
  assert.isTrue("outcome" in (events.at(-1) ?? {}))
})

describe.skipIf(!enabled)("OMP real smoke (opt-in)", () => {
  layer(OmpEngineLive)("OMP real smoke", (fixture) => {
    fixture.effect("runs a trivial prompt through the adapter", () => program)
  })
})
