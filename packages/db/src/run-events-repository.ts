import {
  RUN_EVENT_TYPES,
  RunEventEnvelopeSchema,
  type RunEventEnvelope,
  type RunId,
} from "@worca-next/contracts"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { mapSqlError, type MappedSqlError } from "./rows.ts"

/** The projection event log (T5.1b): append-only, per-run `sequence` unique, so
 *  a duplicate/envelope gap fails loudly. The API/WS projection (T3.9) reads
 *  this later; the execution backend is the only writer today. */
const EventRowSchema = Schema.Struct({
  event_id: Schema.String,
  run_id: Schema.String,
  node_execution_id: Schema.optional(Schema.NullOr(Schema.String)),
  sequence: Schema.Int,
  schema_version: Schema.Int,
  type: Schema.Literals(RUN_EVENT_TYPES),
  payload: Schema.Record(Schema.String, Schema.Unknown),
  occurred_at: Schema.DateTimeUtcFromString,
})

const decodeEvent = (row: unknown): RunEventEnvelope => {
  const value = Schema.decodeUnknownSync(EventRowSchema)(row)

  return Schema.decodeSync(RunEventEnvelopeSchema)({
    eventId: value.event_id,
    runId: value.run_id,
    ...(value.node_execution_id === null || value.node_execution_id === undefined
      ? {}
      : { nodeExecutionId: value.node_execution_id }),
    sequence: value.sequence,
    schemaVersion: value.schema_version,
    type: value.type,
    payload: value.payload,
    occurredAt: value.occurred_at,
  })
}

const decodeRows = (rows: ReadonlyArray<unknown>): RunEventEnvelope[] =>
  rows.map((row) => decodeEvent(row))

export class RunEventsRepository extends Context.Service<
  RunEventsRepository,
  {
    /** The next per-run sequence (0-based, gap-free for a single writer). */
    readonly nextSequence: (runId: RunId) => Effect.Effect<number, MappedSqlError>
    /** Append one envelope; the caller owns id/sequence allocation. */
    readonly append: (event: RunEventEnvelope) => Effect.Effect<void, MappedSqlError>
    readonly listByRun: (
      runId: RunId,
    ) => Effect.Effect<ReadonlyArray<RunEventEnvelope>, MappedSqlError>
  }
>()("worca-next/db/RunEventsRepository") {
  static readonly layer = Layer.effect(
    RunEventsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const nextSequence = Effect.fn("RunEventsRepository.nextSequence")((runId: RunId) =>
        sql`SELECT COALESCE(MAX(sequence) + 1, 0) AS next FROM run_events WHERE run_id = ${runId}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.map((rows) => Number(rows[0]?.next ?? 0)),
        ),
      )

      const append = Effect.fn("RunEventsRepository.append")((event: RunEventEnvelope) =>
        sql`INSERT INTO run_events (event_id, run_id, node_execution_id, sequence, schema_version,
            type, payload, occurred_at, created_at)
          VALUES (${event.eventId}, ${event.runId}, ${event.nodeExecutionId ?? null},
            ${event.sequence}, ${event.schemaVersion}, ${event.type},
            ${JSON.stringify(event.payload)}::jsonb, ${DateTime.formatIso(event.occurredAt)},
            ${DateTime.formatIso(DateTime.nowUnsafe())})`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),
      )

      const listByRun = Effect.fn("RunEventsRepository.listByRun")((runId: RunId) =>
        sql`SELECT ${sql.unsafe(`event_id, run_id, node_execution_id, sequence, schema_version,
              type, payload, occurred_at`)}
            FROM run_events WHERE run_id = ${runId} ORDER BY sequence`.pipe(
          Effect.mapError(mapSqlError),
          Effect.map(decodeRows),
        ),
      )

      return RunEventsRepository.of({ nextSequence, append, listByRun })
    }),
  )

  /** In-memory event log for HTTP/CLI tests. */
  static readonly layerMemory = Layer.effect(
    RunEventsRepository,
    Effect.gen(function* () {
      const events = yield* Effect.sync(() => new Map<string, RunEventEnvelope[]>())

      const nextSequence = (runId: RunId) => Effect.sync(() => events.get(runId)?.length ?? 0)

      const append = (event: RunEventEnvelope) =>
        Effect.sync(() => {
          const current = events.get(event.runId) ?? []

          events.set(event.runId, [...current, event])
        })

      const listByRun = (runId: RunId) => Effect.sync(() => [...(events.get(runId) ?? [])])

      return RunEventsRepository.of({ nextSequence, append, listByRun })
    }),
  )
}
