/* eslint-disable max-statements, complexity, max-lines-per-function, max-params -- one session lifecycle (start → fold events → validate outputs) reads as a single ordered protocol. */
import type { EngineEvent, RunId } from "@worca-next/contracts"
import { ArtifactIdSchema, type ArtifactsRepository, type ArtifactDraft } from "@worca-next/db"
import { readFile } from "node:fs/promises"
import type { ArtifactStore, WriteArtifactInput } from "../artifact-store.ts"
import type { EngineAdapter } from "@worca-next/engines"
import { DateTime, Effect, Option, Schema, Stream } from "effect"
import { parseOutcome, type NodeOutcome } from "./outcome.ts"
import { readJsonFile } from "./store.ts"

export interface OutputSlot {
  readonly portId: string
  readonly type: "md" | "json" | "void" | "any"
  readonly path?: string
}

export interface AgentNodeInput {
  readonly runId: RunId
  readonly nodeExecutionId: string
  readonly attempt: number
  readonly prompt: string
  readonly cwd: string
  readonly sessionDir: string
  readonly outputs: ReadonlyArray<OutputSlot>
  readonly verdict: boolean
}

export interface NodeResult {
  readonly status: "done" | "failed" | "cancelled"
  readonly outcome?: NodeOutcome
  readonly blocking: boolean
  readonly fired: ReadonlyArray<{ readonly portId: string; readonly path: string }>
  readonly reason?: string
  readonly message?: string
}

export interface SessionDeps {
  readonly engine: EngineAdapter["Service"]
  readonly artifacts: ArtifactsRepository["Service"]
  readonly store: ArtifactStore["Service"]
}

const newArtifactId = (): ArtifactDraft["id"] => {
  const id = crypto.randomUUID()

  return Schema.decodeSync(ArtifactIdSchema)(id)
}

const storeArtifact = (
  deps: SessionDeps,
  input: AgentNodeInput,
  artifact: {
    readonly kind: string
    readonly filename: string
    readonly mediaType: string | null
    readonly bytes: Uint8Array
  },
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const write: WriteArtifactInput = {
      runId: input.runId,
      nodeExecutionId: input.nodeExecutionId,
      attempt: input.attempt,
      kind: artifact.kind,
      filename: artifact.filename,
      mediaType: artifact.mediaType,
      bytes: artifact.bytes,
    }

    const stored = yield* deps.store.write(write).pipe(Effect.orDie)
    const createdAt = yield* DateTime.now

    yield* deps.artifacts
      .insert({
        id: newArtifactId(),
        runId: input.runId,
        nodeExecutionId: input.nodeExecutionId,
        kind: artifact.kind,
        mediaType: artifact.mediaType,
        byteSize: stored.byteSize,
        sha256: stored.sha256,
        attempt: input.attempt,
        storageRef: stored.storageRef,
        createdAt,
      })
      .pipe(Effect.orDie)
  })

const MAX_LOG_BYTES = 2 * 1024 * 1024
const TRUNCATION_MARKER = "\n[worca: stdout.log truncated at 2 MiB]\n"

export const boundedLogBytes = (lines: ReadonlyArray<string>): Uint8Array => {
  const text = lines.join("\n")
  const buffer = Buffer.from(text, "utf8")

  if (buffer.byteLength <= MAX_LOG_BYTES) {
    return new Uint8Array(buffer)
  }

  const marker = Buffer.from(TRUNCATION_MARKER, "utf8")
  let cut = Math.max(0, MAX_LOG_BYTES - marker.byteLength)

  // Never cut inside a UTF-8 code point: back up over continuation bytes and
  // exclude the lead byte that would otherwise become an invalid sequence.
  while (cut > 0 && ((buffer[cut] ?? 0) & 0xc0) === 0x80) {
    cut -= 1
  }

  const head = buffer.subarray(0, cut)

  return new Uint8Array(Buffer.concat([head, marker]))
}

const readFileOption = (file: string): Effect.Effect<Uint8Array | undefined> =>
  Effect.map(
    Effect.option(Effect.tryPromise({ try: () => readFile(file), catch: String })),
    Option.getOrUndefined,
  )

const mediaTypeOf = (type: OutputSlot["type"]): string | null =>
  type === "json" ? "application/json" : type === "md" ? "text/markdown" : null

/** Run ONE agent node: start the adapter session, fold its events into artifacts,
 *  then validate outputs/outcome and decide the fired ports. */
