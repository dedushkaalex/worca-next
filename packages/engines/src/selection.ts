/** How a run's `mock` flag selects an engine (frozen product decision D5): the
 *  mock executor honours `mock: true`; every other run executes through the real
 *  OMP adapter (T5.2). Both selections are accepted now; an unknown persisted
 *  pin is a typed error in the engine router. */
export const ENGINE_SELECTIONS = Object.freeze(["mock", "omp"] as const)
export type EngineSelection = (typeof ENGINE_SELECTIONS)[number]

export const engineSelectionFor = (mock: boolean | undefined): EngineSelection =>
  mock === true ? "mock" : "omp"
