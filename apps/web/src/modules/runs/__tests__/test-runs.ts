import type { Run, RunStatus } from "../lib/run"

const BASE = new Date("2026-11-08T10:00:00.000Z")

const at = (minutes: number): Date => new Date(BASE.getTime() + minutes * 60_000)

export const makeRun = (overrides: Partial<Run> & { readonly id: string }): Run => ({
  title: `Run ${overrides.id}`,
  status: "waiting" satisfies RunStatus,
  createdAt: at(0),
  updatedAt: at(0),
  ...overrides,
})

export const makeRuns = (
  count: number,
  status: RunStatus,
  overrides?: Partial<Run>,
): ReadonlyArray<Run> =>
  Array.from({ length: count }, (_, index) =>
    makeRun({
      id: `run-${String(index).padStart(2, "0")}`,
      title: `Run ${index}`,
      status,
      createdAt: at(index),
      updatedAt: at(index),
      ...overrides,
    }),
  )
