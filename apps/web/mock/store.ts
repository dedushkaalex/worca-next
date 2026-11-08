import { DateTime } from "effect"
import type { RunDto, RunStatus } from "@worca-next/contracts"
import { buildRunDto } from "./fixtures"
import { INITIAL_TOGGLES } from "./toggles"
import type { MockToggles } from "./toggles"

type StoredRun = RunDto

/** Process-local state of the mock API. `mock-config-server` evaluates the
 *  config module once, so this store survives between requests and gives the
 *  suite the stateful create → list → in-progress → done behaviour. */
const state = {
  runs: new Map<string, StoredRun>(),
  /** When a poll first observed the run working, per run id. */
  pollStartedAt: new Map<string, DateTime.Utc>(),
  toggles: INITIAL_TOGGLES,
}

export const resetStore = (): void => {
  state.runs.clear()
  state.pollStartedAt.clear()
  state.toggles = INITIAL_TOGGLES
}

export const getToggles = (): MockToggles => state.toggles

export const setToggles = (next: Partial<MockToggles>): MockToggles => {
  state.toggles = { ...state.toggles, ...next }

  return state.toggles
}

/** The mock API keeps `createdAt` ascending so the newest run is first.
 *  A list read also advances started runs through the polling window, so a
 *  list-only poller observes `working → done` just like the detail route. */
export const listRuns = (): ReadonlyArray<StoredRun> => {
  for (const run of state.runs.values()) {
    if (run.status === "working") {
      pollRun(run.id)
    }
  }

  return [...state.runs.values()].toSorted(
    (first, second) =>
      DateTime.toEpochMillis(second.createdAt) - DateTime.toEpochMillis(first.createdAt),
  )
}

export const runById = (id: string): StoredRun | undefined => state.runs.get(id)

export type SeedRunInput = {
  readonly prompt: string
  readonly status: RunStatus
  readonly createdAt?: string | undefined
  readonly startedAt?: string | undefined
  readonly finishedAt?: string | undefined
}

const toDate = (value: string | undefined): DateTime.Utc | undefined =>
  value === undefined ? undefined : DateTime.makeUnsafe(new Date(value))

/** Seed control for e2e/dev: creates runs with explicit statuses and
 *  timestamps so sections, sorting and the 25-row cap can be exercised. */
export const seedRuns = (inputs: ReadonlyArray<SeedRunInput>): ReadonlyArray<StoredRun> =>
  inputs.map((input) => {
    const createdAt = toDate(input.createdAt) ?? DateTime.makeUnsafe(new Date())
    const startedAt = toDate(input.startedAt)
    const finishedAt = toDate(input.finishedAt)

    const run = buildRunDto({
      prompt: input.prompt,
      status: input.status,
      createdAt,
      updatedAt: finishedAt ?? startedAt ?? createdAt,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(finishedAt === undefined ? {} : { finishedAt }),
    })

    state.runs.set(run.id, run)

    return run
  })

export const createRun = (prompt: string): StoredRun => {
  const run = buildRunDto({ prompt })
  state.runs.set(run.id, run)

  return run
}

/** Statuses that accept the cancel event (frozen D2). */
const CANCELLABLE: ReadonlySet<RunStatus> = new Set([
  "waiting",
  "starting",
  "working",
  "needs-you",
  "paused",
  "interrupted",
])

export type CancelResult =
  | { readonly ok: true; readonly run: StoredRun }
  | { readonly ok: false; readonly reason: "missing" | "conflict"; readonly status?: RunStatus }

/** Cancel is a lifecycle event: the run becomes `cancelled` and the response
 *  is the authoritative updated DTO; a never-started run gets no `finishedAt`
 *  bookend (D2). */
export const cancelRun = (id: string): CancelResult => {
  const run = runById(id)

  if (run === undefined) {
    return { ok: false, reason: "missing" }
  }

  if (!CANCELLABLE.has(run.status)) {
    return { ok: false, reason: "conflict", status: run.status }
  }

  const now = DateTime.makeUnsafe(new Date())

  const next: StoredRun = {
    ...run,
    status: "cancelled",
    updatedAt: now,
    ...(run.startedAt === undefined ? {} : { finishedAt: now }),
  }

  state.pollStartedAt.delete(id)
  state.runs.set(id, next)

  return { ok: true, run: next }
}

const transition = (run: StoredRun, status: RunStatus): StoredRun => {
  const now = DateTime.makeUnsafe(new Date())

  const next: StoredRun = {
    ...run,
    status,
    updatedAt: now,
    ...(status === "working" ? { startedAt: run.startedAt ?? now } : {}),
    ...(status === "done" ? { finishedAt: now } : {}),
  }

  state.runs.set(next.id, next)

  return next
}

/** Server side of the 3 s polling window: the first poll starts a waiting run,
 *  polls inside the window keep it `working`, and the first poll after the
 *  window finishes it. Progress is per run, so unrelated requests cannot
 *  advance it. */
export const pollRun = (id: string): StoredRun | undefined => {
  const run = runById(id)

  if (run === undefined) {
    return run
  }

  if (run.status === "waiting") {
    state.pollStartedAt.set(id, DateTime.makeUnsafe(new Date()))

    return transition(run, "working")
  }

  // Only an in-progress run advances; failed/cancelled/paused/needs-you must
  // never be "finished" by a poll (the UI stops polling terminal runs anyway).
  if (run.status !== "working") {
    return run
  }

  const now = DateTime.makeUnsafe(new Date())
  const startedAt = state.pollStartedAt.get(id)

  // A seeded `working` run has no first-observation marker yet; record it so
  // the next poll after the window can finish the run like a real poller.
  if (startedAt === undefined) {
    state.pollStartedAt.set(id, now)
  }

  const elapsedMs =
    startedAt === undefined ? 0 : DateTime.toEpochMillis(now) - DateTime.toEpochMillis(startedAt)

  return elapsedMs >= state.toggles.pollWindowMs ? transition(run, "done") : run
}
