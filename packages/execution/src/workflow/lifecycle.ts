/* eslint-disable max-statements, complexity, max-params -- persistence helpers for one step lifecycle keep the transition+event pair together. */
import {
  StepIdSchema,
  type GraphNode,
  type GraphWire,
  type RunId,
  type StepId,
  type StepState,
} from "@worca-next/contracts"
import type { ArtifactStore } from "../artifact-store.ts"
import {
  ArtifactIdSchema,
  type ArtifactId,
  type ArtifactsRepository,
  type PipelineStep,
  type RunEventsRepository,
  type RunsRepository,
  type StepsRepository,
} from "@worca-next/db"
import { DateTime, Effect, Option, Schema } from "effect"
import type { RunStatusWriter } from "../status-writer.ts"
import type { GraphRunState, NodeExec } from "./scheduler.ts"
import { ensureDirectory, runDir, writeTextFile } from "./store.ts"

export type StepRecord = PipelineStep

export interface LifecycleDeps {
  readonly runs: RunsRepository["Service"]
  readonly steps: StepsRepository["Service"]
  readonly artifacts: ArtifactsRepository["Service"]
  readonly events: RunEventsRepository["Service"]
  readonly writer: RunStatusWriter["Service"]
  readonly store: ArtifactStore["Service"]
}

const newArtifactId = (): ArtifactId => Schema.decodeSync(ArtifactIdSchema)(crypto.randomUUID())
const newStepId = (): StepId => Schema.decodeSync(StepIdSchema)(crypto.randomUUID())

const toNodeState = (state: StepState): "pending" | "running" | "done" | "failed" | "skipped" =>
  state === "cancelled" ? "skipped" : state

export const isTerminal = (state: StepState): boolean =>
  state === "done" || state === "failed" || state === "skipped" || state === "cancelled"

export const workdirOf = (snapshot: { readonly workdirPath?: string }): string =>
  snapshot.workdirPath ?? process.env["WORCA_OMP_CWD"] ?? process.cwd()

/** Persist a step transition and its `step` timeline event (one writer). */
export const recordStep = (
  deps: LifecycleDeps,
  runId: RunId,
  step: StepRecord,
  state: StepState,
  extra: Readonly<Record<string, unknown>> = {},
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const at = yield* DateTime.now

    yield* deps.steps.transition({ id: step.id, state, updatedAt: at }).pipe(Effect.orDie)

    yield* deps.writer
      .record({
        runId,
        nodeExecutionId: step.nodeExecutionId,
        type: "step",
        payload: {
          nodeId: step.nodeId,
          nodeExecutionId: step.nodeExecutionId,
          kind: typeof extra["kind"] === "string" ? extra["kind"] : "node",
          state,
          attempt: step.attempt,
          cycle: step.cycle,
          finishedAt: at,
          ...extra,
        },
      })
      .pipe(Effect.ignore)
  })

export const failRun = (
  deps: LifecycleDeps,
  runId: RunId,
  reason: string,
  code = "EXECUTOR_FAILED",
): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* deps.writer
      .record({ runId, type: "warning", payload: { code, message: reason } })
      .pipe(Effect.ignore)

    yield* deps.writer.transition({ runId, event: "fail" }).pipe(Effect.ignore)
  })

export const skipRemaining = (
  deps: LifecycleDeps,
  runId: RunId,
  records: ReadonlyArray<StepRecord>,
): Effect.Effect<void> =>
  Effect.forEach(
    records,
    (step) => (isTerminal(step.state) ? Effect.void : recordStep(deps, runId, step, "skipped")),
    { discard: true },
  )

export const finishRun = (deps: LifecycleDeps, runId: RunId): Effect.Effect<void> =>
  deps.writer.transition({ runId, event: "finish" }).pipe(Effect.ignore)

/** Materialise ALL node steps for the run (spec §5.2) or load the persisted set
 *  (restart/resume). Steps are keyed by node id for the scheduler. */
