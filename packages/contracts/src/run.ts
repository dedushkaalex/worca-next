import { Schema } from "effect"

/** Branded run id: a UUID string that cannot be confused with other strings. */
export const RunIdSchema = Schema.String.pipe(Schema.brand("RunId"))
export type RunId = typeof RunIdSchema.Type

/** The run lifecycle the product surfaces draw. The legacy `queued`/`running`
 *  rows are rewritten by migration 0002 (`queued` → `waiting`, `running` →
 *  `working`); the retired presentation-only `ready`/`stopped` words are derived
 *  by the UI from `done`/`failed`, never stored. See
 *  `docs/domain/run-lifecycle.md` for the transition matrix and invariants. */
export const RUN_STATUSES = Object.freeze([
  "waiting",
  "starting",
  "working",
  "needs-you",
  "paused",
  "interrupted",
  "done",
  "failed",
  "cancelled",
] as const)
export const RunStatusSchema = Schema.Literals(RUN_STATUSES)
export type RunStatus = typeof RunStatusSchema.Type

/** The events a run accepts (engine progress, person actions, outcomes). */
export const RUN_EVENTS = Object.freeze([
  "start",
  "progress",
  "ask",
  "answer",
  "pause",
  "resume",
  "interrupt",
  "finish",
  "fail",
  "cancel",
] as const)
export const RunEventSchema = Schema.Literals(RUN_EVENTS)
export type RunEvent = typeof RunEventSchema.Type

/** The HTTP wire shape of a run: the domain entity is mapped to this DTO at the
 *  server edge, so persisted lifecycle bookends never leak storage concerns. */
export const RunDtoSchema = Schema.Struct({
  id: RunIdSchema,
  prompt: Schema.NonEmptyString,
  status: RunStatusSchema,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  startedAt: Schema.optional(Schema.DateTimeUtc),
  finishedAt: Schema.optional(Schema.DateTimeUtc),
})
export type RunDto = typeof RunDtoSchema.Type

export const CreateRunInputSchema = Schema.Struct({
  prompt: Schema.NonEmptyString,
  mock: Schema.optional(Schema.Boolean),
})
export type CreateRunInput = typeof CreateRunInputSchema.Type

/** Optional list narrowing: a status filter and a bounded page size. M1 sends
 *  neither (the web renders the full newest-first list and filters client-side,
 *  G9); they are the server-side surface T3.8 builds pagination on. There is no
 *  cursor yet — see `docs/api/RUNS.md`. */
export const RUN_LIST_LIMIT_MAX = 100
const RunListLimitSchema = Schema.Int.pipe(
  Schema.check(Schema.makeFilter((limit: number) => limit >= 1 && limit <= RUN_LIST_LIMIT_MAX)),
)
export const RunListQuerySchema = Schema.Struct({
  status: Schema.optional(RunStatusSchema),
  limit: Schema.optional(RunListLimitSchema),
})
export type RunListQuery = typeof RunListQuerySchema.Type

export const HealthSchema = Schema.Struct({
  ok: Schema.Literal(true),
  service: Schema.String,
})
export type Health = typeof HealthSchema.Type

/** A run id that does not exist: mapped to 404 at the API edge. */
export class RunNotFound extends Schema.TaggedError<
  RunNotFound,
  { readonly brand: unique symbol }
>()("RunNotFound", {
  id: RunIdSchema,
}) {}
