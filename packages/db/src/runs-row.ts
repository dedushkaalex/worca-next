import { RunStatusSchema } from "@worca-next/contracts"
import { Schema } from "effect"

/** One `runs` row as it leaves SQL: timestamps arrive as ISO strings. */
export class RunRow extends Schema.Class<RunRow, { readonly brand: unique symbol }>("RunRow")({
  id: Schema.String,
  prompt: Schema.NonEmptyString,
  status: RunStatusSchema,
  created_at: Schema.DateTimeUtcFromString,
}) {}
