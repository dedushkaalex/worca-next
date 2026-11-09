/* eslint-disable max-lines, max-nested-callbacks, no-underscore-dangle, no-await-in-loop, no-promise-executor-return, no-unsafe-optional-chaining, require-array-sort-compare, strict-void-return, import/no-duplicates, max-lines-per-function -- Effect test harness: layer/test.effect/Effect.gen + a scripted fake engine concentrate nesting in the fixture. */
import type { EngineEvent, EngineRequest, GraphTemplate, RunId } from "@worca-next/contracts"
import {
  ArtifactsRepository,
  RunEventsRepository,
  RunsRepository,
  StepsRepository,
} from "@worca-next/db"
import { newRun } from "@worca-next/domain"
import { EngineAdapter, type EngineAdapterPort } from "@worca-next/engines"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Layer, Stream } from "effect"
import * as Fiber from "effect/Fiber"
import { mkdir, writeFile } from "node:fs/promises"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll } from "vitest"
import {
  AgentRegistry,
  ArtifactStore,
  ExecutionIds,
  RunStatusWriter,
  WorkflowExecutor,
} from "../index.ts"

const RUN_STORE = mkdtempSync(join(tmpdir(), "worca-executor-store-"))
process.env["WORCA_RUN_STORE"] = RUN_STORE

afterAll(() => {
  rmSync(RUN_STORE, { recursive: true, force: true })
})

const port = (id: string, type: "md" | "json" = "md", required = false) => ({
  id,
  type,
  ...(required ? { required: true } : {}),
})

const AGENT_SEED = {
  agents: [
    {
      key: "planner",
      body: "You are the planner. Produce a plan.",
      meta: {
        metaVersion: 2,
        key: "planner",
        displayName: "Planner",
        runnerType: "producer",
        inputs: [port("task", "md", true)],
        outputs: [port("plan")],
      },
    },
    {
      key: "implementer",
      body: "You are the implementer. Implement the plan.",
      meta: {
        metaVersion: 2,
        key: "implementer",
        displayName: "Implementer",
        runnerType: "producer",
        inputs: [port("plan", "md", true)],
        outputs: [port("result")],
      },
    },
  ],
}

