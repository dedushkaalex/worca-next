import { RunIdSchema, RunStatusSchema, type RunId, type RunStatus } from "@worca-next/contracts"
import { Schema } from "effect"

/** A run is the unit of work the pipeline executes.
 *  `updatedAt` advances on every lifecycle event; `startedAt`/`finishedAt` are
 *  the monotonic bookends the lifecycle sets (see `lifecycle.ts`). */
export class Run extends Schema.Class<Run, { readonly brand: unique symbol }>("Run")({
  id: RunIdSchema,
  prompt: Schema.NonEmptyString,
  status: RunStatusSchema,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  startedAt: Schema.optional(Schema.DateTimeUtc),
  finishedAt: Schema.optional(Schema.DateTimeUtc),
}) {}

export type { RunId, RunStatus }
