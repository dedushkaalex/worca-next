import { assert, layer } from "@effect/vitest"
import { Effect, Option } from "effect"
import { SqlClient } from "effect/sql"
import { ArtifactsRepository } from "../artifacts-repository.ts"
import { CheckViolationError, ForeignKeyViolationError } from "../rows.ts"
import {
  artifactDraft,
  artifactId,
  at,
  getOrThrow,
  insertRun,
  randomArtifactId,
  runId,
  stepsArtifactsDbTestLayer,
} from "./steps-artifacts-fixtures.ts"

const storageRefsOf = (
  artifacts: ReadonlyArray<{ readonly storageRef: string }>,
): ReadonlyArray<string> => artifacts.map((artifact) => artifact.storageRef)

layer(stepsArtifactsDbTestLayer)("ArtifactsRepository (PGlite)", (it) => {
  it.effect("round-trips metadata incl. a BIGINT byte size and a nullable node", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* ArtifactsRepository
      const run = runId("artifact-roundtrip")

      yield* insertRun(sql, run)

      const draft = artifactDraft({
        runId: run,
        kind: "diff",
        mediaType: "text/x-diff",
        byteSize: 2 ** 40,
        sha256: "b".repeat(64),
        storageRef: "s3://bucket/run/diff.patch",
      })

      yield* repository.insert(draft)

      const found = getOrThrow(yield* repository.findById(draft.id))

      assert.strictEqual(found.runId, run)
      assert.strictEqual(found.kind, "diff")
      assert.strictEqual(found.mediaType, "text/x-diff")
      assert.strictEqual(found.byteSize, 2 ** 40)
      assert.strictEqual(found.sha256, "b".repeat(64))
      assert.strictEqual(found.storageRef, "s3://bucket/run/diff.patch")
      assert.isNull(found.nodeExecutionId)

      const scoped = artifactDraft({
        runId: run,
        nodeExecutionId: "exec-1",
        kind: "log",
        mediaType: null,
        byteSize: 0,
      })

      yield* repository.insert(scoped)

      const scopedRow = getOrThrow(yield* repository.findById(scoped.id))

      assert.strictEqual(scopedRow.nodeExecutionId, "exec-1")
      assert.isNull(scopedRow.mediaType)
      assert.strictEqual(scopedRow.byteSize, 0)
    }),
  )

  it.effect("returns Option.none for a missing artifact", () =>
    Effect.gen(function* () {
      const repository = yield* ArtifactsRepository
      const found = yield* repository.findById(randomArtifactId())

      assert.isTrue(Option.isNone(found))
    }),
  )

  it.effect("maps an unknown run to ForeignKeyViolationError", () =>
    Effect.gen(function* () {
      const repository = yield* ArtifactsRepository
      const orphan = artifactDraft({ runId: runId("artifact-no-run") })
      const failure = yield* Effect.flip(repository.insert(orphan))

      assert.isTrue(failure instanceof ForeignKeyViolationError)

      if (failure instanceof ForeignKeyViolationError) {
        assert.strictEqual(failure.constraint, "artifacts_run_id_fkey")
      }
    }),
  )

  it.effect("rejects a sha256 that is not lowercase hex (DB CHECK)", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* ArtifactsRepository
      const run = runId("artifact-bad-sha")

      yield* insertRun(sql, run)

      const bad = artifactDraft({ runId: run, sha256: "not-a-sha" })
      const failure = yield* Effect.flip(repository.insert(bad))

      assert.isTrue(failure instanceof CheckViolationError)

      if (failure instanceof CheckViolationError) {
        assert.strictEqual(failure.constraint, "artifacts_sha256_lower_hex")
      }
    }),
  )

  it.effect("lists newest-first with the id tie-break and filters by run", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* ArtifactsRepository
      const run = runId("artifact-order")
      const other = runId("artifact-order-other")

      yield* insertRun(sql, run)
      yield* insertRun(sql, other)

      const sameTime = at("2026-02-01T00:00:00.000Z")
      yield* repository.insert(
        artifactDraft({
          id: artifactId("11111111-1111-4111-8111-111111111111"),
          runId: run,
          storageRef: "ref/old-tie",
          createdAt: sameTime,
        }),
      )
      yield* repository.insert(
        artifactDraft({
          id: artifactId("22222222-2222-4222-8222-222222222222"),
          runId: run,
          storageRef: "ref/new",
          createdAt: at("2026-03-01T00:00:00.000Z"),
        }),
      )
      yield* repository.insert(
        artifactDraft({
          id: artifactId("ffffffff-ffff-4fff-8fff-ffffffffffff"),
          runId: run,
          storageRef: "ref/new-tie",
          createdAt: sameTime,
        }),
      )
      yield* repository.insert(artifactDraft({ runId: other, storageRef: "ref/other" }))

      const listed = yield* repository.listByRun(run)

      assert.deepStrictEqual(storageRefsOf(listed), ["ref/new", "ref/new-tie", "ref/old-tie"])
    }),
  )
})
