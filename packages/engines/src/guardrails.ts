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

/** One table, exhaustively typed: a new mode in the contract fails to compile
 *  here until its OMP policy is chosen (no silent "normal" fallthrough). */
const MODE_POLICY: Readonly<Record<GuardrailsMode, Omit<GuardrailOmpConfig, "extraArgs">>> =
  Object.freeze({
    permissive: { autoApprove: true },
    normal: { tools: [...NORMAL_TOOLS], approvalMode: "write" },
    strict: { tools: [...STRICT_TOOLS], approvalMode: "always-ask" },
  })

export const compileGuardrails = (mode: GuardrailsMode): GuardrailOmpConfig => ({
  ...MODE_POLICY[mode],
  extraArgs: [...NO_EXTRAS],
})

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
    // Concatenate: a second extraArgs producer (config overlays) keeps its flags;
    // guardrails only add discovery switches here, never OMP-owned flags.
    extraArgs: [...(config.extraArgs ?? []), ...compiled.extraArgs],
  }
}

/** A mis-typed `WORCA_OMP_GUARDRAILS` falls back to `normal`, but the operator
 *  must be able to see that: the server logs this warning once at startup. */
export const guardrailsEnvWarning = (envValue: string | undefined): string | undefined =>
  envValue === undefined || envValue === "" || isGuardrailsMode(envValue)
    ? undefined
    : `WORCA_OMP_GUARDRAILS=${JSON.stringify(envValue)} is not one of permissive|normal|strict — using the default "normal"`