const graph = (): GraphTemplate => ({
  version: 2,
  nodes: [
    { id: "n_task", kind: "task", x: 0, y: 0 },
    { id: "n_planner", kind: "agent", key: "planner", x: 10, y: 0 },
    { id: "n_impl", kind: "agent", key: "implementer", x: 20, y: 0 },
    { id: "n_end", kind: "end", x: 30, y: 0 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_planner", port: "task" } },
    { id: "w2", from: { node: "n_planner", port: "plan" }, to: { node: "n_impl", port: "plan" } },
    { id: "w3", from: { node: "n_impl", port: "result" }, to: { node: "n_end", port: "result" } },
  ],
})

interface Behavior {
  readonly outcome: "success" | "failed" | "missing"
  readonly failNode?: string
  readonly delayMs?: number
  readonly sessionRef?: boolean
}

interface EngineState {
  readonly prompts: string[]
  active: number
  maxActive: number
  aborted: boolean
}

const outputPaths = (prompt: string): ReadonlyArray<{ portId: string; path: string }> =>
  [...prompt.matchAll(/^- Write \*\*(.+?)\*\* \(.+?\) to: (.+)$/gmu)].map((match) => ({
    portId: match[1] ?? "",
    path: match[2] ?? "",
  }))

const nodeIdOf = (prompt: string): string =>
  /^- node: (n_[A-Za-z0-9_]+)/mu.exec(prompt)?.[1] ?? "unknown"

const writeOutputs = async (prompt: string): Promise<void> => {
  for (const output of outputPaths(prompt)) {
    await mkdir(dirname(output.path), { recursive: true })
    const content =
      output.portId === "verdict"
        ? JSON.stringify({ issues: [], summary: "clean" })
        : output.path.endsWith(".json")
          ? JSON.stringify({ ok: true })
          : `${output.portId} content`

    await writeFile(output.path, content, "utf8")
  }
}

const doneEvent = (behavior: Behavior, nodeId: string): EngineEvent => {
  if (behavior.failNode === nodeId) {
    return { _tag: "done", outcome: "failed", message: "scripted failure" }
  }

  if (behavior.outcome === "missing") {
    return { _tag: "done", outcome: "done", message: "done without an outcome block" }
  }

  return {
    _tag: "done",
    outcome: "done",
    message: `\`\`\`json\n${JSON.stringify({ outcome: "success", summary: `node ${nodeId} ok` })}\n\`\`\``,
  }
}

const engineLayer = (state: EngineState, behavior: Behavior): Layer.Layer<EngineAdapter> =>
  Layer.succeed(EngineAdapter, {
    name: "fake",
    capabilities: { resume: false, stream: true, abort: true },
    start: (request: EngineRequest): Stream.Stream<EngineEvent> =>
      Stream.fromEffect(
        Effect.promise(async () => {
          state.prompts.push(request.prompt)
          state.aborted = false
          state.active += 1
          state.maxActive = Math.max(state.maxActive, state.active)

          try {
            if ((behavior.delayMs ?? 0) > 0) {
              await new Promise((resolve) => setTimeout(resolve, behavior.delayMs))
            }

            if (state.aborted) {
              return { done: { _tag: "done", outcome: "cancelled" } satisfies EngineEvent }
            }

            await writeOutputs(request.prompt)

            return {
              done: doneEvent(behavior, nodeIdOf(request.prompt)),
              ...(behavior.sessionRef === true
                ? {
                    session: {
                      _tag: "artifact",
                      name: "omp.session",
                      path: `/tmp/omp-session-${nodeIdOf(request.prompt)}.json`,
                      kind: "session",
                    } satisfies EngineEvent,
                  }
                : {}),
            }
          } finally {
            state.active -= 1
          }
        }),
      ).pipe(
        Stream.flatMap((result) =>
          Stream.fromIterable(
            result.session === undefined ? [result.done] : [result.session, result.done],
          ),
        ),
      ),
    abort: () =>
      Effect.sync(() => {
        state.aborted = true
      }),
  } satisfies EngineAdapterPort)

const base = Layer.mergeAll(
  RunsRepository.layerMemory,
  StepsRepository.layerMemory,
  ArtifactsRepository.layerMemory,
  RunEventsRepository.layerMemory,
  ExecutionIds.layer,
  ArtifactStore.layerMemory,
)

const testLayer = (
  state: EngineState,
  behavior: Behavior,
): Layer.Layer<
  | WorkflowExecutor
  | RunsRepository
  | StepsRepository
  | ArtifactsRepository
  | RunEventsRepository
  | ArtifactStore
  | RunStatusWriter
> => {
  const writer = RunStatusWriter.layer.pipe(Layer.provideMerge(base))
  const services = Layer.mergeAll(
    base,
    writer,
    engineLayer(state, behavior),
    AgentRegistry.layerMemory(AGENT_SEED),
  )

  return WorkflowExecutor.layer.pipe(Layer.provideMerge(services))
}

const newState = (): EngineState => ({ prompts: [], active: 0, maxActive: 0, aborted: false })

const seedRun = (runs: RunsRepository["Service"]): Effect.Effect<RunId> =>
  Effect.gen(function* () {
    const at = yield* DateTime.now
    const run = newRun("Build feature X", { now: at })

    yield* runs
      .insertExecution({
        run,
        engine: "mock",
        graphSnapshotHash: "a".repeat(64),
        graphSnapshot: graph(),
      })
      .pipe(Effect.orDie)

    return run.id
  })

const sleepReal = (ms: number): Effect.Effect<void> =>
  Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

/** Poll a predicate with real time (the backend/executor fibers are detached). */
const waitFor = (
  predicate: () => Effect.Effect<boolean>,
  timeoutMs = 1000,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      if (yield* predicate()) {
        return true
      }

      yield* sleepReal(10)
    }

    return false
  })

