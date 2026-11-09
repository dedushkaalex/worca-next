import type { GuardrailsMode, RunId } from "@worca-next/contracts"
import { Context, Layer } from "effect"

/** Per-run guardrail modes chosen at create time.
 *
 *  M1 durability choice: an in-memory store, not a DB column. Runs are not
 *  recovered after a server restart (the execution seam is non-durable,
 *  T5.1b-2), and a restarted process cannot resume an OMP session it did not
 *  start; new runs then fall back to `WORCA_OMP_GUARDRAILS`/`normal`. The mode is
 *  read once when the engine session starts, so a run's guardrails are fixed
 *  for its lifetime. The store is a `Context.Service`, provided by the
 *  composition root, so tests substitute their own instance instead of sharing
 *  process-global state. */
export interface GuardrailModesService {
  /** The mode for runs that do not name one (from `WORCA_OMP_GUARDRAILS`). */
  readonly defaultMode: GuardrailsMode
  readonly record: (runId: RunId, mode: GuardrailsMode) => void
  /** Omitted when this process did not create the run (e.g. after a restart). */
  readonly lookup: (runId: RunId) => GuardrailsMode | undefined
}

export class GuardrailModes extends Context.Service<GuardrailModes, GuardrailModesService>()(
  "worca/server/GuardrailModes",
) {}

export interface GuardrailModesState {
  readonly service: GuardrailModesService
  readonly layer: Layer.Layer<GuardrailModes>
}

/** One store instance + its layer; tests use it to seed a known default. */
export const makeGuardrailModes = (defaultMode: GuardrailsMode): GuardrailModesState => {
  const modes = new Map<RunId, GuardrailsMode>()

  const service: GuardrailModesService = {
    defaultMode,
    record: (runId, mode) => {
      modes.set(runId, mode)
    },
    lookup: (runId) => modes.get(runId),
  }

  return { service, layer: Layer.succeed(GuardrailModes, service) }
}

export const guardrailModesLayer = (defaultMode: GuardrailsMode): Layer.Layer<GuardrailModes> =>
  makeGuardrailModes(defaultMode).layer
