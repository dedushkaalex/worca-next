import { EngineError, type RunId } from "@worca-next/contracts"
import { Context, Deferred, Effect, Layer, Queue, Stream, type Cause } from "effect"
import type { ChildProcess } from "node:child_process"
import { spawn } from "node:child_process"
import { OMP_MAX_FRAME_BYTES } from "./omp-frame.ts"

/** One spawned OMP rpc process. `lines` is bounded by the transport frame cap;
 *  `exitCode` resolves exactly once; stderr is captured separately and never
 *  mixed into the JSONL stream. */
export interface OmpSession {
  readonly runId: RunId
  readonly lines: Stream.Stream<string, EngineError>
  readonly exitCode: Effect.Effect<number>
  readonly write: (line: string) => Effect.Effect<void, EngineError>
  readonly endInput: Effect.Effect<void>
  readonly signal: (signal: NodeJS.Signals) => Effect.Effect<void>
  readonly stderr: Effect.Effect<string>
}

export interface OmpSpawnSpec {
  readonly runId: RunId
  readonly args: readonly string[]
  readonly cwd: string | undefined
  readonly env: NodeJS.ProcessEnv
}

/** The process boundary: real spawn in production, a scripted fake in tests.
 *  Everything above this service is transport-agnostic and CI-safe. */
export class OmpSpawner extends Context.Service<
  OmpSpawner,
  { readonly spawn: (spec: OmpSpawnSpec) => Effect.Effect<OmpSession, EngineError> }
>()("worca-next/engines/OmpSpawner") {}

const STDERR_LIMIT = 8192

type LineQueue = Queue.Queue<string, EngineError | Cause.Done>

const failLines = (queue: LineQueue, error: EngineError): void => {
  Effect.runFork(Queue.fail(queue, error))
  Queue.endUnsafe(queue)
}

const offerLine = (queue: LineQueue, line: string): void => {
  Queue.offerUnsafe(queue, line)
}

/** Split a stdout chunk into complete lines, keeping the bounded tail. */
const feedChunk = (input: {
  readonly buffer: { value: string }
  readonly queue: LineQueue
  readonly runId: RunId
  readonly chunk: Buffer
}): void => {
  input.buffer.value += input.chunk.toString("utf8")

  let index = input.buffer.value.indexOf("\n")

  while (index !== -1) {
    const line = input.buffer.value.slice(0, index)

    input.buffer.value = input.buffer.value.slice(index + 1)

    if (Buffer.byteLength(line, "utf8") + 1 > OMP_MAX_FRAME_BYTES) {
      failLines(
        input.queue,
        new EngineError({
          runId: input.runId,
          reason: "protocol",
          message: "OMP stdout frame exceeded the transport limit",
        }),
      )

      input.buffer.value = ""
      return
    }

    offerLine(input.queue, line)
    index = input.buffer.value.indexOf("\n")
  }
}

interface AttachInput {
  readonly child: ChildProcess
  readonly queue: LineQueue
  readonly runId: RunId
  readonly buffer: { value: string }
  readonly exit: Deferred.Deferred<number>
}

const attachListeners = (input: AttachInput): void => {
  const { child, queue } = input

  child.stdout?.on("data", (chunk: Buffer) => {
    feedChunk({ buffer: input.buffer, queue, runId: input.runId, chunk })
  })

  child.once("error", (error) => {
    failLines(
      queue,
      new EngineError({ runId: input.runId, reason: "spawn-failed", message: error.message }),
    )
  })

  child.once("close", (code, signal) => {
    if (input.buffer.value.length > 0) {
      offerLine(queue, input.buffer.value)
      input.buffer.value = ""
    }

    Effect.runFork(Deferred.succeed(input.exit, code ?? (signal === null ? 1 : 130)))
    Queue.endUnsafe(queue)
  })
}

const realSpawn = (spec: OmpSpawnSpec): Effect.Effect<OmpSession, EngineError> =>
  Effect.gen(function* () {
    const exit = yield* Deferred.make<number>()
    const buffer = { value: "" }
    const stderrChunks: string[] = []

    const child = yield* Effect.try({
      try: () =>
        spawn("omp", [...spec.args], {
          cwd: spec.cwd,
          env: spec.env,
          stdio: ["pipe", "pipe", "pipe"],
        }),
      catch: (cause) =>
        new EngineError({ runId: spec.runId, reason: "spawn-failed", message: String(cause) }),
    })

    child.stderr.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk.toString("utf8"))

      while (stderrChunks.join("").length > STDERR_LIMIT) {
        stderrChunks.shift()
      }
    })

    const lines = Stream.callback<string, EngineError>((queue) =>
      Effect.sync(() => {
        attachListeners({ child, queue, runId: spec.runId, buffer, exit })
      }),
    )

    return {
      runId: spec.runId,
      lines,
      exitCode: Deferred.await(exit),
      write: (line) =>
        Effect.try({
          try: () => {
            child.stdin.write(`${line}\n`)
          },
          catch: (cause) =>
            new EngineError({ runId: spec.runId, reason: "protocol", message: String(cause) }),
        }),
      endInput: Effect.sync(() => {
        child.stdin.end()
      }),
      signal: (value) =>
        Effect.sync(() => {
          child.kill(value)
        }),
      stderr: Effect.sync(() => stderrChunks.join("")),
    } satisfies OmpSession
  })

/** The production spawner. Never imported by contract tests (they inject the
 *  fake), so CI cannot accidentally spawn `omp`. */
export const OmpSpawnerLive = Layer.succeed(OmpSpawner, OmpSpawner.of({ spawn: realSpawn }))
