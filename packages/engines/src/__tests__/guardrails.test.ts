import { assert, describe, it } from "@effect/vitest"
import type { GuardrailsMode } from "@worca-next/contracts"
import {
  NORMAL_TOOLS,
  STRICT_TOOLS,
  applyGuardrails,
  compileGuardrails,
  guardrailsEnvWarning,
  guardrailsModeOf,
} from "../guardrails.ts"
import { ompArgs } from "../omp-config.ts"

const argsOf = (mode: GuardrailsMode): readonly string[] =>
  ompArgs(applyGuardrails({ cwd: "/work" }, mode))

const valueAfter = (args: readonly string[], flag: string): string | undefined => {
  const index = args.indexOf(flag)

  return index === -1 ? undefined : args[index + 1]
}

describe("compileGuardrails", () => {
  it("permissive: all tools, auto-approve, no tool allowlist", () => {
    const compiled = compileGuardrails("permissive")

    assert.isTrue(compiled.autoApprove)
    assert.isUndefined(compiled.tools)
    assert.isUndefined(compiled.approvalMode)
    assert.deepStrictEqual(compiled.extraArgs, ["--no-extensions", "--no-skills"])
  })

  it("normal: coding allowlist and the write approval policy", () => {
    const compiled = compileGuardrails("normal")

    assert.deepStrictEqual(compiled.tools, [...NORMAL_TOOLS])
    assert.strictEqual(compiled.approvalMode, "write")
    assert.isUndefined(compiled.autoApprove)
  })

  it("strict: read-only allowlist, always-ask, no network tools", () => {
    const compiled = compileGuardrails("strict")

    assert.deepStrictEqual(compiled.tools, [...STRICT_TOOLS])
    assert.strictEqual(compiled.approvalMode, "always-ask")
    assert.isUndefined(compiled.autoApprove)
    assert.notInclude(compiled.tools ?? [], "bash")
    assert.notInclude(compiled.tools ?? [], "web_search")
  })
})

describe("guardrailsModeOf", () => {
  it("per-run override wins over the env default", () => {
    assert.strictEqual(guardrailsModeOf("strict", "permissive"), "strict")
    assert.strictEqual(guardrailsModeOf(undefined, "permissive"), "permissive")
    const noEnv: string | undefined = undefined

    assert.strictEqual(guardrailsModeOf(undefined, noEnv), "normal")
    assert.strictEqual(guardrailsModeOf(undefined, "bogus"), "normal")
    assert.strictEqual(guardrailsModeOf(undefined, ""), "normal")
  })
})

describe("guardrail OMP argv", () => {
  it("permissive emits --auto-approve and no --tools", () => {
    const args = argsOf("permissive")

    assert.include(args, "--auto-approve")
    assert.notInclude(args, "--tools")
    assert.notInclude(args, "--approval-mode")
    assert.include(args, "--no-extensions")
    assert.include(args, "--no-skills")
  })

  it("normal emits the allowlist and the write approval mode", () => {
    const args = argsOf("normal")

    assert.strictEqual(valueAfter(args, "--tools"), NORMAL_TOOLS.join(","))
    assert.strictEqual(valueAfter(args, "--approval-mode"), "write")
    assert.notInclude(args, "--auto-approve")
  })

  it("strict emits the read-only allowlist and always-ask", () => {
    const args = argsOf("strict")

    assert.strictEqual(valueAfter(args, "--tools"), STRICT_TOOLS.join(","))
    assert.strictEqual(valueAfter(args, "--approval-mode"), "always-ask")
    assert.notInclude(args, "--auto-approve")
  })

  it("keeps the caller's non-guardrail config and appends its extraArgs", () => {
    const applied = applyGuardrails(
      { cwd: "/work", model: "m", extraArgs: ["--config", "/tmp/overlay.yml"] },
      "strict",
    )

    assert.strictEqual(applied.cwd, "/work")
    assert.strictEqual(applied.model, "m")
    assert.deepStrictEqual(applied.extraArgs, [
      "--config",
      "/tmp/overlay.yml",
      "--no-extensions",
      "--no-skills",
    ])
  })
})

describe("allowlist catalog", () => {
  /** OMP's built-in tool names (oh-my-pi 18.16); an unknown `--tools` entry makes
   *  OMP reject the whole run at startup, so the allowlists must stay inside it. */
  const OMP_BUILTINS: ReadonlySet<string> = new Set([
    "read",
    "bash",
    "write",
    "edit",
    "ast_grep",
    "ast_edit",
    "ask",
    "debug",
    "ida",
    "eval",
    "github",
    "glob",
    "grep",
    "find",
    "lsp",
    "checkpoint",
    "rewind",
    "context_notes",
    "new_context",
    "security_scan",
    "task",
    "wait",
    "todo",
    "web_search",
    "memory_edit",
    "retain",
    "recall",
    "reflect",
    "learn",
    "manage_skill",
  ])

  it("every normal/strict allowlist entry is an OMP built-in", () => {
    for (const tool of [...NORMAL_TOOLS, ...STRICT_TOOLS]) {
      assert.include([...OMP_BUILTINS], tool)
    }
  })
})

describe("guardrailsEnvWarning", () => {
  it("warns only for an unrecognized non-empty value", () => {
    const unset: string | undefined = undefined

    assert.isUndefined(guardrailsEnvWarning(unset))
    assert.isUndefined(guardrailsEnvWarning(""))
    assert.isUndefined(guardrailsEnvWarning("strict"))
    assert.include(guardrailsEnvWarning("Strict") ?? "", "using the default")
  })
})
