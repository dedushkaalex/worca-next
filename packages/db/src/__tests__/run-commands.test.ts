import { RunIdSchema, type RunId } from "@worca-next/contracts"
import { Run, newRun } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { PgliteLive } from "../client.ts"
import { RunCommandsMemoryLive } from "../run-commands-memory.ts"
import { RunCommandsRepository } from "../run-commands.ts"
import { RunCommandsSqlLive } from "../run-commands-sql.ts"
import { RunsRepository } from "../runs-repository.ts"
import { UniqueViolationError } from "../rows.ts"

const at = DateTime.makeUnsafe("2026-03-01T00:00:00.000Z")
const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000a2")
const freshRun = (): RunId => Schema.decodeSync(RunIdSchema)(crypto.randomUUID())
const runOf = (id: RunId = RUN_ID) => newRun("outbox", { id, now: at })

const createInput = (commandId: string, id: RunId = RUN_ID) => ({
  run: runOf(id),
  engine: "mock",
  graphSnapshotHash: undefined,
  workdirPath: `/tmp/worca-worktrees/${id}`,
  command: { commandId, type: "start" as const, payload: {}, availableAt: at },
})

const resetDb = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`TRUNCATE run_commands, runs CASCADE`
}).pipe(Effect.orDie)

const claimAt = (claimedBy: string, leaseUntil: string, now = at) => ({
  claimedBy,
  leaseUntil: DateTime.makeUnsafe(leaseUntil),
  now,
})

const sqlLayer = Layer.mergeAll(RunsRepository.layer, RunCommandsSqlLive).pipe(
  Layer.provideMerge(PgliteLive()),
)
const memoryLayer = RunCommandsMemoryLive.pipe(Layer.provideMerge(RunsRepository.layerMemory))

