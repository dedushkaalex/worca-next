import { Schema } from "effect"

/** The built-in guardrail sets (T5.3). A guardrail set compiles to OMP
 *  tool/approval configuration; it is **not** a sandbox — OMP still runs with
 *  the server process's permissions and environment. */
export const GUARDRAIL_MODES = Object.freeze(["permissive", "normal", "strict"] as const)
export const GuardrailsModeSchema = Schema.Literals(GUARDRAIL_MODES)
export type GuardrailsMode = typeof GuardrailsModeSchema.Type

/** Default when neither the run nor `WORCA_OMP_GUARDRAILS` selects one. */
export const DEFAULT_GUARDRAILS: GuardrailsMode = "normal"

export const isGuardrailsMode = (value: string | undefined): value is GuardrailsMode =>
  value !== undefined && (GUARDRAIL_MODES as readonly string[]).includes(value)
