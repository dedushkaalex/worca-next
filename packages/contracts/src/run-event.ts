import { Schema } from "effect"
import { RunIdSchema } from "./run.ts"

/** The projection event log version (T5.1b fixes the shape; T3.9 exposes it
 *  over the API/WS). Bump only with a forward-compatible reader. */
export const RUN_EVENT_SCHEMA_VERSION = 1

/** The projection vocabulary: lifecycle-adjacent facts the UI/CLI will read.
 *  It is deliberately smaller than the engine event union — engine wire formats
 *  never leak, and telemetry (`log`/`artifact`) is not persisted here yet. */
export const RUN_EVENT_TYPES = Object.freeze([
  "created",
  "started",
  "status",
  "progress",
  "done",
] as const)
export type RunEventType = (typeof RUN_EVENT_TYPES)[number]

/** One immutable projection event. `sequence` is per-run and gap-free for a
 *  single status writer; `event_id` is the dedupe key; `node_execution_id` is
 *  the stable per-node execution key (the ADR's idempotency unit). */
const EventIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9._:-]{8,128}$/u)),
)

const SequenceSchema = Schema.Int.pipe(
  Schema.check(Schema.makeFilter((value: number) => value >= 0)),
)

const RunEventTypeSchema = Schema.Literals(RUN_EVENT_TYPES)

export const RunEventEnvelopeSchema = Schema.Struct({
  eventId: EventIdSchema,
  runId: RunIdSchema,
  nodeExecutionId: Schema.optional(Schema.String),
  sequence: SequenceSchema,
  schemaVersion: Schema.Int,
  type: RunEventTypeSchema,
  payload: Schema.Record(Schema.String, Schema.Unknown),
  occurredAt: Schema.DateTimeUtc,
})
export type RunEventEnvelope = typeof RunEventEnvelopeSchema.Type
