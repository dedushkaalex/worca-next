import {
  RUN_EVENT_TYPES,
  RunEventEnvelopeSchema,
  type RunEventEnvelope,
  type RunId,
} from "@worca-next/contracts"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  decodeRowEffect,
  isoTimestampProjection,
  mapSqlError,
  UnexpectedSqlError,
  UniqueViolationError,
  type MappedSqlError,
} from "./rows.ts"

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

const decodeEvent = (row: unknown): Effect.Effect<RunEventEnvelope, MappedSqlError> =>
  Effect.flatMap(decodeRowEffect(EventRowSchema, row, "run_events"), (value) =>
    Schema.decodeEffect(RunEventEnvelopeSchema)({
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
    }).pipe(
      Effect.mapError(
        (error) =>
          new UnexpectedSqlError({
            message: `run_events row did not decode: ${error.message}`,
          }),
      ),
    ),
  )

/** `sequence` starts at 0 (SequenceSchema); "from the beginning" is the strict
 *  lower bound below every valid sequence, never a magic `after=0` (which would
 *  drop the first event). */
const AFTER_START = -1

const eventsAfter = (after: number | undefined): number => after ?? AFTER_START

const decodeRows = (
  rows: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<RunEventEnvelope>, MappedSqlError> =>
  Effect.forEach(rows, (row) => decodeEvent(row))

export class RunEventsRepository extends Context.Service<
  RunEventsRepository,
  {
    /** Append one projection event, allocating the per-run gap-free sequence in
     *  the same INSERT (concurrent appends retry on the unique constraint). */
    readonly appendNext: (
      event: Omit<RunEventEnvelope, "sequence">,
    ) => Effect.Effect<void, MappedSqlError>
    readonly listByRun: (
      runId: RunId,
    ) => Effect.Effect<ReadonlyArray<RunEventEnvelope>, MappedSqlError>
    /** One page after the exclusive `after` sequence, ascending. */
    readonly listByRunPage: (
      runId: RunId,
      query: { readonly after?: number | undefined; readonly limit: number },
    ) => Effect.Effect<ReadonlyArray<RunEventEnvelope>, MappedSqlError>
  }
>()("worca-next/db/RunEventsRepository") {
  static readonly layer = Layer.effect(
    RunEventsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      /** One projection both reads share: a column added to one query cannot
       *  drift from the envelope decoder. */
      const eventColumns =
        sql.unsafe(`event_id, run_id, node_execution_id, sequence, schema_version,
            type, payload, ${isoTimestampProjection("occurred_at")}`)

      const appendNext = Effect.fn("RunEventsRepository.appendNext")(
        (event: Omit<RunEventEnvelope, "sequence">) =>
          sql`INSERT INTO run_events (event_id, run_id, node_execution_id, sequence,
              schema_version, type, payload, occurred_at, created_at)
            SELECT ${event.eventId}, ${event.runId}, ${event.nodeExecutionId ?? null},
              COALESCE(MAX(sequence) + 1, 0), ${event.schemaVersion}, ${event.type},
              ${JSON.stringify(event.payload)}::jsonb, ${DateTime.formatIso(event.occurredAt)},
              ${DateTime.formatIso(event.occurredAt)}
            FROM run_events WHERE run_id = ${event.runId}`.pipe(
            Effect.asVoid,
            Effect.mapError(mapSqlError),
            Effect.retry({
              // Only a (run_id, sequence) race is retryable; a duplicate
              // event_id can never succeed and fails immediately.
              while: (error: MappedSqlError) =>
                error instanceof UniqueViolationError &&
                error.constraint === "run_events_run_sequence_key",
              times: 5,
            }),
          ),
      )

      const listByRun = Effect.fn("RunEventsRepository.listByRun")((runId: RunId) =>
        sql`SELECT ${eventColumns}
            FROM run_events WHERE run_id = ${runId} ORDER BY sequence`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap(decodeRows),
        ),
      )

      const listByRunPage = Effect.fn("RunEventsRepository.listByRunPage")(
        (runId: RunId, query: { readonly after?: number | undefined; readonly limit: number }) =>
          sql`SELECT ${eventColumns}
              FROM run_events
              WHERE run_id = ${runId} AND sequence > ${eventsAfter(query.after)}
              ORDER BY sequence
              LIMIT ${query.limit}`.pipe(Effect.mapError(mapSqlError), Effect.flatMap(decodeRows)),
      )

      return RunEventsRepository.of({ appendNext, listByRun, listByRunPage })
    }),
  )

  /** A fresh in-memory event log + its layer (HTTP/CLI tests and the default
   *  test app share the same implementation). */
  static readonly makeMemory = (): {
    readonly service: RunEventsRepository["Service"]
    readonly layer: Layer.Layer<RunEventsRepository>
  } => {
    const events = new Map<string, RunEventEnvelope[]>()
    const eventIds = new Set<string>()

    const appendNext = (event: Omit<RunEventEnvelope, "sequence">) =>
      Effect.gen(function* () {
        const current = events.get(event.runId) ?? []

        if (eventIds.has(event.eventId)) {
          return yield* new UniqueViolationError({
            sqlState: "23505",
            constraint: "run_events_pkey",
            message: `duplicate run event id ${event.eventId}`,
          })
        }

        eventIds.add(event.eventId)
        events.set(event.runId, [...current, { ...event, sequence: current.length }])

        return yield* Effect.void
      })

    const listByRun = (runId: RunId) => Effect.sync(() => [...(events.get(runId) ?? [])])

    const listByRunPage = (
      runId: RunId,
      query: { readonly after?: number | undefined; readonly limit: number },
    ) =>
      Effect.sync(() =>
        (events.get(runId) ?? [])
          .filter((event) => event.sequence > eventsAfter(query.after))
          .slice(0, query.limit),
      )

    const service = RunEventsRepository.of({ appendNext, listByRun, listByRunPage })

    return { service, layer: Layer.succeed(RunEventsRepository, service) }
  }

  /** In-memory event log for HTTP/CLI tests: a FRESH store per layer build, so
   *  test apps never share one process-wide event log. */
  static readonly layerMemory = Layer.sync(
    RunEventsRepository,
    () => RunEventsRepository.makeMemory().service,
  )
}
