import { assert, layer } from "@effect/vitest"
import { Effect, Option } from "effect"
import { SqlClient } from "effect/sql"
import { ForeignKeyViolationError, UniqueViolationError } from "../rows.ts"
import { StepsRepository } from "../steps-repository.ts"
import {
  at,
  executionIdsOf,
  getOrThrow,
  insertRun,
  randomStepId,
  runId,
  stepId,
  stepDraft,
  stepsArtifactsDbTestLayer,
} from "./steps-artifacts-fixtures.ts"

const assertStepShape = (
  actual: {
    readonly state: string
    readonly attempt: number
    readonly nodeId: string | null
    readonly nodeExecutionId: string
    readonly leaseOwner: string | null
    readonly leaseUntil: unknown
  },
  expected: {
    readonly state: string
    readonly attempt: number
    readonly nodeId: string
    readonly nodeExecutionId: string
  },
): void => {
  assert.strictEqual(actual.state, expected.state)
  assert.strictEqual(actual.attempt, expected.attempt)
  assert.strictEqual(actual.nodeId, expected.nodeId)
  assert.strictEqual(actual.nodeExecutionId, expected.nodeExecutionId)
  assert.strictEqual(actual.leaseOwner, null)
  assert.strictEqual(actual.leaseUntil, null)
}

layer(stepsArtifactsDbTestLayer)("StepsRepository (PGlite)", (it) => {
  it.effect("round-trips the state vocabulary and nullable lease/node fields", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* StepsRepository
      const run = runId("step-states")

      yield* insertRun(sql, run)

      const pending = stepDraft({ runId: run, nodeExecutionId: "exec-pending" })
      const running = stepDraft({
        runId: run,
        nodeExecutionId: "exec-running",
        state: "running",
        attempt: 2,
      })

      yield* repository.insert(pending)
      yield* repository.insert(running)

      const found = getOrThrow(yield* repository.findById(pending.id))

      assertStepShape(found, {
        state: "pending",
        attempt: 0,
        nodeId: "n_task",
        nodeExecutionId: "exec-pending",
      })

      const runningRow = getOrThrow(yield* repository.findById(running.id))

      assertStepShape(runningRow, {
        state: "running",
        attempt: 2,
        nodeId: "n_task",
        nodeExecutionId: "exec-running",
      })

      const runless = stepDraft({ runId: run, nodeExecutionId: "exec-null-node", nodeId: null })

      yield* repository.insert(runless)

      assert.isNull(getOrThrow(yield* repository.findById(runless.id)).nodeId)
    }),
  )

  it.effect("returns Option.none for a missing step", () =>
    Effect.gen(function* () {
      const repository = yield* StepsRepository
      const found = yield* repository.findById(randomStepId())

      assert.isTrue(Option.isNone(found))
    }),
  )

  it.effect("maps a duplicate (run_id, node_execution_id) to UniqueViolationError", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* StepsRepository
      const run = runId("step-unique")

      yield* insertRun(sql, run)
      yield* repository.insert(stepDraft({ runId: run, nodeExecutionId: "exec-dup" }))

      const duplicateInsert = repository.insert(
        stepDraft({ runId: run, nodeExecutionId: "exec-dup" }),
      )
      const failure = yield* Effect.flip(duplicateInsert)

      assert.isTrue(failure instanceof UniqueViolationError)

      if (failure instanceof UniqueViolationError) {
        assert.strictEqual(failure.constraint, "pipeline_steps_run_node_execution_key")
      }

      // A different run may reuse the node execution id.
      yield* insertRun(sql, runId("step-unique-other"))
      yield* repository.insert(
        stepDraft({ runId: runId("step-unique-other"), nodeExecutionId: "exec-dup" }),
      )
    }),
  )

  it.effect("maps an unknown run to ForeignKeyViolationError", () =>
    Effect.gen(function* () {
      const repository = yield* StepsRepository
      const orphanInsert = repository.insert(stepDraft({ runId: runId("no-run") }))
      const failure = yield* Effect.flip(orphanInsert)

      assert.isTrue(failure instanceof ForeignKeyViolationError)

      if (failure instanceof ForeignKeyViolationError) {
        assert.strictEqual(failure.constraint, "pipeline_steps_run_id_fkey")
      }
    }),
  )

  it.effect("lists steps oldest-first with the id tie-break", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* StepsRepository
      const run = runId("step-order")
      const other = runId("step-order-other")

      yield* insertRun(sql, run)
      yield* insertRun(sql, other)

      const sameTime = at("2026-02-01T00:00:00.000Z")
      const low = stepDraft({
        id: stepId("11111111-1111-4111-8111-111111111111"),
        runId: run,
        nodeExecutionId: "exec-low",
        createdAt: sameTime,
      })
      const high = stepDraft({
        id: stepId("ffffffff-ffff-4fff-8fff-ffffffffffff"),
        runId: run,
        nodeExecutionId: "exec-high",
        createdAt: sameTime,
      })
      const early = stepDraft({
        id: stepId("22222222-2222-4222-8222-222222222222"),
        runId: run,
        nodeExecutionId: "exec-early",
        createdAt: at("2026-01-01T00:00:00.000Z"),
      })

      yield* repository.insert(high)
      yield* repository.insert(low)
      yield* repository.insert(early)
      yield* repository.insert(stepDraft({ runId: other, nodeExecutionId: "exec-other" }))

      const listed = yield* repository.listByRun(run)

      assert.deepStrictEqual(executionIdsOf(listed), ["exec-early", "exec-low", "exec-high"])
    }),
  )
})
