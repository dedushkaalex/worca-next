import { EngineError, RunIdSchema } from "@worca-next/contracts"
import { assert } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { describe, it } from "vitest"
import { ompDoctor, type OmpCommandRunner } from "../omp-preflight.ts"

const runner =
  (version: string, help: string): OmpCommandRunner =>
  (command, args) =>
    Effect.succeed({
      code: 0,
      stdout: command === "omp" && args[0] === "--version" ? version : help,
      stderr: "",
    })

const flipped = (run: OmpCommandRunner) => Effect.runPromise(Effect.flip(ompDoctor(run)))

describe("OMP doctor", () => {
  it("accepts a supported OMP with rpc mode", async () => {
    const report = await Effect.runPromise(
      ompDoctor(runner("omp v18.16.0", "FLAGS\n      --mode=<value> rpc")),
    )

    assert.strictEqual(report.version, "18.16.0")
    assert.strictEqual(report.major, 18)
    assert.isTrue(report.rpc)
  })

  it("rejects an old OMP with an actionable upgrade message", async () => {
    const failure = await flipped(runner("omp v17.2.0", "FLAGS\n      --mode=<value>"))

    assert.include(failure.message ?? "", "too old")
    assert.include(failure.message ?? "", "upgrade")
  })

  it("rejects an unparseable version and a non-rpc CLI", async () => {
    const unparseable = await flipped(runner("not a version", "FLAGS"))

    assert.include(unparseable.message ?? "", "could not parse")

    const noMode = await flipped(runner("omp v18.16.0", "FLAGS\n      --print"))

    assert.include(noMode.message ?? "", "does not advertise --mode")
  })

  it("turns a missing binary into the install hint", async () => {
    const missing: OmpCommandRunner = () =>
      Effect.fail(
        new EngineError({
          runId: Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000"),
          reason: "spawn-failed",
          message: "ENOENT: omp not found",
        }),
      )
    const failure = await flipped(missing)

    assert.strictEqual(failure.reason, "spawn-failed")
    assert.include(failure.message ?? "", "Install")
  })
})
