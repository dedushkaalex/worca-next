import { RunIdSchema, type RunId } from "@worca-next/contracts"
import { Run } from "@worca-next/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import type { SqlError } from "effect/sql/SqlError"
import { RunRow } from "./runs-row.ts"

/** One ISO projection per timestamp column; `to_char(NULL)` stays NULL. */
const isoProjection = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${column}`

// Hand-copied until T2.5's columnList derives it from the row schema.
const RUN_COLUMNS = `id, prompt, status,
  ${isoProjection("created_at")},
  ${isoProjection("started_at")},
  ${isoProjection("finished_at")},
  ${isoProjection("updated_at")}`

/** Newest-first with `id DESC` as the stable tie-break. The id comparison is
 *  code-unit (`<`), matching the SQL `id COLLATE "C" DESC` so both
 *  implementations order ids identically regardless of host/DB locale. */
const newestFirst = (left: Run, right: Run): number => {
  const delta = DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt)

  if (delta !== 0) {
    return delta
  }

  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}

const isoOrNull = (value: DateTime.Utc | undefined): string | null =>
  value === undefined ? null : DateTime.formatIso(value)

const decodeRow = (row: unknown): Run => {
  const decoded = Schema.decodeUnknownSync(RunRow)(row)

  return new Run({
    id: Schema.decodeSync(RunIdSchema)(decoded.id),
    prompt: decoded.prompt,
    status: decoded.status,
    createdAt: decoded.created_at,
    updatedAt: decoded.updated_at,
    ...(decoded.started_at === undefined || decoded.started_at === null
      ? {}
      : { startedAt: decoded.started_at }),
    ...(decoded.finished_at === undefined || decoded.finished_at === null
      ? {}
      : { finishedAt: decoded.finished_at }),
  })
}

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
          INSERT INTO runs (id, prompt, status, created_at, started_at, finished_at, updated_at)
          VALUES (
            ${run.id}, ${run.prompt}, ${run.status},
            ${DateTime.formatIso(run.createdAt)}, ${isoOrNull(run.startedAt)},
            ${isoOrNull(run.finishedAt)}, ${DateTime.formatIso(run.updatedAt)}
          )
        `.pipe(Effect.asVoid),
      )

      const findById = Effect.fn("RunsRepository.findById")((id: RunId) =>
        Effect.gen(function* () {
          const rows = yield* sql`SELECT ${sql.unsafe(RUN_COLUMNS)} FROM runs WHERE id = ${id}`
          const row = rows[0]

          return row === undefined ? Option.none<Run>() : Option.some(decodeRow(row))
        }),
      )

      const list = Effect.gen(function* () {
        const rows =
          yield* sql`SELECT ${sql.unsafe(RUN_COLUMNS)} FROM runs ORDER BY created_at DESC, id COLLATE "C" DESC`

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
        list: Effect.sync(() => [...store.values()].toSorted(newestFirst)),
      })
    }),
  )
}
