import { Schema } from "effect"

/** Branded run id: a UUID string that cannot be confused with other strings. */
export const RunId = Schema.String.pipe(Schema.brand("RunId"))
export type RunId = typeof RunId.Type

export const RunStatus = Schema.Literals(["queued", "running", "done", "failed"])
export type RunStatus = typeof RunStatus.Type

/** A run is the unit of work the pipeline executes. */
export class Run extends Schema.Class<Run>("Run")({
  id: RunId,
  prompt: Schema.NonEmptyString,
  status: RunStatus,
  createdAt: Schema.DateTimeUtc,
}) {}
