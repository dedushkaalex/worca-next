/* eslint-disable max-lines, max-statements, complexity, max-lines-per-function, max-nested-callbacks, max-depth, max-params -- the acyclic executor loop is one readable state machine; the piecewise helpers live in workflow/*. */
import {
  ArtifactIdSchema,
  GraphTemplateSchema,
  type RunId,
  type StepState,
} from "@worca-next/contracts"
import {
  ArtifactsRepository,
  RunEventsRepository,
  RunsRepository,
  StepsRepository,
} from "@worca-next/db"
import { EngineAdapter } from "@worca-next/engines"
import { Context, DateTime, Effect, Layer, Option, Ref, Schema } from "effect"
import { AgentRegistry } from "./agent-registry.ts"
import { ArtifactStore } from "./artifact-store.ts"
import { RunStatusWriter } from "./status-writer.ts"
import {
  failRun,
  finishRun,
  materialize,
  recordStep,
  registerTask,
  replay,
  skipRemaining,
  workdirOf,
  type LifecycleDeps,
  type StepRecord,
} from "./workflow/lifecycle.ts"
import { runWave, type WaveDeps } from "./workflow/node-runner.ts"
import { worktreeDiff } from "./workflow/diff.ts"
import {
  firePorts,
  hasEnded,
  initialRunState,
  planOf,
  readyAgents,
  settleFlow,
  type GraphRunState,
} from "./workflow/scheduler.ts"
import { runStoreRoot } from "./workflow/store.ts"

const captureDiff = (
  runId: RunId,
  workdir: string | undefined,
  storeService: ArtifactStore["Service"],
  artifactsRepo: ArtifactsRepository["Service"],
): Effect.Effect<void> =>
  workdir === undefined
    ? Effect.void
    : Effect.gen(function* () {
        const patch = yield* Effect.promise(() => worktreeDiff(workdir))
        const at = yield* DateTime.now

        if (patch === undefined || patch.trim().length === 0) {
          return
        }

        const bounded =
          patch.length > 2 * 1024 * 1024
            ? `${patch.slice(0, 2 * 1024 * 1024)}\n[worca: diff.patch truncated at 2 MiB]\n`
            : patch

        const bytes = new Uint8Array(Buffer.from(bounded, "utf8"))

        const stored = yield* storeService
          .write({
            runId,
            nodeExecutionId: null,
            attempt: 0,
            kind: "diff",
            filename: "diff.patch",
            mediaType: "text/x-diff",
            bytes,
          })
          .pipe(Effect.orDie)

        yield* artifactsRepo
          .insert({
            id: newArtifactId(),
            runId,
            nodeExecutionId: null,
            kind: "diff",
            mediaType: "text/x-diff",
            byteSize: stored.byteSize,
            sha256: stored.sha256,
            attempt: 0,
            storageRef: stored.storageRef,
            createdAt: at,
          })
          .pipe(
            Effect.tapError((error) =>
              Effect.logWarning("executor.diff-row-failed").pipe(
                Effect.annotateLogs({ runId, error: String(error) }),
              ),
            ),
            Effect.ignore,
          )
      })

const newArtifactId = () => Schema.decodeSync(ArtifactIdSchema)(crypto.randomUUID())

const MAX_PARALLEL_DEFAULT = 1
const MAX_PARALLEL_LIMIT = 8

const parallelOf = (): number => {
  const raw = Number(process.env["WORCA_EXECUTOR_MAX_PARALLEL"])

  return Number.isFinite(raw) && raw > 0
    ? Math.min(Math.trunc(raw), MAX_PARALLEL_LIMIT)
    : MAX_PARALLEL_DEFAULT
}

interface RunControl {
  aborted: boolean
  paused: boolean
}

/** Executor v1: acyclic scheduler over per-node engine sessions (T5.5c). The
 *  scheduler is pure (`workflow/scheduler.ts`); this service owns persistence,
 *  engine sessions, cancel/pause and terminal run transitions. */
export class WorkflowExecutor extends Context.Service<
  WorkflowExecutor,
  {
    readonly run: (runId: RunId) => Effect.Effect<void>
    readonly cancel: (runId: RunId) => Effect.Effect<void>
    readonly pause: (runId: RunId) => Effect.Effect<void>
    readonly resume: (runId: RunId) => Effect.Effect<void>
  }
