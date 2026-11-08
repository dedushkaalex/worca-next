import { RunStatusSchema } from "@worca-next/contracts"
import { Schema } from "effect"

/** The ONE source of the `runs` column set and order: the row schema below and
 *  the repository's SELECT/INSERT column lists both derive from it. */
export const RUN_FIELDS = {
  id: Schema.String,
  prompt: Schema.NonEmptyString,
  status: RunStatusSchema,
  created_at: Schema.DateTimeUtcFromString,
  started_at: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  finished_at: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  updated_at: Schema.DateTimeUtcFromString,
} as const

/** The timestamp columns of the row schema: explicit, so a non-timestamp `*_at`
 *  field or a timestamp without the suffix cannot be misprojected; `satisfies`
 *  keeps every entry a real `RUN_FIELDS` key. */
export const RUN_TIMESTAMP_COLUMNS = [
  "created_at",
  "started_at",
  "finished_at",
  "updated_at",
] as const satisfies readonly (keyof typeof RUN_FIELDS)[]

/** One `runs` row as it leaves SQL: timestamps arrive as ISO strings. */
export class RunRow extends Schema.Class<RunRow, { readonly brand: unique symbol }>("RunRow")(
  RUN_FIELDS,
) {}
