import { EngineError, RunIdSchema } from "@worca-next/contracts"
import { assert } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { describe, it } from "vitest"
import { ompArgs, ompEnv, parseOmpConfig } from "../omp-config.ts"

const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000c3")
const BASE = ["--mode", "rpc", "--no-title"]

const parse = (config?: unknown) => Effect.runSync(parseOmpConfig(RUN_ID, config))

const failureOf = (config: unknown): Promise<EngineError> =>
  Effect.runPromise(Effect.flip(parseOmpConfig(RUN_ID, config)))

describe("OMP config argv", () => {
  it("builds the default rpc command", () => {
    assert.deepStrictEqual(ompArgs(parse()), BASE)
  })

  it("maps the model roles and thinking level", () => {
    const args = ompArgs(
      parse({
        model: "big",
        smol: "small",
        slow: "slow",
        plan: "plan",
        thinking: "high",
      }),
    )

    assert.deepStrictEqual(args, [
      ...BASE,
      "--model",
      "big",
      "--smol",
      "small",
      "--slow",
      "slow",
      "--plan",
      "plan",
      "--thinking",
      "high",
    ])
  })

  it("maps max-time (duration and seconds) and max-cost", () => {
    assert.deepStrictEqual(ompArgs(parse({ maxTime: "1h30m", maxCost: 2.5 })).slice(3), [
      "--max-time",
      "1h30m",
      "--max-cost",
      "2.5",
    ])
    assert.deepStrictEqual(ompArgs(parse({ maxTime: 600 })).slice(3), ["--max-time", "600"])
  })

  it("maps session-dir, resume and restore", () => {
    const args = ompArgs(
      parse({
        sessionDir: "/tmp/sessions",
        resume: "session-prefix",
        restore: "/tmp/sessions/run.jsonl",
      }),
    )

    assert.deepStrictEqual(args.slice(3), [
      "--session-dir",
      "/tmp/sessions",
      "--resume",
      "session-prefix",
      "--restore",
      "/tmp/sessions/run.jsonl",
    ])
  })

  it("maps tools and noTools", () => {
    assert.deepStrictEqual(ompArgs(parse({ tools: ["read", "write"] })).slice(3), [
      "--tools",
      "read,write",
    ])
    assert.deepStrictEqual(ompArgs(parse({ noTools: true })).slice(3), ["--no-tools"])
  })

  it("appends extraArgs verbatim after the owned flags", () => {
    const args = ompArgs(
      parse({
        model: "m",
        extraArgs: ["--config", "/tmp/guardrails.json", "--tools", "read"],
      }),
    )

    assert.deepStrictEqual(args, [
      ...BASE,
      "--model",
      "m",
      "--config",
      "/tmp/guardrails.json",
      "--tools",
      "read",
    ])
  })
})

describe("OMP config validation", () => {
  it("rejects a negative maxCost", async () => {
    const failure = await failureOf({ maxCost: -1 })

    assert.isTrue(failure instanceof EngineError)
    assert.strictEqual(failure.reason, "protocol")
    assert.include(failure.message ?? "", "maxCost")
  })

  it("rejects tools combined with noTools", async () => {
    const failure = await failureOf({ tools: ["read"], noTools: true })

    assert.isTrue(failure instanceof EngineError)
    assert.strictEqual(failure.reason, "protocol")
    assert.include(failure.message ?? "", "tools cannot be combined with noTools")
  })

  it("rejects a malformed maxTime", async () => {
    const failures = await Promise.all(
      ["soon", "-5m", "10x"].map((maxTime) => failureOf({ maxTime })),
    )

    for (const failure of failures) {
      assert.isTrue(failure instanceof EngineError)
      assert.strictEqual(failure.reason, "protocol")
      assert.include(failure.message ?? "", "maxTime")
    }
  })

  it("rejects an unknown thinking level", async () => {
    const failure = await failureOf({ thinking: "turbo" })

    assert.strictEqual(failure.reason, "protocol")
  })
})

describe("OMP child environment", () => {
  it("inherits the base environment and adds the configured profile", () => {
    assert.deepStrictEqual(ompEnv({ PATH: "/bin", HOME: "/home/u" }, parse({ profile: "work" })), {
      PATH: "/bin",
      HOME: "/home/u",
      OMP_PROFILE: "work",
    })
  })

  it("leaves the inherited environment untouched without a profile", () => {
    const base = { PATH: "/bin" }

    assert.deepStrictEqual(ompEnv(base, parse()), base)
  })
})
