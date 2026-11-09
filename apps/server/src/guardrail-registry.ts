import type { GuardrailsMode } from "@worca-next/contracts"

/** Per-run guardrail modes chosen at create time.
 *
 *  M1 durability choice: this is an in-memory map, not a DB column. Runs are
 *  not recovered after a server restart (the execution seam is non-durable,
 *  T5.1b-2), and a restarted process cannot resume an OMP session it did not
 *  start; the env default (`WORCA_OMP_GUARDRAILS`) applies to new runs only.
 *  The mode is read once when the engine session starts, so a run's guardrails
 *  are fixed for its lifetime. */
const modes = new Map<string, GuardrailsMode>()

export const recordGuardrails = (runId: string, mode: GuardrailsMode): void => {
  modes.set(runId, mode)
}

export const guardrailsFor = (runId: string): GuardrailsMode | undefined => modes.get(runId)

/** Test helper: module state must not leak between cases. */
export const resetGuardrails = (): void => {
  modes.clear()
}