export const materialize = (
  deps: LifecycleDeps,
  runId: RunId,
  state: GraphRunState,
  order: ReadonlyArray<GraphNode>,
): Effect.Effect<Map<string, StepRecord>> =>
  Effect.gen(function* () {
    const existing = yield* deps.steps.listByRun(runId).pipe(Effect.orDie)

    if (existing.length > 0) {
      const byNode = new Map(
        existing.map((step) => [step.nodeId ?? step.nodeExecutionId, step] as const),
      )

      for (const step of existing) {
        const exec = state.nodes.get(step.nodeId ?? "")

        if (exec !== undefined && step.state !== "pending") {
          exec.state = toNodeState(step.state)
        }
      }

      return byNode
    }

    const at = yield* DateTime.now

    yield* Effect.forEach(
      order,
      (node) =>
        deps.steps.insert({
          id: newStepId(),
          runId,
          nodeExecutionId: `${node.id}@0`,
          nodeId: node.id,
          state: "pending",
          attempt: 0,
          cycle: 0,
          availableAt: at,
          createdAt: at,
          updatedAt: at,
        }),
      { discard: true },
    ).pipe(Effect.orDie)

    const created = yield* deps.steps.listByRun(runId).pipe(Effect.orDie)

    return new Map(created.map((step) => [step.nodeId ?? step.nodeExecutionId, step] as const))
  })

/** Rebuild fired ports/outcome from the step timeline after a restart. */
export const replay = (
  deps: LifecycleDeps,
  runId: RunId,
  state: GraphRunState,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const history = yield* deps.events.listByRun(runId).pipe(Effect.orDie)

    for (const event of history) {
      if (event.type !== "step") {
        continue
      }

      const payload = event.payload as Record<string, unknown>
      const nodeId = payload["nodeId"]
      const exec = typeof nodeId === "string" ? state.nodes.get(nodeId) : undefined

      if (exec === undefined) {
        continue
      }

      replayPorts(payload, exec)
      applyReplayOutcome(payload, exec)
    }
  })

const replayPorts = (payload: Readonly<Record<string, unknown>>, exec: NodeExec): void => {
  const fired = Array.isArray(payload["firedPorts"]) ? payload["firedPorts"] : []
  const paths = payload["firedPaths"]

  for (const portId of fired) {
    if (typeof portId !== "string") {
      continue
    }

    const path = recordOf(paths)?.[portId]

    if (typeof path === "string") {
      exec.fired.set(portId, path)
    }
  }
}

const applyReplayOutcome = (payload: Readonly<Record<string, unknown>>, exec: NodeExec): void => {
  if (typeof payload["outcome"] === "string") {
    exec.outcome = payload["outcome"]
  }

  if (payload["blocking"] === true) {
    exec.blocking = true
  }
}

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined

/** Write `<run>/task.md` (the Original request as the task output) + its artifact
 *  row; returns the absolute path. */
export const registerTask = (
  deps: LifecycleDeps,
  runId: RunId,
  root: string,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const found = yield* deps.runs.findById(runId).pipe(Effect.orDie)
    const prompt = Option.isSome(found) ? found.value.prompt : ""
    const file = `${runDir(root, runId)}/task.md`

    yield* Effect.promise(async () => {
      await ensureDirectory(runDir(root, runId))
      await writeTextFile(file, prompt)
    })

    const bytes = new Uint8Array(Buffer.from(prompt, "utf8"))

    const stored = yield* deps.store
      .write({
        runId,
        nodeExecutionId: null,
        attempt: 0,
        kind: "task",
        filename: "task",
        mediaType: "text/markdown",
        bytes,
      })
      .pipe(Effect.orDie)

    const at = yield* DateTime.now

    yield* deps.artifacts
      .insert({
        id: newArtifactId(),
        runId,
        nodeExecutionId: null,
        kind: "task",
        mediaType: "text/markdown",
        byteSize: stored.byteSize,
        sha256: stored.sha256,
        attempt: 0,
        storageRef: stored.storageRef,
        createdAt: at,
      })
      .pipe(Effect.ignore)

    return file
  })

/** Delivered upstream inputs of one node, in wire declaration order. */
export const upstreamOf = (
  incoming: ReadonlyMap<string, ReadonlyArray<GraphWire>>,
  state: GraphRunState,
  nodeId: string,
) =>
  (incoming.get(nodeId) ?? []).flatMap((wire) => {
    if (state.edges.get(wire.id) !== "delivered") {
      return []
    }

    const source = state.nodes.get(wire.from.node)
    const path = source?.fired.get(wire.from.port) ?? ""
    const port = source?.ports?.outputs.find((candidate) => candidate.id === wire.from.port)

    return port === undefined ? [] : [{ port, path }]
  })
