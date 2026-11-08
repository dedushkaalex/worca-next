/** How a run's `mock` flag selects an engine (frozen product decision D5): the
 *  mock executor honours `mock: true`; any other run needs a real adapter, which
 *  does not exist until T5.2, so the executor answers a typed refusal instead of
 *  silently running a mock (or silently doing nothing). */
export const ENGINE_SELECTIONS = Object.freeze(["mock", "unsupported"] as const)
export type EngineSelection = (typeof ENGINE_SELECTIONS)[number]

export const engineSelectionFor = (mock: boolean | undefined): EngineSelection =>
  mock === true ? "mock" : "unsupported"
