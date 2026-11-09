import { DateTime } from "effect"
import type { ArtifactDto, RunDto, RunEventDto, RunStatus, StepDto } from "@worca-next/contracts"
import { seedEvidence } from "./evidence-fixtures"
import { buildEventDto, buildRunDto, buildStepDto, newWorkflowId } from "./fixtures"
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
  steps: new Map<string, StepDto[]>(),
  stepsStartedAt: new Map<string, DateTime.Utc>(),
  stepsProgress: new Map<string, number>(),
  events: new Map<string, RunEventDto[]>(),
  artifacts: new Map<string, ArtifactDto[]>(),
  artifactContent: new Map<string, string>(),
  eventsAdvanced: new Set<string>(),
  eventsStartedAt: new Map<string, DateTime.Utc>(),
  toggles: INITIAL_TOGGLES,
}

export const resetStore = (): void => {
  state.runs.clear()
  state.pollStartedAt.clear()
  state.steps.clear()
  state.stepsStartedAt.clear()
  state.stepsProgress.clear()
  state.events.clear()
  state.artifacts.clear()
  state.artifactContent.clear()
  state.eventsAdvanced.clear()
  state.eventsStartedAt.clear()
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
  /** Seeds a 3-node workflow run with progressing steps (T6.2c-1). */
  readonly workflow?: boolean | undefined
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
      ...(input.workflow === true
        ? { workflowId: newWorkflowId(), graphSnapshotHash: "sha256:mock-workflow" }
        : {}),
    })

    state.runs.set(run.id, run)

    if (input.workflow === true) {
      const workflowCreatedAt = DateTime.makeUnsafe(new Date())
      const nodes = ["plan", "implement", "review"]

      state.steps.set(
        run.id,
        nodes.map((nodeId, index) =>
          buildStepDto({
            runId: run.id,
            nodeId,
            createdAt: workflowCreatedAt,
            updatedAt: workflowCreatedAt,
            state: index === 0 ? "running" : "pending",
          }),
        ),
      )

      seedEvidence(run.id, workflowCreatedAt, {
        events: state.events,
        artifacts: state.artifacts,
        artifactContent: state.artifactContent,
      })
    }

    return run
  })

export const listEvents = (
  id: string,
  after?: number,
  limit = 50,
): ReadonlyArray<RunEventDto> | undefined => {
  const run = runById(id)

  if (run === undefined) {
    return undefined
  }

  const events = state.events.get(id) ?? []
  const startedAt = state.stepsStartedAt.get(id)

  if (startedAt !== undefined && !state.eventsAdvanced.has(id)) {
    const elapsedMs =
      DateTime.toEpochMillis(DateTime.makeUnsafe(new Date())) - DateTime.toEpochMillis(startedAt)

    if (elapsedMs >= Math.max(1, state.toggles.pollWindowMs)) {
      const sequence = (events.at(-1)?.sequence ?? -1) + 1

      events.push(
        buildEventDto({
          runId: run.id,
          sequence,
          type: "warning",
          payload: { code: "MOCK_PROGRESS", message: "Executor is still running." },
        }),
      )

      state.eventsAdvanced.add(id)
    }
  }

  return events.filter((event) => after === undefined || event.sequence > after).slice(0, limit)
}

export const listArtifacts = (id: string): ReadonlyArray<ArtifactDto> | undefined =>
  runById(id) === undefined ? undefined : [...(state.artifacts.get(id) ?? [])]

export const artifactContentOf = (runId: string, artifactId: string): string | undefined => {
  const artifact = (state.artifacts.get(runId) ?? []).find((row) => row.id === artifactId)

  return artifact === undefined ? undefined : state.artifactContent.get(artifact.id)
}

export const artifactById = (runId: string, artifactId: string): ArtifactDto | undefined =>
  (state.artifacts.get(runId) ?? []).find((row) => row.id === artifactId)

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

/** Ordered steps for a run; a workflow run progresses one step per poll window.
 *  The first observation starts the window (`running`), then each window marks
 *  the running step `done` and starts the next one. */
type StepStateInput = {
  readonly runStatus: RunStatus
  readonly index: number
  readonly doneCount: number
  readonly paused: boolean
}

const stepStateAt = ({ runStatus, index, doneCount, paused }: StepStateInput): StepDto["state"] => {
  if (runStatus === "done") {
    return "done"
  }

  if (runStatus === "failed" || runStatus === "cancelled") {
    if (index < doneCount) {
      return "done"
    }

    return index === doneCount ? runStatus : "pending"
  }

  if (index < doneCount) {
    return "done"
  }

  if (index === doneCount) {
    return paused ? "pending" : "running"
  }

  return "pending"
}

const advanceProgress = (id: string, stepsLength: number, now: DateTime.Utc): number => {
  const progress = state.stepsProgress.get(id) ?? 0
  const startedAt = state.stepsStartedAt.get(id)

  const elapsedMs =
    startedAt === undefined ? 0 : DateTime.toEpochMillis(now) - DateTime.toEpochMillis(startedAt)

  const windows = Math.floor(elapsedMs / Math.max(1, state.toggles.pollWindowMs))
  const next = Math.min(stepsLength, progress + windows)

  if (windows > 0 || startedAt === undefined) {
    state.stepsProgress.set(id, next)
    state.stepsStartedAt.set(id, now)
  }

  return next
}

export const listSteps = (id: string): ReadonlyArray<StepDto> | undefined => {
  const run = runById(id)

  if (run === undefined) {
    return undefined
  }

  const steps = state.steps.get(id)

  if (steps === undefined) {
    return []
  }

  const now = DateTime.makeUnsafe(new Date())
  const paused = run.status === "paused"
  const terminal = run.status === "done" || run.status === "failed" || run.status === "cancelled"

  const doneCount =
    paused || terminal ? (state.stepsProgress.get(id) ?? 0) : advanceProgress(id, steps.length, now)

  return steps.map((step, index) => {
    const stepState = stepStateAt({ runStatus: run.status, index, doneCount, paused })

    return Object.assign({}, step, {
      state: stepState,
      updatedAt: stepState === "pending" ? step.createdAt : now,
    })
  })
}

const PAUSABLE: ReadonlySet<RunStatus> = new Set(["starting", "working", "needs-you"])

export type ControlResult =
  | { readonly ok: true; readonly run: StoredRun }
  | { readonly ok: false; readonly reason: "missing" | "conflict"; readonly status?: RunStatus }

export const pauseRun = (id: string): ControlResult => {
  const run = runById(id)

  if (run === undefined) {
    return { ok: false, reason: "missing" }
  }

  if (!PAUSABLE.has(run.status)) {
    return { ok: false, reason: "conflict", status: run.status }
  }

  const current = listSteps(id)
  const done = current?.filter((step) => step.state === "done").length ?? 0
  const next = transition(run, "paused")

  state.stepsProgress.set(id, done)

  return { ok: true, run: next }
}

export const resumeRun = (id: string): ControlResult => {
  const run = runById(id)

  if (run === undefined) {
    return { ok: false, reason: "missing" }
  }

  if (run.status !== "paused") {
    return { ok: false, reason: "conflict", status: run.status }
  }

  const now = DateTime.makeUnsafe(new Date())
  const next: StoredRun = { ...run, status: "waiting", updatedAt: now }

  state.runs.set(id, next)
  state.stepsStartedAt.set(id, now)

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
