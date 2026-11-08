import { RUN_STATUSES, type RunStatus, type RunTransitionError } from "@worca-next/contracts"
import { newRun, transitionRun, type Run, type RunEvent } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Exit, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { PgliteLive } from "../client.ts"
import { RunsRepository } from "../runs-repository.ts"

const DbTestLayer = RunsRepository.layer.pipe(Layer.provideMerge(PgliteLive()))

const at = (iso: string): DateTime.Utc => Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)
const T0 = at("2026-11-08T00:00:00.000Z")
const T1 = at("2026-11-08T00:01:00.000Z")
const T2 = at("2026-11-08T00:02:00.000Z")

/** The events that reach each status from a fresh `waiting` run, in order. */
const EVENTS_TO: Readonly<Record<RunStatus, readonly (readonly [RunEvent, DateTime.Utc])[]>> = {
  waiting: [],
  starting: [["start", T1]],
  working: [
    ["start", T1],
    ["progress", T2],
  ],
  "needs-you": [
    ["start", T1],
    ["progress", T2],
    ["ask", T2],
  ],
  paused: [
    ["start", T1],
    ["progress", T2],
    ["pause", T2],
  ],
  interrupted: [
    ["start", T1],
    ["progress", T2],
    ["interrupt", T2],
  ],
  done: [
    ["start", T1],
    ["progress", T2],
    ["finish", T2],
  ],
  failed: [
    ["start", T1],
    ["progress", T2],
    ["fail", T2],
  ],
  cancelled: [["cancel", T1]],
}

const runInStatus = (status: RunStatus): Effect.Effect<Run, RunTransitionError> =>
  Effect.gen(function* () {
    let run = newRun("Do work", { now: T0 })

    for (const [event, when] of EVENTS_TO[status]) {
      run = yield* transitionRun(run, event, when)
    }

    return run
  })

layer(DbTestLayer)("RunsRepository (PGlite lifecycle)", (it) => {
  it.effect("round-trips every lifecycle status and its timestamps", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository

      for (const status of RUN_STATUSES) {
        const run = yield* runInStatus(status)
        yield* repository.insert(run)

        const found = Option.getOrThrow(yield* repository.findById(run.id))

        assert.strictEqual(found.status, status)
        assert.strictEqual(found.prompt, "Do work")
        assert.strictEqual(
          DateTime.toEpochMillis(found.updatedAt),
          DateTime.toEpochMillis(run.updatedAt),
        )

        if (run.startedAt !== undefined) {
          assert.strictEqual(
            DateTime.toEpochMillis(found.startedAt ?? T0),
            DateTime.toEpochMillis(run.startedAt),
          )
        }

        if (run.finishedAt !== undefined) {
          assert.strictEqual(
            DateTime.toEpochMillis(found.finishedAt ?? T0),
            DateTime.toEpochMillis(run.finishedAt),
          )
        }
      }

      const all = yield* repository.list
      assert.strictEqual(all.length, RUN_STATUSES.length)
    }),
  )

  it.effect("rejects the retired queued/running statuses at the CHECK", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      for (const legacy of ["queued", "running"]) {
        const inserted = yield* Effect.exit(
          sql`
            INSERT INTO runs (id, prompt, status, created_at)
            VALUES (${crypto.randomUUID()}, 'legacy', ${legacy}, now())
          `,
        )

        assert.isTrue(Exit.isFailure(inserted))
      }
    }),
  )
})
