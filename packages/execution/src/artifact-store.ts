/* eslint-disable max-classes-per-file -- the store port and its typed failure are one unit */
import { ArtifactIdSchema, type ArtifactId, type RunId } from "@worca-next/contracts"
import { createHash, randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve, sep } from "node:path"
import { Context, Effect, Layer, Schema, Stream } from "effect"

export const ARTIFACT_STORE_ERROR_REASONS = Object.freeze([
  "invalid-ref",
  "not-found",
  "io",
] as const)
export type ArtifactStoreErrorReason = (typeof ARTIFACT_STORE_ERROR_REASONS)[number]

/** The closed failure vocabulary of the store: unknown artifact, a refused
 *  path (traversal/absolute), or an IO defect surfaced as a typed failure. */
export class ArtifactStoreError extends Schema.TaggedError<
  ArtifactStoreError,
  { readonly brand: unique symbol }
>()("ArtifactStoreError", {
  reason: Schema.Literals(ARTIFACT_STORE_ERROR_REASONS),
  message: Schema.String,
}) {}

export interface StoredArtifact {
  /** POSIX path relative to the store root (`runs/<id>/…`), never absolute. */
  readonly storageRef: string
  readonly sha256: string
  readonly byteSize: number
}

export interface WriteArtifactInput {
  readonly runId: RunId
  readonly nodeExecutionId: string | null
  readonly attempt: number
  readonly kind: string
  /** File name within the artifact dir (defaults to the kind). */
  readonly filename?: string
  readonly mediaType?: string | null
  readonly bytes: Uint8Array
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u
const FORBIDDEN_SEGMENT = new Set([".", ".."])
const SAFE_NODE_EXECUTION = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/u

const isSafeSegment = (value: string): boolean =>
  SAFE_SEGMENT.test(value) && !FORBIDDEN_SEGMENT.has(value) && !value.includes("\0")

const digestOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex")

const errorOf = (reason: ArtifactStoreErrorReason, message: string): ArtifactStoreError =>
  new ArtifactStoreError({ reason, message })

/** Default store root: `WORCA_STORE_DIR`, else `~/.worca/store` (spec §9). */
export const artifactStoreRoot = (env: NodeJS.ProcessEnv = process.env): string => {
  const configured = env["WORCA_STORE_DIR"]?.trim()

  return configured === undefined || configured.length === 0
    ? join(homedir(), ".worca", "store")
    : configured
}

const extensionOf = (mediaType: string | null | undefined, filename: string): string => {
  if (filename.includes(".")) {
    return ""
  }

  return mediaType === "text/markdown"
    ? ".md"
    : mediaType === "application/json"
      ? ".json"
      : mediaType === "text/plain"
        ? ".txt"
        : mediaType === "text/x-diff"
          ? ".patch"
          : ""
}

/** The v0 artifact store port: write/read/delete by relative `storageRef`.
 *  Immutable append-only; the DB row owns metadata, this port owns bytes. */
export class ArtifactStore extends Context.Service<
  ArtifactStore,
  {
    readonly write: (input: WriteArtifactInput) => Effect.Effect<StoredArtifact, ArtifactStoreError>
    readonly read: (storageRef: string) => Effect.Effect<Uint8Array, ArtifactStoreError>
    readonly stream: (storageRef: string) => Stream.Stream<Uint8Array, ArtifactStoreError>
    readonly stat: (
      storageRef: string,
    ) => Effect.Effect<{ readonly byteSize: number }, ArtifactStoreError>
    readonly delete: (storageRef: string) => Effect.Effect<void, ArtifactStoreError>
  }
>()("worca-next/execution/ArtifactStore") {
  /** Local-FS implementation: `<root>/runs/...`, atomic temp+rename writes,
   *  digest/size computed by the store, traversal refused before any IO. */
  // eslint-disable-next-line max-lines-per-function -- one local-FS store layer: path validation, atomic write and read stay together
  static readonly layer = (options: { readonly root?: string } = {}) =>
    Layer.effect(
      ArtifactStore,
      // eslint-disable-next-line max-lines-per-function -- the local-FS store layer keeps its validation and atomic write path together
      Effect.gen(function* () {
        yield* Effect.void
        const root = resolve(options.root ?? artifactStoreRoot())
        const rootWithSep = `${root}${sep}`

        const resolveRef = (storageRef: string): Effect.Effect<string, ArtifactStoreError> => {
          const normalized = storageRef.replaceAll("\\", "/")
          const segments = normalized.split("/")

          if (
            normalized.length === 0 ||
            isAbsolute(normalized) ||
            segments.some(
              (segment) => segment.length === 0 || !SAFE_NODE_EXECUTION.test(segment),
            ) ||
            segments[0] !== "runs"
          ) {
            return Effect.fail(
              errorOf("invalid-ref", `refused artifact storage ref '${storageRef}'`),
            )
          }

          const absolute = resolve(root, ...segments)

          return absolute.startsWith(rootWithSep)
            ? Effect.succeed(absolute)
            : Effect.fail(errorOf("invalid-ref", `refused artifact storage ref '${storageRef}'`))
        }

        const write = (
          input: WriteArtifactInput,
        ): Effect.Effect<StoredArtifact, ArtifactStoreError> =>
          Effect.gen(function* () {
            const segment = input.nodeExecutionId ?? undefined
            const fileName = input.filename ?? input.kind
            const name = `${fileName}${extensionOf(input.mediaType, fileName)}`
            const attempt = String(input.attempt)

            const segments =
              segment === undefined
                ? ["runs", input.runId, name]
                : ["runs", input.runId, "nodes", segment, attempt, name]

            if (
              !isSafeSegment(input.kind) ||
              !isSafeSegment(fileName) ||
              (segment !== undefined && !SAFE_NODE_EXECUTION.test(segment)) ||
              attempt !== String(Math.trunc(input.attempt)) ||
              input.attempt < 0
            ) {
              return yield* errorOf("invalid-ref", `invalid artifact path for kind '${input.kind}'`)
            }

            const relative = segments.join("/")
            const absolute = yield* resolveRef(relative)

            yield* Effect.tryPromise({
              try: async () => {
                await mkdir(dirname(absolute), { recursive: true })
                const temp = `${absolute}.tmp-${randomUUID()}`

                await writeFile(temp, input.bytes)
                await rename(temp, absolute)
              },
              catch: (error) => errorOf("io", `artifact write failed: ${String(error)}`),
            })

            return {
              storageRef: relative,
              sha256: digestOf(input.bytes),
              byteSize: input.bytes.byteLength,
            }
          })

        const read = (storageRef: string): Effect.Effect<Uint8Array, ArtifactStoreError> =>
          Effect.gen(function* () {
            const absolute = yield* resolveRef(storageRef)

            return yield* Effect.tryPromise({
              try: () => readFile(absolute),
              catch: (error) =>
                String(error).includes("ENOENT")
                  ? errorOf("not-found", `artifact not found: ${storageRef}`)
                  : errorOf("io", `artifact read failed: ${String(error)}`),
            }).pipe(Effect.map((buffer) => new Uint8Array(buffer)))
          })

        const streamOf = (storageRef: string): Stream.Stream<Uint8Array, ArtifactStoreError> =>
          Stream.unwrap(
            Effect.gen(function* () {
              const absolute = yield* resolveRef(storageRef)

              yield* Effect.tryPromise({
                try: () => stat(absolute),
                catch: (error) =>
                  String(error).includes("ENOENT")
                    ? errorOf("not-found", `artifact not found: ${storageRef}`)
                    : errorOf("io", `artifact stat failed: ${String(error)}`),
              })

              return Stream.fromAsyncIterable(
                createReadStream(absolute) as AsyncIterable<Uint8Array>,
                (cause) => errorOf("io", `artifact stream failed: ${String(cause)}`),
              )
            }),
          )

        const statOf = (
          storageRef: string,
        ): Effect.Effect<{ readonly byteSize: number }, ArtifactStoreError> =>
          Effect.gen(function* () {
            const absolute = yield* resolveRef(storageRef)

            return yield* Effect.tryPromise({
              try: async () => ({ byteSize: (await stat(absolute)).size }),
              catch: (error) =>
                String(error).includes("ENOENT")
                  ? errorOf("not-found", `artifact not found: ${storageRef}`)
                  : errorOf("io", `artifact stat failed: ${String(error)}`),
            })
          })

        const remove = (storageRef: string): Effect.Effect<void, ArtifactStoreError> =>
          Effect.gen(function* () {
            const absolute = yield* resolveRef(storageRef)

            yield* Effect.tryPromise({
              try: () => rm(absolute, { force: true }),
              catch: (error) => errorOf("io", `artifact delete failed: ${String(error)}`),
            })
          })

        return ArtifactStore.of({ write, read, stream: streamOf, stat: statOf, delete: remove })
      }),
    )

  /** In-memory store for tests: same ref layout and digest contract, no FS. */
  static readonly layerMemory = Layer.effect(
    ArtifactStore,
    Effect.gen(function* () {
      const files = yield* Effect.sync(() => new Map<string, Uint8Array>())

      return ArtifactStore.of({
        write: (input) =>
          Effect.gen(function* () {
            const fileName = input.filename ?? input.kind
            const attempt = String(input.attempt)

            if (
              !isSafeSegment(input.kind) ||
              !isSafeSegment(fileName) ||
              (input.nodeExecutionId !== null &&
                !SAFE_NODE_EXECUTION.test(input.nodeExecutionId)) ||
              attempt !== String(Math.trunc(input.attempt)) ||
              input.attempt < 0
            ) {
              return yield* errorOf("invalid-ref", `invalid artifact path for kind '${input.kind}'`)
            }

            const ref =
              input.nodeExecutionId === null
                ? `runs/${input.runId}/${fileName}${extensionOf(input.mediaType, fileName)}`
                : `runs/${input.runId}/nodes/${input.nodeExecutionId}/${attempt}/${fileName}${extensionOf(input.mediaType, fileName)}`

            files.set(ref, new Uint8Array(input.bytes))

            return {
              storageRef: ref,
              sha256: digestOf(input.bytes),
              byteSize: input.bytes.byteLength,
            }
          }),
        read: (storageRef) =>
          Effect.gen(function* () {
            const bytes = files.get(storageRef)

            if (bytes === undefined) {
              return yield* errorOf("not-found", `artifact not found: ${storageRef}`)
            }

            return new Uint8Array(bytes)
          }),
        stream: (storageRef) =>
          Stream.fromEffect(
            Effect.gen(function* () {
              const bytes = files.get(storageRef)

              if (bytes === undefined) {
                return yield* errorOf("not-found", `artifact not found: ${storageRef}`)
              }

              return new Uint8Array(bytes)
            }),
          ),
        stat: (storageRef) =>
          Effect.gen(function* () {
            const bytes = files.get(storageRef)

            return bytes === undefined
              ? yield* errorOf("not-found", `artifact not found: ${storageRef}`)
              : { byteSize: bytes.byteLength }
          }),
        delete: (storageRef) => Effect.sync(() => files.delete(storageRef)),
      })
    }),
  )
}

/** A safe artifact id decoder shared by the API edge and tests. */
export const artifactIdOf = (value: string): ArtifactId =>
  Schema.decodeSync(ArtifactIdSchema)(value)
