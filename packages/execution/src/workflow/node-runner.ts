/* eslint-disable max-statements, complexity, max-nested-callbacks, max-params -- one wave runner: mark running, run sessions, apply results in order. */
import type { GraphNode, Port as RegistryPort, RunId, StepState } from "@worca-next/contracts"
import type { ArtifactsRepository, StepsRepository } from "@worca-next/db"
import type { EngineAdapter } from "@worca-next/engines"
import type { ArtifactStore } from "../artifact-store.ts"
import { DateTime, Effect } from "effect"
import type { RegistryAgent } from "../agent-registry.ts"
import type { RunStatusWriter } from "../status-writer.ts"
import { runAgentNode, type NodeResult, type OutputSlot } from "./agent-session.ts"
import {
  failRun,
  recordStep,
  skipRemaining,
  upstreamOf,
  type LifecycleDeps,
  type StepRecord,
} from "./lifecycle.ts"
import { buildNodePrompt } from "./prompt.ts"
import { firePorts, type GraphRunState, type ReadyAgent, type SchedulerPlan } from "./scheduler.ts"
import { ensureDirectory, nodeDir, outputPath } from "./store.ts"

export interface WaveDeps {
  readonly engine: EngineAdapter["Service"]
  readonly artifacts: ArtifactsRepository["Service"]
  readonly store: ArtifactStore["Service"]
  readonly steps: StepsRepository["Service"]
  readonly writer: RunStatusWriter["Service"]
  readonly lifecycle: LifecycleDeps
}

export interface WaveContext {
  readonly runId: RunId
  readonly plan: SchedulerPlan
  readonly state: GraphRunState
  readonly records: Map<string, StepRecord>
  readonly agents: ReadonlyMap<string, RegistryAgent>
  readonly boot: {
    readonly root: string
    readonly workdir: string
    readonly prompt: string
    readonly workflow: string
  }
  readonly parallel: number
}

const whenFires = (port: { readonly when?: string | undefined }, blocking: boolean): boolean =>
  port.when === undefined || port.when === "always"
    ? true
    : port.when === "blocking"
      ? blocking
      : port.when === "clean"
        ? !blocking
        : true

const markRunning = (deps: WaveDeps, ctx: WaveContext, step: StepRecord): Effect.Effect<void> =>
  Effect.gen(function* () {
    const at = yield* DateTime.now

    yield* deps.steps
      .transition({ id: step.id, state: "running", updatedAt: at })
      .pipe(Effect.orDie)

    ctx.records.set(step.nodeId ?? step.nodeExecutionId, { ...step, state: "running" })

    yield* deps.writer
      .record({
        runId: ctx.runId,
        nodeExecutionId: step.nodeExecutionId,
        type: "step",
        payload: {
          nodeId: step.nodeId,
          nodeExecutionId: step.nodeExecutionId,
          kind: "agent",
          state: "running",
          attempt: step.attempt,
          cycle: step.cycle,
          startedAt: at,
        },
      })
      .pipe(Effect.ignore)
  })

const slotOf = (directory: string, port: RegistryPort): OutputSlot => {
  const path = outputPath(directory, port.id, port.type)

  return path === undefined
    ? { portId: port.id, type: port.type }
    : { portId: port.id, type: port.type, path }
}

const declaredOf = (
  directory: string,
  port: RegistryPort,
): { readonly port: RegistryPort; readonly path?: string } => {
  const path = outputPath(directory, port.id, port.type)

  return path === undefined ? { port } : { port, path }
}

const runOne = (deps: WaveDeps, ctx: WaveContext, entry: ReadyAgent): Effect.Effect<NodeResult> => {
  const step = ctx.records.get(entry.node.id)

  if (step === undefined) {
    return Effect.succeed({ status: "failed", blocking: false, fired: [], reason: "MISSING_STEP" })
  }

  const agent = entry.node.key === undefined ? undefined : ctx.agents.get(entry.node.key)

  if (agent === undefined) {
    return Effect.succeed({ status: "failed", blocking: false, fired: [], reason: "MISSING_AGENT" })
  }

  return Effect.gen(function* () {
    yield* markRunning(deps, ctx, step)
    const nodeExecutionId = step.nodeExecutionId
    const directory = nodeDir(ctx.boot.root, ctx.runId, nodeExecutionId)

    yield* Effect.promise(() => ensureDirectory(directory))

    const slots: OutputSlot[] = (entry.exec.ports?.outputs ?? []).map((port) =>
      slotOf(directory, port),
    )

    if (agent.verdict) {
      slots.push({ portId: "verdict", type: "json", path: `${directory}/verdict.json` })
    }

    const declared = (entry.exec.ports?.outputs ?? []).map((port) => declaredOf(directory, port))

    if (agent.verdict && !declared.some((candidate) => candidate.port.id === "verdict")) {
      declared.push({ port: { id: "verdict", type: "json" }, path: `${directory}/verdict.json` })
    }

    const upstream = upstreamOf(ctx.plan.incoming, ctx.state, entry.node.id)

    return yield* runAgentNode(
      { engine: deps.engine, artifacts: deps.artifacts, store: deps.store },
      {
        runId: ctx.runId,
        nodeExecutionId,
        attempt: step.attempt,
        prompt: buildNodePrompt({
          run: { id: ctx.runId, prompt: ctx.boot.prompt },
          node: entry.node,
          agent,
          nodeExecutionId,
          workflowLabel: ctx.boot.workflow,
          runStoreRoot: ctx.boot.root,
          upstream,
          outputs: declared,
        }),
        cwd: ctx.boot.workdir,
        sessionDir: directory,
        outputs: slots,
        verdict: agent.verdict,
      },
    )
  })
}