export const runAgentNode = (deps: SessionDeps, input: AgentNodeInput): Effect.Effect<NodeResult> =>
  Effect.gen(function* () {
    const done: { message: string | undefined; outcome: string | undefined } = {
      message: undefined,
      outcome: undefined,
    }

    const logs: string[] = []

    const recordEvent = (event: EngineEvent): Effect.Effect<void> =>
      Effect.gen(function* () {
        // eslint-disable-next-line no-underscore-dangle -- engine events use the _tag discriminant
        if (event._tag === "log") {
          logs.push(`[${event.level}] ${event.message}`)
          return
        }

        // eslint-disable-next-line no-underscore-dangle -- engine events use the _tag discriminant
        if (event._tag !== "artifact") {
          return
        }

        if (event.kind === "session") {
          // Session refs are metadata only: never copy the OMP session file.
          const ref = JSON.stringify({
            name: event.name,
            path: event.path,
            nodeExecutionId: input.nodeExecutionId,
            attempt: input.attempt,
          })

          yield* storeArtifact(deps, input, {
            kind: "session",
            filename: "session.json",
            mediaType: "application/json",
            bytes: new Uint8Array(Buffer.from(ref, "utf8")),
          })

          return
        }

        const bytes = yield* readFileOption(event.path)

        if (bytes !== undefined) {
          const storedFileName = event.path.split("/").at(-1) ?? event.name

          yield* storeArtifact(deps, input, {
            kind: event.kind ?? "engine",
            filename: storedFileName,
            mediaType: null,
            bytes: new Uint8Array(bytes),
          })
        }
      })

    const result = yield* deps.engine
      .start({
        runId: input.runId,
        sessionKey: `${input.runId}#${input.nodeExecutionId}`,
        prompt: input.prompt,
        config: { cwd: input.cwd, sessionDir: input.sessionDir },
      })
      .pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            // eslint-disable-next-line no-underscore-dangle -- engine events use the _tag discriminant
            if (event._tag === "done") {
              done.message = event.message
              done.outcome = event.outcome
              return
            }

            yield* recordEvent(event)
          }),
        ),
        Effect.map(() => ({
          status: "done" as const,
          message: done.message,
          outcome: done.outcome,
        })),
        Effect.catchTag("EngineError", (error) =>
          Effect.succeed({
            status: "failed" as const,
            message: error.message,
            outcome: undefined,
            reason: `ENGINE_ERROR:${error.reason}`,
          }),
        ),
      )

    yield* storeArtifact(deps, input, {
      kind: "log",
      filename: "stdout.log",
      mediaType: "text/plain",
      bytes: boundedLogBytes([...logs, `[worca] session outcome: ${result.outcome ?? "unknown"}`]),
    })

    if (result.status === "failed") {
      return {
        status: "failed",
        blocking: false,
        fired: [],
        ...(result.message === undefined ? {} : { message: result.message }),
        ...(result.reason === undefined ? {} : { reason: result.reason }),
      }
    }

    if (result.outcome === "cancelled") {
      return { status: "cancelled", blocking: false, fired: [] }
    }

    if (result.outcome === "failed") {
      return {
        status: "failed",
        blocking: false,
        fired: [],
        reason: "ENGINE_FAILED",
        ...(result.message === undefined ? {} : { message: result.message }),
      }
    }

    const parsed = parseOutcome(result.message)

    if (parsed.problem !== undefined || parsed.outcome === undefined) {
      return {
        status: "failed",
        blocking: false,
        fired: [],
        reason: "MISSING_OUTCOME",
        ...(parsed.problem === undefined ? {} : { message: parsed.problem }),
      }
    }

    const fired: { portId: string; path: string }[] = []
    let problem: string | undefined

    for (const output of input.outputs) {
      const target = output.path

      if (target === undefined || output.type === "void") {
        continue
      }

      const fileBytes = yield* readFileOption(target)

      if (fileBytes === undefined) {
        problem = `MISSING_OUTPUT:${output.portId}`
        break
      }

      if (output.type === "json") {
        const parsedJson = yield* Effect.promise(() => readJsonFile(target))

        if (parsedJson === undefined) {
          problem = `INVALID_OUTPUT:${output.portId}`
          break
        }
      }

      const isVerdictPort = output.portId === "verdict"
      const extension = output.type === "json" ? "json" : output.type === "md" ? "md" : "txt"

      yield* storeArtifact(deps, input, {
        kind: isVerdictPort ? "verdict" : "output",
        filename: isVerdictPort ? "verdict" : `${output.portId}.${extension}`,
        mediaType: mediaTypeOf(output.type),
        bytes: new Uint8Array(fileBytes),
      })

      fired.push({ portId: output.portId, path: target })
    }

    if (problem !== undefined) {
      return { status: "failed", blocking: false, fired: [], reason: problem }
    }

    let blocking = false

    if (input.verdict) {
      const verdictPath = input.outputs.find((output) => output.portId === "verdict")?.path

      const verdict = yield* Effect.promise(() =>
        verdictPath === undefined ? Promise.resolve() : readJsonFile(verdictPath),
      )

      const issues = isVerdict(verdict) ? verdict.issues : undefined

      if (issues === undefined) {
        return { status: "failed", blocking: false, fired: [], reason: "INVALID_VERDICT" }
      }

      blocking = issues.some((issue) => issue.severity === "critical" || issue.severity === "major")
    }

    return { status: "done", outcome: parsed.outcome, blocking, fired }
  })

interface Verdict {
  readonly issues: ReadonlyArray<{ readonly severity: string }>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isVerdict = (value: unknown): value is Verdict =>
  isRecord(value) &&
  Array.isArray(value["issues"]) &&
  value["issues"].every((issue) => isRecord(issue) && typeof issue["severity"] === "string")
