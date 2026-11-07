import { RunIdSchema, RunStatusSchema, type RunId, type RunStatus } from "@worca-next/contracts"
import { Schema } from "effect"

/** A run is the unit of work the pipeline executes. */
export class Run extends Schema.Class<Run, { readonly brand: unique symbol }>("Run")({
  id: RunIdSchema,
  prompt: Schema.NonEmptyString,
  status: RunStatusSchema,
  createdAt: Schema.DateTimeUtc,
}) {}

export type { RunId, RunStatus }