export type WaveOutcome =
  | { readonly status: "ok" }
  | { readonly status: "failed"; readonly reason: string }
  | { readonly status: "cancelled" }

const applyResult = (
  deps: WaveDeps,
  ctx: WaveContext,
  entry: ReadyAgent,
  result: NodeResult,
): Effect.Effect<WaveOutcome> =>
  Effect.gen(function* () {
    const step = ctx.records.get(entry.node.id)
    const exec = ctx.state.nodes.get(entry.node.id)

    if (step === undefined || exec === undefined) {
      return { status: "ok" as const }
    }

    if (result.status === "failed") {
      ctx.records.set(step.nodeId ?? step.nodeExecutionId, { ...step, state: "failed" })

      yield* recordStep(deps.lifecycle, ctx.runId, step, "failed", {
        kind: "agent",
        message: result.message,
        reason: result.reason,
        ...(result.outcome === undefined ? {} : { outcome: result.outcome.outcome }),
      })

      yield* failRun(
        deps.lifecycle,
        ctx.runId,
        `node ${entry.node.id} failed: ${result.reason ?? "unknown"}`,
        "STEP_FAILED",
      )

      yield* skipRemaining(deps.lifecycle, ctx.runId, [...ctx.records.values()])

      return { status: "failed" as const, reason: result.reason ?? "unknown" }
    }

    if (result.status === "cancelled") {
      ctx.records.set(step.nodeId ?? step.nodeExecutionId, { ...step, state: "cancelled" })
      yield* recordStep(deps.lifecycle, ctx.runId, step, "cancelled")

      return { status: "cancelled" as const }
    }

    ctx.records.set(step.nodeId ?? step.nodeExecutionId, { ...step, state: "done" })
    exec.state = "done"
    exec.outcome = result.outcome?.outcome
    exec.blocking = result.blocking

    for (const output of result.fired) {
      exec.fired.set(output.portId, output.path)
    }

    const firedPorts = (entry.exec.ports?.outputs ?? [])
      .filter((port) => whenFires(port, result.blocking))
      .map((port) => port.id)

    for (const portId of firedPorts) {
      if (!exec.fired.has(portId)) {
        const port = entry.exec.ports?.outputs.find((candidate) => candidate.id === portId)

        if (port !== undefined && port.type !== "void") {
          exec.fired.set(
            portId,
            outputPath(
              nodeDir(ctx.boot.root, ctx.runId, step.nodeExecutionId),
              portId,
              port.type,
            ) ?? "",
          )
        }
      }
    }

    yield* recordStep(deps.lifecycle, ctx.runId, step, "done", {
      kind: "agent",
      ...(exec.blocking ? { blocking: true } : {}),
      ...(exec.outcome === undefined ? {} : { outcome: exec.outcome }),
      ...(result.outcome === undefined ? {} : { summary: result.outcome.summary }),
      firedPorts,
      firedPaths: Object.fromEntries(exec.fired),
    })

    firePorts(ctx.plan, ctx.state, entry.node.id, firedPorts, exec.outcome)

    return { status: "ok" as const }
  })

/** Run one ready wave: mark all running, execute up to `parallel` sessions, then
 *  apply results sequentially (single-writer ordering). */
export const runWave = (
  deps: WaveDeps,
  ctx: WaveContext,
  ready: ReadonlyArray<ReadyAgent>,
): Effect.Effect<WaveOutcome> =>
  Effect.gen(function* () {
    const batch = ready.slice(0, ctx.parallel)

    const results = yield* Effect.forEach(
      batch,
      (entry) =>
        runOne(deps, ctx, entry).pipe(
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              yield* Effect.logError("executor.node-crashed").pipe(
                Effect.annotateLogs({
                  runId: ctx.runId,
                  nodeId: entry.node.id,
                  cause: String(cause),
                }),
              )

              return {
                status: "failed",
                blocking: false,
                fired: [],
                reason: "NODE_CRASHED",
              } satisfies NodeResult
            }),
          ),
        ),
      { concurrency: ctx.parallel },
    )

    for (const [index, entry] of batch.entries()) {
      const result = results[index]

      if (result === undefined) {
        continue
      }

      const applied = yield* applyResult(deps, ctx, entry, result)

      if (applied.status !== "ok") {
        return applied
      }
    }

    return { status: "ok" as const }
  })

export const stepKindsOf = (node: GraphNode): string => node.kind
export const stepStateOf = (state: StepState): StepState => state
