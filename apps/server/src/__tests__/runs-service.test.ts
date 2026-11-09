import { RunIdSchema } from "@worca-next/contracts"
import {
  ArtifactsRepository,
  ProjectsRepository,
  RunsRepository,
  UnexpectedSqlError,
} from "@worca-next/db"
import { Run, newRun, transitionRun } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { Cause, DateTime, Effect, Exit, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { describe, expect, it } from "vitest"
import { staleRunWrite, toTransitionError } from "../api/errors.ts"
import { cancelRun } from "../application/runs.ts"
import { storage } from "../application/storage-defects.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import {
  agentRegistryMemory,
  executionTestLayer,
  guardrailTestLayer,
  outboxTestLayer,
  worktreeTestLayer,
  preflightTestLayer,
  artifactStoreMemory,
  stepsMemoryRuntime,
  workflowsMemoryRuntime,
} from "./support.ts"

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provide(outboxTestLayer),
  Layer.provideMerge(worktreeTestLayer),
  Layer.provideMerge(executionTestLayer()),
  Layer.provide(guardrailTestLayer),
  Layer.provide(preflightTestLayer()),
  Layer.provideMerge(RunsRepository.layerMemory),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provideMerge(ProjectsRepository.layerMemory),
  Layer.provide(workflowsMemoryRuntime),
  Layer.provide(stepsMemoryRuntime),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provide(agentRegistryMemory),
  Layer.provideMerge(InstanceIdentityLive),
)

const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

layer(TestLayer)("runs repository/service", (test) => {
  test.effect("accepts a cancel whose expected state is still current (CAS)", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const t0 = DateTime.makeUnsafe("2033-02-01T00:00:00.000Z")
      const t1 = DateTime.makeUnsafe("2033-02-01T00:01:00.000Z")
      const run = newRun("cas", { now: t0 })
      const cancelled = yield* transitionRun(run, "cancel", t1)

      yield* repository.insert(run)

      assert.isTrue(
        yield* repository.update(cancelled, { status: run.status, updatedAt: run.updatedAt }),
      )
      assert.isFalse(
        yield* repository.update(cancelled, { status: run.status, updatedAt: run.updatedAt }),
      )

      const orphan = new Run({
        id: missingId,
        prompt: run.prompt,
        status: run.status,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      })

      assert.isFalse(
        yield* repository.update(orphan, { status: orphan.status, updatedAt: run.updatedAt }),
      )
    }),
  )

  test.effect("cancels a never-started run without finishedAt", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const run = newRun("waiting", { now: yield* DateTime.now })

      yield* repository.insert(run)

      const cancelled = yield* cancelRun(run.id)

      assert.strictEqual(cancelled.status, "cancelled")
      assert.isUndefined(cancelled.startedAt)
      assert.isUndefined(cancelled.finishedAt)
    }),
  )

  test.effect("sets finishedAt when cancelling a started run", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const nowMillis = DateTime.toEpochMillis(yield* DateTime.now)
      const t0 = DateTime.makeUnsafe(nowMillis - 120_000)
      const t1 = DateTime.makeUnsafe(nowMillis - 60_000)
      const run = newRun("started", { now: t0 })

      yield* repository.insert(run)

      const started = yield* transitionRun(run, "start", t1)

      yield* repository.update(started, { status: run.status, updatedAt: run.updatedAt })

      const cancelled = yield* cancelRun(run.id)

      assert.strictEqual(cancelled.status, "cancelled")
      assert.isDefined(cancelled.startedAt)
      assert.isAtLeast(
        DateTime.toEpochMillis(cancelled.finishedAt ?? t0),
        DateTime.toEpochMillis(t1),
      )
    }),
  )
})

describe("runs error mapping", () => {
  it("maps storage failures to defects (500 path)", () => {
    const storageEffect = storage(Effect.fail(new UnexpectedSqlError({ message: "boom" })))
    const exit = Effect.runSyncExit(storageEffect)

    expect(Exit.isFailure(exit)).toBe(true)
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
  })

  const id = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

  it("maps a forbidden transition and a stale write to 409 bodies", () => {
    expect(
      toTransitionError({ id, status: "cancelled", event: "cancel", reason: "forbidden" }),
    ).toEqual({
      error: "conflict",
      message: `run '${id}' cannot cancel from status 'cancelled'`,
      code: "CONFLICT",
    })
    expect(
      toTransitionError({ id, status: "waiting", event: "cancel", reason: "timestamp" }).message,
    ).toContain("backwards in time")
    expect(staleRunWrite(id)).toEqual({
      error: "conflict",
      message: `run '${id}' changed while the request was applied — retry`,
      code: "CONFLICT",
    })
  })
})