>()("worca-next/execution/WorkflowExecutor") {
  /** No-graph composition (tests/HTTP layers that never execute snapshots). */
  static readonly disabledLayer: Layer.Layer<WorkflowExecutor> = Layer.succeed(
    WorkflowExecutor,
    WorkflowExecutor.of({
      run: () => Effect.void,
      cancel: () => Effect.void,
      pause: () => Effect.void,
      resume: () => Effect.void,
    }),
  )

  static readonly layer = Layer.effect(
    WorkflowExecutor,
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const steps = yield* StepsRepository
      const artifacts = yield* ArtifactsRepository
      const store = yield* ArtifactStore
      const events = yield* RunEventsRepository
      const writer = yield* RunStatusWriter
      const engine = yield* EngineAdapter
      const registry = yield* AgentRegistry
      const controls = yield* Ref.make(new Map<string, RunControl>())
      const lifecycle: LifecycleDeps = { runs, steps, artifacts, events, writer, store }
      const waveDeps: WaveDeps = { engine, artifacts, store, steps, writer, lifecycle }

      const controlOf = (runId: RunId): Effect.Effect<RunControl> =>
        Effect.map(
          Ref.get(controls),
          (current) => current.get(runId) ?? { aborted: false, paused: false },
        )

      const setControl = (runId: RunId, patch: Partial<RunControl>): Effect.Effect<void> =>
        Ref.update(controls, (current) => {
          const next = new Map(current)

          next.set(runId, { ...(next.get(runId) ?? { aborted: false, paused: false }), ...patch })

          return next
        })

      const transitionStep = (
        runId: RunId,
        records: Map<string, StepRecord>,
        nodeId: string,
        state: StepState,
        extra: Readonly<Record<string, unknown>> = {},
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          const step = records.get(nodeId)

          if (step === undefined) {
            return
          }

          yield* recordStep(lifecycle, runId, step, state, extra)
          records.set(nodeId, { ...step, state })
        })

      const execute = (runId: RunId): Effect.Effect<void> =>
        Effect.gen(function* () {
          const snapshot = yield* runs.snapshotOf(runId).pipe(Effect.orDie)

          if (Option.isNone(snapshot) || snapshot.value.graphSnapshot === undefined) {
            return
          }

          const graph = yield* Schema.decodeUnknownEffect(GraphTemplateSchema)(
            snapshot.value.graphSnapshot,
          ).pipe(Effect.orDie)

          const planned = planOf(graph)

          if (planned.plan === undefined) {
            yield* failRun(
              lifecycle,
              runId,
              `loop graphs are not executable in M2.0: ${(planned.cycle ?? []).join(", ")}`,
              "UNSUPPORTED_GRAPH",
            )

            return
          }

          const plan = planned.plan
          const agents = yield* registry.listAgents
          const byKey = new Map(agents.map((agent) => [agent.key, agent] as const))
          const state = initialRunState(plan, registry.portsFnFor(graph.nodes))
          const records = yield* materialize(lifecycle, runId, state, plan.order)

          const found = yield* runs.findById(runId).pipe(Effect.orDie)
          const prompt = Option.isSome(found) ? found.value.prompt : ""
          const root = runStoreRoot(workdirOf(snapshot.value))

          const boot = {
            root,
            workdir: workdirOf(snapshot.value),
            prompt,
            workflow: snapshot.value.workflowId ?? "prompt-only",
          }

          yield* replay(lifecycle, runId, state)

          // eslint-disable-next-line padding-around-multiline-statements -- settled below
          const settleRestored = Effect.gen(function* () {
            for (const node of plan.order) {
              const exec = state.nodes.get(node.id)
              const step = records.get(node.id)

              if (exec?.state === "running" && step !== undefined) {
                const at = yield* DateTime.now

                yield* steps
                  .transition({ id: step.id, state: "pending", updatedAt: at })
                  .pipe(Effect.orDie)

                records.set(node.id, { ...step, state: "pending" })
                exec.state = "pending"
              }

              if (exec?.state === "done") {
                firePorts(plan, state, node.id, [...exec.fired.keys()], exec.outcome)
              }
            }
          })

          yield* settleRestored

          const taskNode = plan.order.find((node) => node.kind === "task")

          if (taskNode !== undefined) {
            const taskPath = yield* registerTask(lifecycle, runId, root)
            const taskExec = state.nodes.get(taskNode.id)

            if (taskExec !== undefined) {
              taskExec.fired.set("task", taskPath)
            }
          }

          const loop = (current: GraphRunState): Effect.Effect<void> =>
            Effect.gen(function* () {
              const control = yield* controlOf(runId)

              if (control.aborted) {
                yield* skipRemaining(lifecycle, runId, [...records.values()])
                yield* writer.transition({ runId, event: "cancel" }).pipe(Effect.ignore)
                return
              }

              if (control.paused) {
                return
              }

              for (const nodeId of settleFlow(plan, current).changed) {
                const exec = current.nodes.get(nodeId)

                yield* transitionStep(
                  runId,
                  records,
                  nodeId,
                  exec?.state === "skipped" ? "skipped" : "done",
                )
              }

              if (hasEnded(plan, current)) {
                yield* captureDiff(runId, snapshot.value.workdirPath, store, artifacts).pipe(
                  Effect.catchCause((cause) =>
                    Effect.logWarning("executor.diff-capture-failed").pipe(
                      Effect.annotateLogs({ runId, cause: String(cause) }),
                    ),
                  ),
                )

                yield* skipRemaining(lifecycle, runId, [...records.values()])
                yield* finishRun(lifecycle, runId)
                return
              }

              const ready = readyAgents(plan, current)

              if (ready.length === 0) {
                const pending = plan.order.filter(
                  (node) => current.nodes.get(node.id)?.state === "pending",
                )

                if (pending.length === 0) {
                  yield* finishRun(lifecycle, runId)
                  return
                }

                yield* failRun(
                  lifecycle,
                  runId,
                  `quiescent without End; unsatisfied nodes: ${pending.map((node) => node.id).join(", ")}`,
                  "QUIESCED_WITHOUT_END",
                )

                yield* skipRemaining(lifecycle, runId, [...records.values()])

                return
              }

              const outcome = yield* runWave(
                waveDeps,
                {
                  runId,
                  plan,
                  state: current,
                  records,
                  agents: byKey,
                  boot,
                  parallel: parallelOf(),
                },
                ready,
              )

              if (outcome.status === "ok") {
                yield* loop(current)
              }

              if (outcome.status === "cancelled") {
                if ((yield* controlOf(runId)).paused) {
                  // A pause aborts the in-flight sessions; their steps return to
                  // pending (attempt unchanged) and scheduling stops.
                  for (const [nodeId, step] of records) {
                    if (step.state === "running" || step.state === "cancelled") {
                      yield* transitionStep(runId, records, nodeId, "pending", {
                        message: "paused",
                      })
                    }
                  }

                  return
                }

                yield* skipRemaining(lifecycle, runId, [...records.values()])
                yield* writer.transition({ runId, event: "cancel" }).pipe(Effect.ignore)
              }
            })

          yield* loop(state)
        })

      const run = (runId: RunId): Effect.Effect<void> =>
        Effect.gen(function* () {
          yield* setControl(runId, { aborted: false })
          const found = yield* runs.findById(runId).pipe(Effect.orDie)

          if (Option.isNone(found)) {
            return
          }

          if (found.value.status === "waiting") {
            yield* writer.transition({ runId, event: "start" }).pipe(Effect.ignore)
            yield* writer.transition({ runId, event: "progress" }).pipe(Effect.ignore)
          } else if (found.value.status === "starting") {
            // The backend already claimed waiting→starting before forking this
            // session; the executor must still enter `working`, otherwise the
            // terminal `finish` transition is illegal and a graph run that needs
            // no engine session (task→end) stays `starting` forever.
            yield* writer.transition({ runId, event: "progress" }).pipe(Effect.ignore)
          }

          if (found.value.status === "paused") {
            return
          }

          yield* execute(runId)
        }).pipe(
          Effect.ensuring(
            Ref.update(controls, (current) => {
              const next = new Map(current)

              next.delete(runId)

              return next
            }),
          ),
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              yield* Effect.logError("executor.crashed").pipe(
                Effect.annotateLogs({ runId, cause: String(cause) }),
              )

              yield* failRun(lifecycle, runId, "executor crashed", "EXECUTOR_CRASHED")
            }),
          ),
        )

      const cancel = (runId: RunId): Effect.Effect<void> =>
        Effect.gen(function* () {
          yield* setControl(runId, { aborted: true })
          yield* engine.abort(runId).pipe(Effect.ignore)
          const existing = yield* steps.listByRun(runId).pipe(Effect.orDie)

          yield* Effect.forEach(
            existing,
            (step) =>
              step.state === "running"
                ? recordStep(lifecycle, runId, step, "cancelled")
                : step.state === "pending"
                  ? recordStep(lifecycle, runId, step, "skipped")
                  : Effect.void,
            { discard: true },
          )

          yield* writer.transition({ runId, event: "cancel" }).pipe(Effect.ignore)
        })

      const pause = (runId: RunId): Effect.Effect<void> =>
        Effect.gen(function* () {
          yield* setControl(runId, { paused: true })
          yield* writer.transition({ runId, event: "pause" }).pipe(Effect.ignore)
          yield* engine.abort(runId).pipe(Effect.ignore)
          const existing = yield* steps.listByRun(runId).pipe(Effect.orDie)

          yield* Effect.forEach(
            existing,
            (step) =>
              step.state === "running"
                ? recordStep(lifecycle, runId, step, "pending", { message: "paused" })
                : Effect.void,
            { discard: true },
          )
        })

      const resume = (runId: RunId): Effect.Effect<void> =>
        Effect.gen(function* () {
          yield* setControl(runId, { paused: false, aborted: false })

          const current = yield* runs.findById(runId).pipe(Effect.orDie)

          if (Option.isSome(current) && current.value.status === "paused") {
            yield* writer.transition({ runId, event: "resume" }).pipe(Effect.ignore)
          }

          const existing = yield* steps.listByRun(runId).pipe(Effect.orDie)
          const at = yield* DateTime.now

          yield* Effect.forEach(
            existing,
            (step) =>
              step.state === "running"
                ? steps
                    .transition({
                      id: step.id,
                      state: "pending",
                      attempt: step.attempt + 1,
                      updatedAt: at,
                    })
                    .pipe(Effect.orDie)
                : Effect.void,
            { discard: true },
          )

          yield* run(runId)
        })

      return WorkflowExecutor.of({ run, cancel, pause, resume })
    }),
  )
}