layer(sqlLayer)("RunCommandsRepository (PGlite)", (it) => {
  it.effect("createWithRun writes the run and its command atomically", () =>
    Effect.gen(function* () {
      yield* resetDb

      const commands = yield* RunCommandsRepository
      const runs = yield* RunsRepository

      yield* commands.createWithRun(createInput("00000000-0000-4000-8000-0000000000a1"))

      assert.isTrue(Option.isSome(yield* runs.findById(RUN_ID)))

      const activation = yield* runs.activationOf(RUN_ID)

      assert.strictEqual(
        Option.isSome(activation) ? activation.value.workdirPath : undefined,
        `/tmp/worca-worktrees/${RUN_ID}`,
      )

      const listed = yield* commands.listForRun(RUN_ID)

      assert.strictEqual(listed.length, 1)
      assert.strictEqual(listed[0]?.state, "queued")
      assert.strictEqual(listed[0]?.attempts, 0)
    }),
  )

  it.effect("a duplicate command id rolls the whole create back", () =>
    Effect.gen(function* () {
      yield* resetDb

      const commands = yield* RunCommandsRepository
      const runs = yield* RunsRepository
      const commandId = "00000000-0000-4000-8000-0000000000d1"

      const firstRun = freshRun()
      yield* commands.createWithRun(createInput(commandId, firstRun))
      const otherRun = freshRun()
      const failure = yield* Effect.flip(commands.createWithRun(createInput(commandId, otherRun)))

      assert.isTrue(failure instanceof UniqueViolationError)
      assert.isTrue(Option.isNone(yield* runs.findById(otherRun)))
    }),
  )

  it.effect("claim → complete, then an expired lease requeues for another attempt", () =>
    Effect.gen(function* () {
      yield* resetDb

      const commands = yield* RunCommandsRepository

      yield* commands.createWithRun(createInput("00000000-0000-4000-8000-0000000000d2", freshRun()))

      const claimedOption = yield* commands.claimNext(claimAt("worker", "2026-03-01T00:00:30.000Z"))
      const claimed = Option.getOrThrow(claimedOption)

      assert.strictEqual(claimed.attempts, 1)

      const requeued = yield* commands.requeueExpiredLeases(
        DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"),
      )

      assert.strictEqual(requeued, 1)

      const secondClaim = yield* commands.claimNext(
        claimAt(
          "worker",
          "2026-03-01T00:02:00.000Z",
          DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"),
        ),
      )

      assert.isTrue(Option.isSome(secondClaim))

      yield* commands.complete({ commandId: claimed.commandId, claimedBy: "worker", now: at })

      const done = yield* commands.findById(claimed.commandId)

      assert.strictEqual(Option.getOrThrow(done).state, "done")
    }),
  )

  it.effect("listStaleActive uses IN for the status array (PGlite driver)", () =>
    Effect.gen(function* () {
      yield* resetDb

      const runs = yield* RunsRepository
      const runId = freshRun()
      const run = new Run({
        id: runId,
        prompt: "stale",
        status: "working",
        createdAt: at,
        updatedAt: at,
        startedAt: at,
      })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      const stale = yield* runs.listStaleActive(
        ["starting", "working"],
        DateTime.makeUnsafe("2026-03-02T00:00:00.000Z"),
      )

      const ids: RunId[] = []

      for (const item of stale) {
        ids.push(item.id)
      }

      assert.deepStrictEqual(ids, [runId])
    }),
  )

  it.effect("a stale claimant cannot fail a command another worker re-claimed", () =>
    Effect.gen(function* () {
      yield* resetDb

      const commands = yield* RunCommandsRepository
      const commandId = "00000000-0000-4000-8000-0000000000d4"

      yield* commands.createWithRun(createInput(commandId, freshRun()))
      yield* commands.claimNext(claimAt("worker-a", "2026-03-01T00:00:10.000Z"))
      yield* commands.requeueExpiredLeases(DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"))
      yield* commands.claimNext(
        claimAt(
          "worker-b",
          "2026-03-01T00:02:00.000Z",
          DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"),
        ),
      )

      yield* commands.fail({
        commandId,
        claimedBy: "worker-a",
        lastError: "stale",
        now: DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"),
      })

      const stored = yield* commands.findById(commandId)

      assert.strictEqual(Option.getOrThrow(stored).state, "claimed")
    }),
  )

  it.effect("retry delays the claim; fail is terminal", () =>
    Effect.gen(function* () {
      yield* resetDb

      const commands = yield* RunCommandsRepository
      const commandId = "00000000-0000-4000-8000-0000000000d3"
      const now = DateTime.makeUnsafe("2026-03-01T00:03:00.000Z")

      yield* commands.createWithRun(createInput(commandId, freshRun()))
      yield* commands.claimNext({ ...claimAt("worker", "2026-03-01T00:04:00.000Z"), now })

      yield* commands.retry({
        commandId,
        claimedBy: "worker",
        availableAt: DateTime.makeUnsafe("2026-03-01T00:10:00.000Z"),
        lastError: "boom",
        now,
      })

      const afterRetry = yield* commands.findById(commandId)

      assert.strictEqual(Option.getOrThrow(afterRetry).state, "queued")

      const blocked = yield* commands.claimNext({
        ...claimAt("worker", "2026-03-01T00:05:00.000Z"),
        now,
      })

      assert.isTrue(Option.isNone(blocked))

      yield* commands.claimNext({
        ...claimAt("worker", "2026-03-01T00:20:00.000Z"),
        now: DateTime.makeUnsafe("2026-03-01T00:10:00.000Z"),
      })
      yield* commands.fail({
        commandId,
        claimedBy: "worker",
        lastError: "final",
        now: DateTime.makeUnsafe("2026-03-01T00:10:00.000Z"),
      })

      const afterFail = yield* commands.findById(commandId)

      assert.strictEqual(Option.getOrThrow(afterFail).state, "failed")
    }),
  )
})

layer(memoryLayer)("RunCommandsRepository (memory) parity", (it) => {
  it.effect("rejects a duplicate command id and leaves no orphan run", () =>
    Effect.gen(function* () {
      const commands = yield* RunCommandsRepository
      const runs = yield* RunsRepository
      const commandId = "00000000-0000-4000-8000-0000000000e2"
      const firstRun = freshRun()
      const orphanRun = freshRun()

      yield* commands.createWithRun(createInput(commandId, firstRun))

      const failure = yield* Effect.flip(commands.createWithRun(createInput(commandId, orphanRun)))

      assert.isTrue(failure instanceof UniqueViolationError)
      assert.isTrue(Option.isNone(yield* runs.findById(orphanRun)))
    }),
  )

  it.effect("a stale claimant cannot complete a command another worker re-claimed", () =>
    Effect.gen(function* () {
      const commands = yield* RunCommandsRepository
      const commandId = "00000000-0000-4000-8000-0000000000e3"

      yield* commands.createWithRun(createInput(commandId, freshRun()))
      yield* commands.claimNext(claimAt("worker-a", "2026-03-01T00:00:10.000Z"))
      yield* commands.requeueExpiredLeases(DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"))
      yield* commands.claimNext(
        claimAt(
          "worker-b",
          "2026-03-01T00:02:00.000Z",
          DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"),
        ),
      )

      yield* commands.complete({
        commandId,
        claimedBy: "worker-a",
        now: DateTime.makeUnsafe("2026-03-01T00:01:00.000Z"),
      })

      assert.strictEqual(Option.getOrThrow(yield* commands.findById(commandId)).state, "claimed")
    }),
  )

  it.effect("createWithRun + claim follow the SQL transitions", () =>
    Effect.gen(function* () {
      const commands = yield* RunCommandsRepository
      const runs = yield* RunsRepository

      const runId = freshRun()
      yield* commands.createWithRun(createInput("00000000-0000-4000-8000-0000000000e1", runId))

      assert.isTrue(Option.isSome(yield* runs.findById(runId)))

      const claimedOption = yield* commands.claimNext(claimAt("worker", "2026-03-01T00:05:00.000Z"))
      const claimed = Option.getOrThrow(claimedOption)

      assert.strictEqual(claimed.attempts, 1)
      assert.strictEqual(claimed.state, "claimed")
    }),
  )
})
