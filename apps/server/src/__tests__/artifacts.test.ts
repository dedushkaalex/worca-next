import { createHash } from "node:crypto"
import { ArtifactIdSchema, RunIdSchema } from "@worca-next/contracts"
import { ArtifactsRepository, RunsRepository } from "@worca-next/db"
import { newRun } from "@worca-next/domain"
import { ArtifactStore } from "@worca-next/execution"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Layer, Schema } from "effect"
import { runsTestApp } from "./support.ts"

const otherRun = newRun("other run", { now: DateTime.makeUnsafe("2033-02-01T00:00:00.000Z") })
const targetRun = newRun("artifact run", { now: DateTime.makeUnsafe("2033-02-01T00:00:00.000Z") })
const RUN_ID = targetRun.id
const OTHER_ID = otherRun.id
const MISSING_ID = Schema.decodeSync(RunIdSchema)("22222222-2222-4222-8222-222222222222")
const TASK_ID = Schema.decodeSync(ArtifactIdSchema)("33333333-3333-4333-8333-333333333333")
const OUTPUT_ID = Schema.decodeSync(ArtifactIdSchema)("44444444-4444-4444-8444-444444444444")
const FOREIGN_ID = Schema.decodeSync(ArtifactIdSchema)("55555555-5555-4555-8555-555555555555")

const TASK_BYTES = new Uint8Array(Buffer.from("# Task\nbuild it", "utf8"))
const OUTPUT_BYTES = new Uint8Array(Buffer.from("# Plan\nstep 1", "utf8"))

const seededRuns = Layer.effect(
  RunsRepository,
  Effect.gen(function* () {
    const runs = yield* RunsRepository

    yield* runs
      .insertExecution({ run: otherRun, engine: "mock", graphSnapshotHash: undefined })
      .pipe(Effect.orDie)
    yield* runs
      .insertExecution({ run: targetRun, engine: "mock", graphSnapshotHash: undefined })
      .pipe(Effect.orDie)

    return runs
  }),
).pipe(Layer.provide(RunsRepository.layerMemory))

const seededStore = Layer.effect(
  ArtifactStore,
  Effect.gen(function* () {
    const store = yield* ArtifactStore

    yield* store
      .write({
        runId: RUN_ID,
        nodeExecutionId: null,
        attempt: 0,
        kind: "task",
        filename: "task",
        mediaType: "text/markdown",
        bytes: TASK_BYTES,
      })
      .pipe(Effect.orDie)
    yield* store
      .write({
        runId: RUN_ID,
        nodeExecutionId: "n_planner@0",
        attempt: 0,
        kind: "output",
        filename: "plan.md",
        mediaType: "text/markdown",
        bytes: OUTPUT_BYTES,
      })
      .pipe(Effect.orDie)

    return store
  }),
).pipe(Layer.provide(ArtifactStore.layerMemory))

const createdAt = DateTime.makeUnsafe("2033-02-01T00:00:00.000Z")
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex")

const seededArtifacts = Layer.effect(
  ArtifactsRepository,
  Effect.gen(function* () {
    const artifacts = yield* ArtifactsRepository

    yield* artifacts
      .insert({
        id: TASK_ID,
        runId: RUN_ID,
        nodeExecutionId: null,
        kind: "task",
        mediaType: "text/markdown",
        byteSize: TASK_BYTES.byteLength,
        sha256: sha(TASK_BYTES),
        attempt: 0,
        storageRef: `runs/${RUN_ID}/task.md`,
        createdAt,
      })
      .pipe(Effect.orDie)
    yield* artifacts
      .insert({
        id: OUTPUT_ID,
        runId: RUN_ID,
        nodeExecutionId: "n_planner@0",
        kind: "output",
        mediaType: "text/markdown",
        byteSize: OUTPUT_BYTES.byteLength,
        sha256: sha(OUTPUT_BYTES),
        attempt: 0,
        storageRef: `runs/${RUN_ID}/nodes/n_planner@0/0/plan.md`,
        createdAt,
      })
      .pipe(Effect.orDie)
    yield* artifacts
      .insert({
        id: FOREIGN_ID,
        runId: OTHER_ID,
        nodeExecutionId: null,
        kind: "task",
        mediaType: "text/markdown",
        byteSize: 1,
        sha256: "0".repeat(64),
        attempt: 0,
        storageRef: `runs/${OTHER_ID}/task.md`,
        createdAt,
      })
      .pipe(Effect.orDie)

    return artifacts
  }),
).pipe(Layer.provide(ArtifactsRepository.layerMemory))

