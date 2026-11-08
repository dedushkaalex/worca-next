/* eslint-disable max-classes-per-file -- the run contract owns both of its tagged errors */
import { Schema } from "effect"

/** Branded run id: a UUID string that cannot be confused with other strings. */
export const RunIdSchema = Schema.String.pipe(Schema.brand("RunId"))
export type RunId = typeof RunIdSchema.Type

/** The run lifecycle the product surfaces draw (runs redesign §2.1). The legacy
 *  `queued`/`running` rows are rewritten by migration 0002 (`queued` → `waiting`,
 *  `running` → `working`); the retired presentation-only `ready`/`stopped` words
 *  are derived by the UI from `done`/`failed`, never stored. */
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

/** Why a lifecycle transition was refused (never thrown: the domain returns it
 *  in the Effect error channel). */
export const RUN_TRANSITION_REASONS = Object.freeze([
  "unknown-status",
  "unknown-event",
  "forbidden",
  "timestamp",
] as const)
export type RunTransitionReason = (typeof RUN_TRANSITION_REASONS)[number]

export class RunTransitionError extends Schema.TaggedError<
  RunTransitionError,
  { readonly brand: unique symbol }
>()("RunTransitionError", {
  status: Schema.String,
  event: Schema.String,
  reason: Schema.Literals(RUN_TRANSITION_REASONS),
}) {}

export const CreateRunInputSchema = Schema.Struct({
  prompt: Schema.NonEmptyString,
  mock: Schema.optional(Schema.Boolean),
})
export type CreateRunInput = typeof CreateRunInputSchema.Type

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
