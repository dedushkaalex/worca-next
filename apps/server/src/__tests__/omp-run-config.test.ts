import { RunIdSchema } from "@worca-next/contracts"
import { assert } from "@effect/vitest"
import { Schema } from "effect"
import { describe, it } from "vitest"
import { ompConfigForRun } from "../omp-run-config.ts"

const RUN_A = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000c1")
const RUN_B = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000c2")

describe("ompConfigForRun", () => {
  it("maps every WORCA_OMP_* knob and never shares a session dir", () => {
    const config = ompConfigForRun(
      RUN_A,
      {
        WORCA_OMP_CWD: "/workspace/app",
        WORCA_OMP_SESSION_DIR: "/var/lib/worca/sessions",
        WORCA_OMP_MODEL: "openai/gpt-5.2",
        WORCA_OMP_SMOL: "openai/gpt-5-mini",
        WORCA_OMP_SLOW: "openai/gpt-5",
        WORCA_OMP_PLAN: "anthropic/opus",
        WORCA_OMP_THINKING: "high",
        WORCA_OMP_MAX_TIME: "15m",
        WORCA_OMP_MAX_COST: "2.5",
      },
      "/ignored",
    )
    const other = ompConfigForRun(RUN_B, { WORCA_OMP_SESSION_DIR: "/var/lib/worca/sessions" })

    assert.deepStrictEqual(config, {
      cwd: "/workspace/app",
      sessionDir: `/var/lib/worca/sessions/${RUN_A}`,
      model: "openai/gpt-5.2",
      smol: "openai/gpt-5-mini",
      slow: "openai/gpt-5",
      plan: "anthropic/opus",
      thinking: "high",
      maxTime: "15m",
      maxCost: 2.5,
    })
    assert.notStrictEqual(config["sessionDir"], other["sessionDir"])
    assert.strictEqual(other["cwd"], process.cwd())
  })

  it("omits unset knobs instead of sending empty flags", () => {
    const config = ompConfigForRun(RUN_A, {}, "/tmp/base")

    assert.deepStrictEqual(Object.keys(config).toSorted(), ["cwd", "sessionDir"])
    assert.strictEqual(config["cwd"], "/tmp/base")
  })
})
