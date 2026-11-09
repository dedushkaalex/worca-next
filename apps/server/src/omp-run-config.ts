import type { GuardrailsMode, RunId } from "@worca-next/contracts"
import {
  OMP_THINKING_LEVELS,
  applyGuardrails,
  guardrailsModeOf,
  type OmpConfig,
} from "@worca-next/engines"
import { join } from "node:path"

const value = (env: NodeJS.ProcessEnv, key: string): string | undefined => {
  const raw = env[key]

  return raw === undefined || raw.trim().length === 0 ? undefined : raw.trim()
}

const numberValue = (env: NodeJS.ProcessEnv, key: string): number | undefined => {
  const raw = value(env, key)
  const parsed = raw === undefined ? undefined : Number(raw)

  return parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined
}

type Thinking = NonNullable<OmpConfig["thinking"]>

const isThinking = (raw: string): raw is Thinking =>
  (OMP_THINKING_LEVELS as readonly string[]).includes(raw)

const thinkingValue = (env: NodeJS.ProcessEnv): Thinking | undefined => {
  const raw = value(env, "WORCA_OMP_THINKING")

  return raw !== undefined && isThinking(raw) ? raw : undefined
}

const compact = (input: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(input).filter(([, item]) => item !== undefined))

/** Environment-driven OMP config for one run (documented in
 *  docs/domain/omp-adapter.md#wiring). The session dir is always per run, so
 *  two runs can never share OMP session storage. */
export interface OmpRunConfigOptions {
  readonly baseCwd?: string | undefined
  /** The per-run guardrail set recorded at create time. */
  readonly guardrails?: GuardrailsMode | undefined
}

export const ompConfigForRun = (
  runId: RunId,
  env: NodeJS.ProcessEnv = process.env,
  options: OmpRunConfigOptions = {},
): OmpConfig => {
  const cwd = value(env, "WORCA_OMP_CWD") ?? options.baseCwd ?? process.cwd()
  const sessionRoot = value(env, "WORCA_OMP_SESSION_DIR") ?? join(cwd, ".worca", "sessions")
  const storeDir = value(env, "WORCA_STORE_DIR")
  const mode = guardrailsModeOf(options.guardrails, value(env, "WORCA_OMP_GUARDRAILS"))

  return applyGuardrails(
    compact({
      cwd,
      sessionDir: join(sessionRoot, runId),
      model: value(env, "WORCA_OMP_MODEL"),
      smol: value(env, "WORCA_OMP_SMOL"),
      slow: value(env, "WORCA_OMP_SLOW"),
      plan: value(env, "WORCA_OMP_PLAN"),
      thinking: thinkingValue(env),
      maxTime: value(env, "WORCA_OMP_MAX_TIME"),
      maxCost: numberValue(env, "WORCA_OMP_MAX_COST"),
      // Node output paths live under the artifact store, which is outside the
      // run workspace; OMP must be allowed to write there (`--add-dir`).
      extraArgs: storeDir === undefined ? undefined : ["--add-dir", storeDir],
    }),
    mode,
  )
}

/** The factory the server composition uses: environment config plus the
 *  guardrail set recorded for the run (per-run wins over WORCA_OMP_GUARDRAILS). */
export const ompConfigForServerRun = (
  runId: RunId,
  mode: GuardrailsMode | undefined,
  options: {
    readonly env?: NodeJS.ProcessEnv | undefined
    readonly baseCwd?: string | undefined
  } = {},
): OmpConfig =>
  ompConfigForRun(runId, options.env ?? process.env, {
    baseCwd: options.baseCwd ?? process.cwd(),
    guardrails: mode,
  })
