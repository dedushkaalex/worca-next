/** How a run's `mock` flag selects an engine (frozen product decision D5): the
 *  mock executor honours `mock: true`; every other run executes through the real
 *  OMP adapter (T5.2). Both selections are accepted now; an unknown persisted
 *  pin is a typed error in the engine router. */
export const ENGINE_SELECTIONS = Object.freeze(["mock", "omp"] as const)
export type EngineSelection = (typeof ENGINE_SELECTIONS)[number]

export const engineSelectionFor = (mock: boolean | undefined): EngineSelection =>
  mock === true ? "mock" : "omp"

/** The one persisted-pin guard + the one "unknown pin" message used by the
 *  execution backend and the engine router (no duplicated literals). */
export const isEngineSelection = (value: string | undefined): value is EngineSelection =>
  value !== undefined && (ENGINE_SELECTIONS as readonly string[]).includes(value)

export const UNKNOWN_ENGINE_PIN_MESSAGE = "run has no known engine pin (expected 'mock' or 'omp')"
