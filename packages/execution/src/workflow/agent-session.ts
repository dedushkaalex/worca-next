/* eslint-disable max-statements, complexity, max-lines-per-function, max-params -- one session lifecycle (start → fold events → validate outputs) reads as a single ordered protocol. */
import type { EngineEvent, RunId } from "@worca-next/contracts"
import { ArtifactIdSchema, type ArtifactsRepository, type ArtifactDraft } from "@worca-next/db"
import type { EngineAdapter } from "@worca-next/engines"
import { DateTime, Effect, Schema, Stream } from "effect"
import { parseOutcome, type NodeOutcome } from "./outcome.ts"
import { readJsonFile, readStoredFile, type StoredFile } from "./store.ts"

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
}

const newArtifactId = (): ArtifactDraft["id"] => {
  const id = crypto.randomUUID()

  return Schema.decodeSync(ArtifactIdSchema)(id)
}

const registerArtifact = (
  deps: SessionDeps,
  input: AgentNodeInput,
  file: StoredFile,
  kind: string,
  mediaType: string | null,
): Effect.Effect<void> =>
  DateTime.now.pipe(
    Effect.flatMap((createdAt) =>
      deps.artifacts.insert({
        id: newArtifactId(),
        runId: input.runId,
        nodeExecutionId: input.nodeExecutionId,
        kind,
        mediaType,
        byteSize: file.byteSize,
        sha256: file.sha256,
        attempt: input.attempt,
        storageRef: file.absolutePath,
        createdAt,
      }),
    ),
    Effect.orDie,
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

    const recordEvent = (event: EngineEvent): Effect.Effect<void> =>
      Effect.gen(function* () {
        // eslint-disable-next-line no-underscore-dangle -- engine events use the _tag discriminant
        if (event._tag !== "artifact") {
          return
        }

        const file = yield* Effect.promise(() => readStoredFile(event.path))

        if (file !== undefined) {
          yield* registerArtifact(deps, input, file, event.kind ?? "engine", null)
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
      if (output.path === undefined || output.type === "void") {
        continue
      }

      const target = output.path

      if (target === undefined) {
        continue
      }

      const file = yield* Effect.promise(() => readStoredFile(target))

      if (file === undefined) {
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

      yield* registerArtifact(deps, input, file, "output", mediaTypeOf(output.type))
      fired.push({ portId: output.portId, path: file.absolutePath })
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
