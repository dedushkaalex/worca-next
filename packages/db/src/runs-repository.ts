import { Run, RunId, RunStatus } from "@worca-next/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import type { SqlError } from "effect/sql/SqlError"

class RunRow extends Schema.Class<RunRow>("RunRow")({
  id: Schema.String,
  prompt: Schema.NonEmptyString,
  status: RunStatus,
  created_at: Schema.DateTimeUtcFromString,
}) {}

const toRun = (row: RunRow): Run =>
  new Run({
    id: Schema.decodeSync(RunId)(row.id),
    prompt: row.prompt,
    status: row.status,
    createdAt: row.created_at,
  })

const decodeRow = (row: unknown): Run => toRun(Schema.decodeUnknownSync(RunRow)(row))

export class RunsRepository extends Context.Service<
  RunsRepository,
  {
    readonly insert: (run: Run) => Effect.Effect<void, SqlError>
    readonly findById: (id: RunId) => Effect.Effect<Option.Option<Run>, SqlError>
    readonly list: Effect.Effect<ReadonlyArray<Run>, SqlError>
  }
>()("worca-next/db/RunsRepository") {
  static readonly layer = Layer.effect(
    RunsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const insert = Effect.fn("RunsRepository.insert")((run: Run) =>
        sql`
          INSERT INTO runs (id, prompt, status, created_at)
          VALUES (${run.id}, ${run.prompt}, ${run.status}, ${DateTime.formatIso(run.createdAt)})
        `.pipe(Effect.asVoid),
      )

      const findById = Effect.fn("RunsRepository.findById")((id: RunId) =>
        Effect.gen(function* () {
          const rows = yield* sql`SELECT id, prompt, status, created_at FROM runs WHERE id = ${id}`
          const row = rows[0]

          return row === undefined ? Option.none<Run>() : Option.some(decodeRow(row))
        }),
      )

      const list = Effect.gen(function* () {
        const rows =
          yield* sql`SELECT id, prompt, status, created_at FROM runs ORDER BY created_at DESC`

        return rows.map((row) => decodeRow(row))
      })

      return RunsRepository.of({ insert, findById, list })
    }),
  )

  /** In-memory implementation: no SQL at all, for HTTP and CLI tests. */
  static readonly layerMemory = Layer.effect(
    RunsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, Run>())

      return RunsRepository.of({
        insert: (run) => Effect.sync(() => void store.set(run.id, run)),
        findById: (id) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
        list: Effect.sync(() => [...store.values()]),
      })
    }),
  )
}
