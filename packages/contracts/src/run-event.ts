import { Schema, Struct } from "effect"
import { RunIdSchema, RunStatusSchema } from "./run.ts"
import { StepStateSchema } from "./step.ts"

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
  // T5.5a executor vocabulary (producers land in T5.5c; payload schemas below).
  "step",
  "artifact",
  "approval",
  "loop",
  "warning",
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

/** The `created` event payload (T3.9 removed the whole prompt from it; legacy
 *  rows written before T3.9 may still contain `prompt`). */
export const CREATED_EVENT_PAYLOAD_SCHEMA = Schema.Struct({ status: RunStatusSchema })

/** T5.5a payload contracts: T5.5c writes these shapes, T3.9 reads them. The
 *  envelope `payload` stays a JSON record; these schemas are the typed go-to. */
export const STEP_EVENT_PAYLOAD_SCHEMA = Schema.Struct({
  nodeId: Schema.String,
  nodeExecutionId: Schema.String,
  kind: Schema.String,
  state: StepStateSchema,
  attempt: Schema.Int,
  cycle: Schema.Int,
  message: Schema.optional(Schema.String),
  startedAt: Schema.optional(Schema.DateTimeUtc),
  finishedAt: Schema.optional(Schema.DateTimeUtc),
})
export type StepEventPayload = typeof STEP_EVENT_PAYLOAD_SCHEMA.Type

export const ARTIFACT_EVENT_PAYLOAD_SCHEMA = Schema.Struct({
  artifactId: Schema.String,
  nodeExecutionId: Schema.optional(Schema.NullOr(Schema.String)),
  kind: Schema.String,
  byteSize: Schema.Finite,
  sha256: Schema.String,
})
export type ArtifactEventPayload = typeof ARTIFACT_EVENT_PAYLOAD_SCHEMA.Type

export const APPROVAL_EVENT_PAYLOAD_SCHEMA = Schema.Struct({
  nodeId: Schema.String,
  nodeExecutionId: Schema.String,
  kind: Schema.Literals(["node-approval", "loop-exhausted"]),
  question: Schema.String,
  options: Schema.Array(Schema.Literals(["approve", "reject"])),
  answer: Schema.optional(Schema.Literals(["approve", "reject"])),
  feedback: Schema.optional(Schema.String),
})
export type ApprovalEventPayload = typeof APPROVAL_EVENT_PAYLOAD_SCHEMA.Type

export const LOOP_EVENT_PAYLOAD_SCHEMA = Schema.Struct({
  wireId: Schema.String,
  fromNode: Schema.String,
  toNode: Schema.String,
  cycle: Schema.Int,
  maxCycles: Schema.Int,
  decision: Schema.Literals(["delivered", "exhausted"]),
})
export type LoopEventPayload = typeof LOOP_EVENT_PAYLOAD_SCHEMA.Type

export const WARNING_EVENT_PAYLOAD_SCHEMA = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  nodeId: Schema.optional(Schema.String),
})
export type WarningEventPayload = typeof WARNING_EVENT_PAYLOAD_SCHEMA.Type

/** The wire DTO (T3.9): the persisted envelope without the internal
 *  `schemaVersion` bookkeeping. Additive: clients may ignore unknown payload
 *  keys, the envelope shape itself is frozen by T5.1b. */
export const RunEventDtoSchema = Schema.Struct({
  ...Struct.omit(RunEventEnvelopeSchema.fields, ["schemaVersion"]),
  /** The wire carries the timestamp as an ISO string (the envelope keeps the
   *  DateTime type internally; this is the JSON-facing codec). */
  occurredAt: Schema.DateTimeUtcFromString,
})
export type RunEventDto = typeof RunEventDtoSchema.Type

/** Default page size for `GET /api/runs/:id/events`. */
export const RUN_EVENTS_DEFAULT_LIMIT = 50
export const RUN_EVENTS_MAX_LIMIT = 200

/** The read query: `after` is the exclusive sequence cursor (a client stores the
 *  last seen `sequence`), `limit` is bounded. Invalid values are a 400 at the
 *  API edge. */
const LimitSchema = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.check(Schema.isLessThanOrEqualTo(RUN_EVENTS_MAX_LIMIT)),
)

export const RunEventsQuerySchema = Schema.Struct({
  after: Schema.optional(SequenceSchema),
  limit: Schema.optional(LimitSchema),
})
export type RunEventsQuery = typeof RunEventsQuerySchema.Type
