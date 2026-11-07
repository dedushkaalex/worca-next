import { Schema } from "effect"

/** Branded run id: a UUID string that cannot be confused with other strings. */
export const RunIdSchema = Schema.String.pipe(Schema.brand("RunId"))
export type RunId = typeof RunIdSchema.Type

export const RunStatusSchema = Schema.Literals(["queued", "running", "done", "failed"])
export type RunStatus = typeof RunStatusSchema.Type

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