const fanOutGraph = (): GraphTemplate => ({
  version: 2,
  nodes: [
    { id: "n_task", kind: "task", x: 0, y: 0 },
    { id: "n_a", kind: "agent", key: "planner", x: 10, y: 0 },
    { id: "n_b", kind: "agent", key: "planner", x: 10, y: 10 },
    { id: "n_or", kind: "or", x: 20, y: 5 },
    { id: "n_end", kind: "end", x: 30, y: 5 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_a", port: "task" } },
    { id: "w2", from: { node: "n_task", port: "task" }, to: { node: "n_b", port: "task" } },
    { id: "w3", from: { node: "n_a", port: "plan" }, to: { node: "n_or", port: "in1" } },
    { id: "w4", from: { node: "n_b", port: "plan" }, to: { node: "n_or", port: "in2" } },
    { id: "w5", from: { node: "n_or", port: "out" }, to: { node: "n_end", port: "result" } },
  ],
})

layer(testLayer(newState(), { outcome: "success", sessionRef: true }))(
  "workflow executor v1",
  (test) => {
    test.effect("runs a 3-node DAG to done with steps, events, artifacts and prompts", () =>
      Effect.gen(function* () {
        const runs = yield* RunsRepository
        const steps = yield* StepsRepository
        const artifacts = yield* ArtifactsRepository
        const events = yield* RunEventsRepository
        const executor = yield* WorkflowExecutor

        const id = yield* seedRun(runs)

        yield* executor.run(id)

        const finished = yield* runs.findById(id)
        assert.isTrue(finished._tag === "Some")
        assert.strictEqual(finished._tag === "Some" ? finished.value.status : "missing", "done")

        const allSteps = yield* steps.listByRun(id)

        assert.deepStrictEqual(allSteps.map((step) => [step.nodeId, step.state]).toSorted(), [
          ["n_end", "done"],
          ["n_impl", "done"],
          ["n_planner", "done"],
          ["n_task", "done"],
        ])
        assert.strictEqual(new Set(allSteps.map((step) => step.nodeExecutionId)).size, 4)

        const timeline = yield* events.listByRun(id)
        const stepEvents = timeline.filter((event) => event.type === "step")

        assert.isTrue(stepEvents.length >= 6)
        assert.isTrue(
          stepEvents.some((event) => (event.payload as { state?: string }).state === "running"),
        )
        assert.isTrue(stepEvents.every((event) => event.nodeExecutionId !== undefined))

        const artifactsOfRun = yield* artifacts.listByRun(id)

        assert.isTrue(artifactsOfRun.some((artifact) => artifact.kind === "task"))
        assert.isTrue(artifactsOfRun.some((artifact) => artifact.kind === "output"))
        assert.isTrue(artifactsOfRun.some((artifact) => artifact.kind === "log"))
        assert.isTrue(artifactsOfRun.some((artifact) => artifact.kind === "session"))
        assert.isTrue(
          artifactsOfRun.every((artifact) => artifact.storageRef.startsWith(`runs/${id}/`)),
        )
        assert.isTrue(artifactsOfRun.every((artifact) => !artifact.storageRef.startsWith("/")))

        const store = yield* ArtifactStore
        const output = artifactsOfRun.find((artifact) => artifact.kind === "output")

        assert.isDefined(output)

        if (output !== undefined) {
          assert.isTrue((yield* store.read(output.storageRef)).byteLength > 0)
        }
      }),
    )
  },
)

layer(testLayer(newState(), { outcome: "success", delayMs: 30 }))(
  "workflow executor v1 — cancel/pause",
  (test) => {
    test.effect("cancel mid-run marks the running step cancelled/skipped", () =>
      Effect.gen(function* () {
        const runs = yield* RunsRepository
        const steps = yield* StepsRepository
        const executor = yield* WorkflowExecutor

        const id = yield* seedRun(runs)
        const fiber = yield* Effect.forkChild(executor.run(id))

        assert.isTrue(
          yield* waitFor(() =>
            Effect.map(steps.listByRun(id).pipe(Effect.orDie), (all) =>
              all.some((step) => step.state === "running"),
            ),
          ),
        )
        yield* executor.cancel(id)
        yield* Fiber.join(fiber)

        const allSteps = yield* steps.listByRun(id)
        const planner = allSteps.find((step) => step.nodeId === "n_planner")

        assert.isTrue(
          allSteps.every((step) => ["done", "failed", "skipped", "cancelled"].includes(step.state)),
        )
        assert.isTrue(planner?.state === "cancelled" || planner?.state === "skipped")
      }),
    )
  },
)

const PAUSE_STATE = newState()

layer(testLayer(PAUSE_STATE, { outcome: "success" }))(
  "workflow executor v1 — pause seam",
  (test) => {
    test.effect("pause stops scheduling; resume finishes the run", () =>
      Effect.gen(function* () {
        const runs = yield* RunsRepository
        const steps = yield* StepsRepository
        const executor = yield* WorkflowExecutor

        const id = yield* seedRun(runs)

        yield* executor.pause(id)
        yield* executor.run(id)

        const paused = yield* steps.listByRun(id)

        assert.isTrue(paused.length > 0 && paused.every((step) => step.state === "pending"))

        yield* executor.resume(id)

        const finished = yield* runs.findById(id)

        assert.strictEqual(finished._tag === "Some" ? finished.value.status : "missing", "done")
      }),
    )
  },
)

const CONCURRENT_STATE = newState()

layer(testLayer(CONCURRENT_STATE, { outcome: "success", delayMs: 15 }))(
  "workflow executor v1 — bounded parallelism",
  (test) => {
    test.effect("runs independent ready nodes concurrently up to WORCA_EXECUTOR_MAX_PARALLEL", () =>
      Effect.gen(function* () {
        const runs = yield* RunsRepository
        const state = CONCURRENT_STATE
        const executor = yield* WorkflowExecutor
        const previous = process.env["WORCA_EXECUTOR_MAX_PARALLEL"]

        process.env["WORCA_EXECUTOR_MAX_PARALLEL"] = "2"

        const at = yield* DateTime.now
        const run = newRun("fan out", { now: at })

        yield* runs.insertExecution({
          run,
          engine: "mock",
          graphSnapshotHash: "b".repeat(64),
          graphSnapshot: fanOutGraph(),
        })
        yield* executor.run(run.id)

        if (previous === undefined) {
          delete process.env["WORCA_EXECUTOR_MAX_PARALLEL"]
        } else {
          process.env["WORCA_EXECUTOR_MAX_PARALLEL"] = previous
        }

        assert.strictEqual(state.maxActive, 2)
      }),
    )
  },
)

layer(testLayer(newState(), { outcome: "missing" }))(
  "workflow executor v1 — missing outcome",
  (test) => {
    test.effect("records a failed step with MISSING_OUTCOME", () =>
      Effect.gen(function* () {
        const runs = yield* RunsRepository
        const events = yield* RunEventsRepository
        const executor = yield* WorkflowExecutor

        const id = yield* seedRun(runs)

        yield* executor.run(id)

        const timeline = yield* events.listByRun(id)
        const failed = timeline.find(
          (event) =>
            event.type === "step" && (event.payload as { state?: string }).state === "failed",
        )

        assert.isDefined(failed)
        assert.strictEqual((failed?.payload as { reason?: string }).reason, "MISSING_OUTCOME")
      }),
    )
  },
)

const taskEndGraph = (): GraphTemplate => ({
  version: 2,
  nodes: [
    { id: "n_task", kind: "task", x: 0, y: 0 },
    { id: "n_end", kind: "end", x: 10, y: 0 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_end", port: "result" } },
  ],
})

layer(testLayer(newState(), { outcome: "success" }))(
  "workflow executor v1 — backend-claimed start",
  (test) => {
    test.effect("moves a run already claimed as starting through working and finishes it", () =>
      Effect.gen(function* () {
        const runs = yield* RunsRepository
        const writer = yield* RunStatusWriter
        const executor = yield* WorkflowExecutor
        const at = yield* DateTime.now
        const run = newRun("Task-only graph", { now: at })

        yield* runs
          .insertExecution({
            run,
            engine: "mock",
            graphSnapshotHash: "b".repeat(64),
            graphSnapshot: taskEndGraph(),
          })
          .pipe(Effect.orDie)

        yield* writer.transition({ runId: run.id, event: "start" })
        yield* executor.run(run.id)

        const finished = yield* runs.findById(run.id)

        assert.strictEqual(finished._tag === "Some" ? finished.value.status : "missing", "done")
      }),
    )
  },
)
