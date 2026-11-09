import { DEFAULT_GUARDRAILS, isGuardrailsMode, type GuardrailsMode } from "@worca-next/contracts"
import { Struct } from "effect"
import type { OmpConfig } from "./omp-config.ts"

/** The tools a `normal` run may use: read/search, file writes, shell, task
 *  delegation, todos, asking the person, and network search/fetch. */
export const NORMAL_TOOLS = Object.freeze([
  "read",
  "glob",
  "grep",
  "find",
  "edit",
  "write",
  "bash",
  "task",
  "todo",
  "ask",
  "web_search",
  "web_fetch",
] as const)

/** The tools a `strict` run may use: read-only inspection. No writes, no shell,
 *  no network, no delegation. */
export const STRICT_TOOLS = Object.freeze(["read", "glob", "grep", "find"] as const)

/** Personal extensions/skills are not part of a guardrail set: every built-in
 *  set runs OMP without discovering them (explicit `-e` paths are not passed by
 *  this adapter either). */
const NO_EXTRAS = Object.freeze(["--no-extensions", "--no-skills"] as const)

/** The OMP config fields a guardrail set contributes. Frozen mapping:
 *
 * - `permissive`: every built-in tool, `--auto-approve` (no approval prompts);
 * - `normal`: the NORMAL_TOOLS allowlist, `--approval-mode write` (writes are
 *   accepted, shell/network asks per OMP's `write` policy);
 * - `strict`: the STRICT_TOOLS read-only allowlist, `--approval-mode
 *   always-ask`, no network tools (the allowlist excludes web_search/fetch).
 */
export interface GuardrailOmpConfig {
  readonly tools?: readonly string[]
  readonly approvalMode?: NonNullable<OmpConfig["approvalMode"]>
  readonly autoApprove?: boolean
  readonly extraArgs: readonly string[]
}

export const compileGuardrails = (mode: GuardrailsMode): GuardrailOmpConfig => {
  if (mode === "permissive") {
    return { autoApprove: true, extraArgs: [...NO_EXTRAS] }
  }

  if (mode === "strict") {
    return {
      tools: [...STRICT_TOOLS],
      approvalMode: "always-ask",
      extraArgs: [...NO_EXTRAS],
    }
  }

  return {
    tools: [...NORMAL_TOOLS],
    approvalMode: "write",
    extraArgs: [...NO_EXTRAS],
  }
}

/** The effective mode: an explicit (validated) run value, then
 *  `WORCA_OMP_GUARDRAILS`, then `normal`. An unrecognized env value falls back
 *  to the default (the API never sees it; a bad run value is a 400). */
export const guardrailsModeOf = (
  perRun: GuardrailsMode | undefined,
  envValue: string | undefined,
): GuardrailsMode => perRun ?? (isGuardrailsMode(envValue) ? envValue : DEFAULT_GUARDRAILS)

type GuardrailFields = "tools" | "approvalMode" | "autoApprove" | "extraArgs"

/** The env-derived fields a guardrail set is allowed to replace. */
const withoutGuardrailFields = (config: OmpConfig): Omit<OmpConfig, GuardrailFields> =>
  Struct.omit(config, ["tools", "approvalMode", "autoApprove", "extraArgs"])

/** Apply a guardrail set on top of the environment-derived OMP config. The
 *  guardrail fields always win (and are cleared when the set does not use them):
 *  a run's chosen set cannot be relaxed by the env-derived config. */
export const applyGuardrails = (config: OmpConfig, mode: GuardrailsMode): OmpConfig => {
  const compiled = compileGuardrails(mode)

  return {
    ...withoutGuardrailFields(config),
    ...(compiled.tools === undefined ? {} : { tools: compiled.tools }),
    ...(compiled.approvalMode === undefined ? {} : { approvalMode: compiled.approvalMode }),
    ...(compiled.autoApprove === true ? { autoApprove: true } : {}),
    extraArgs: compiled.extraArgs,
  }
}
