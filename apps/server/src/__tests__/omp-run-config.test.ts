import { RunIdSchema } from "@worca-next/contracts"
import { assert } from "@effect/vitest"
import { Schema } from "effect"
import { describe, it } from "vitest"
import { NORMAL_TOOLS, ompArgs } from "@worca-next/engines"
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
      { baseCwd: "/ignored" },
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
      tools: [...NORMAL_TOOLS],
      approvalMode: "write",
      extraArgs: ["--no-extensions", "--no-skills"],
    })
    assert.notStrictEqual(config["sessionDir"], other["sessionDir"])
    assert.strictEqual(other["cwd"], process.cwd())
  })

  it("applies the default normal guardrails when neither env nor run selects one", () => {
    const args = ompArgs(ompConfigForRun(RUN_A, {}, { baseCwd: "/tmp/base" }))

    assert.include(args, "--tools")
    assert.include(args, "--no-extensions")
    assert.strictEqual(args[args.indexOf("--approval-mode") + 1], "write")
  })

  it("compiles the per-run strict guardrails over the env default", () => {
    const args = ompArgs(
      ompConfigForRun(
        RUN_A,
        { WORCA_OMP_GUARDRAILS: "permissive" },
        { baseCwd: "/tmp/base", guardrails: "strict" },
      ),
    )

    assert.strictEqual(args[args.indexOf("--tools") + 1], "read,glob,grep,find")
    assert.strictEqual(args[args.indexOf("--approval-mode") + 1], "always-ask")
    assert.notInclude(args, "--auto-approve")
  })

  it("uses WORCA_OMP_GUARDRAILS when the run does not override it", () => {
    const args = ompArgs(
      ompConfigForRun(RUN_A, { WORCA_OMP_GUARDRAILS: "permissive" }, { baseCwd: "/tmp" }),
    )

    assert.include(args, "--auto-approve")
    assert.notInclude(args, "--tools")
  })

  it("omits unset knobs instead of sending empty flags", () => {
    const config = ompConfigForRun(RUN_A, {}, { baseCwd: "/tmp/base" })

    assert.deepStrictEqual(Object.keys(config).toSorted(), [
      "approvalMode",
      "cwd",
      "extraArgs",
      "sessionDir",
      "tools",
    ])
    assert.strictEqual(config["cwd"], "/tmp/base")
  })

  it("lets OMP write node outputs under the artifact store (--add-dir)", () => {
    const args = ompArgs(
      ompConfigForRun(RUN_A, { WORCA_STORE_DIR: "/var/lib/worca/store" }, { baseCwd: "/tmp" }),
    )

    assert.strictEqual(args[args.indexOf("--add-dir") + 1], "/var/lib/worca/store")
  })
})
