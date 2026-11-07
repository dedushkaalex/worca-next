/** Script sidecar v2 vocabulary (V22). Mirrors the baseline `script-meta.mjs`:
 *  one table for the param types a sidecar may declare and one for the subset a
 *  wire may set — `command`/`code` are what the card RUNS, so they stay behind
 *  the inspector and the import receipt and are never authored by a wire.
 *  This is the V22 validation subset; the full sidecar Schema contract is T1.7. */

/** Param value types a script sidecar may declare (baseline `PARAM_TYPES`). */
export const PARAM_TYPES: readonly string[] = Object.freeze([
  "string",
  "number",
  "boolean",
  "enum",
  "command",
  "code",
] as const)

/** Param types a WIRE may set: baseline `WIRABLE_PARAM_TYPES`. */
export const WIRABLE_PARAM_TYPES: readonly string[] = Object.freeze(
  PARAM_TYPES.filter((type) => type !== "command" && type !== "code"),
)

/** The engine-owned `params` input a placed script card opts into with
 *  `config.paramsPort`. Deliberately NOT `synthetic` — that flag means "the
 *  await gate"; `engine` only marks the port as not the script's own. */
export const PARAMS_PORT = Object.freeze({
  id: "params",
  type: "json",
  required: false,
  engine: "params",
} as const)

/** Baseline `MIN_TIMEOUT_MS`: a sub-second timeout is configuration noise. */
export const MIN_TIMEOUT_MS = 1000
/** Baseline `MAX_TIMEOUT_MS`: 24 h. A timer delay above 2^31-1 ms overflows and
 *  fires after ONE millisecond, so the cap stays far below that. */
export const MAX_TIMEOUT_MS = 86400000

/** One param a sidecar declares (the subset V22 validates `config.params`
 *  against; the full sidecar normalizer is T1.7). */
export interface ScriptParamDecl {
  readonly id: string
  readonly type: string
  readonly required: boolean
  readonly options?: readonly string[]
  readonly default?: unknown
}