const app = runsTestApp(seededRuns, undefined, {
  artifacts: seededArtifacts,
  artifactStore: seededStore,
})
const scopedApp = Effect.acquireRelease(Effect.succeed(app), (value) =>
  Effect.promise(() => value.dispose()),
)

const get = (path: string) =>
  Effect.promise(() => app.handler(new Request(`http://localhost${path}`)))

const textOf = (response: Response) => Effect.promise(() => response.text())

interface ArtifactRecord {
  readonly id: string
  readonly kind: string
  readonly sha256: string
  readonly attempt: number
  readonly [key: string]: unknown
}

const isArtifactRecord = (value: unknown): value is ArtifactRecord =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { id?: unknown }).id === "string" &&
  typeof (value as { kind?: unknown }).kind === "string"

const hasStorageRef = (item: ArtifactRecord): boolean =>
  "storageRef" in item || "storage_ref" in item

const isTask = (item: ArtifactRecord): boolean => item.kind === "task"

const isArtifactRecordArray = (value: unknown): value is ReadonlyArray<ArtifactRecord> =>
  Array.isArray(value) && value.every((item) => isArtifactRecord(item))

const findTaskOf = (body: ReadonlyArray<ArtifactRecord>): ArtifactRecord | undefined =>
  body.find((item) => isTask(item))

const anyStorageRefOf = (body: ReadonlyArray<ArtifactRecord>): boolean =>
  body.some((item) => hasStorageRef(item))

layer(Layer.empty)("artifacts API", (test) => {
  test.effect("GET /api/runs/:id/artifacts lists metadata without storage refs", () =>
    Effect.gen(function* () {
      yield* scopedApp
      const response = yield* get(`/api/runs/${RUN_ID}/artifacts`)

      assert.strictEqual(response.status, 200)

      const parsed: unknown = JSON.parse(yield* textOf(response))

      if (!isArtifactRecordArray(parsed)) {
        throw new Error(`unexpected artifacts payload: ${JSON.stringify(parsed)}`)
      }

      const body = parsed
      const task = findTaskOf(body)

      assert.strictEqual(body.length, 2)
      assert.isFalse(anyStorageRefOf(body))
      assert.isDefined(task)
      assert.strictEqual(task?.id, TASK_ID, JSON.stringify(body))
      assert.strictEqual(task?.sha256, sha(TASK_BYTES))
      assert.strictEqual(task?.attempt, 0)
    }),
  )

  test.effect("GET content streams bytes with disposition and digest headers", () =>
    Effect.gen(function* () {
      yield* scopedApp
      const response = yield* get(`/api/runs/${RUN_ID}/artifacts/${TASK_ID}/content`)

      const contentBody = yield* textOf(response)

      assert.strictEqual(response.status, 200, contentBody)
      assert.strictEqual(contentBody, "# Task\nbuild it")
      assert.strictEqual(response.headers.get("x-worca-sha256"), sha(TASK_BYTES))
      assert.match(response.headers.get("content-disposition") ?? "", /^inline; filename=/u)
      assert.match(response.headers.get("content-type") ?? "", /markdown/u)
    }),
  )

  test.effect("unknown run, unknown artifact and foreign artifact are 404", () =>
    Effect.gen(function* () {
      yield* scopedApp
      const unknownRun = yield* get(`/api/runs/${MISSING_ID}/artifacts`)
      const unknownArtifact = yield* get(
        `/api/runs/${RUN_ID}/artifacts/66666666-6666-4666-8666-666666666666/content`,
      )
      const foreign = yield* get(`/api/runs/${RUN_ID}/artifacts/${FOREIGN_ID}/content`)

      assert.strictEqual(unknownRun.status, 404)
      assert.strictEqual(unknownArtifact.status, 404)
      assert.strictEqual(foreign.status, 404)
    }),
  )
})
