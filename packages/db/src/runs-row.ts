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

/** The timestamp columns of the row schema (the `_at` convention): the ISO
 *  projection list derives from this, so adding a timestamp to `RUN_FIELDS`
 *  without listing it separately is impossible. */
export const RUN_TIMESTAMP_FIELDS: readonly string[] = Object.keys(RUN_FIELDS).filter((column) =>
  column.endsWith("_at"),
)

/** One `runs` row as it leaves SQL: timestamps arrive as ISO strings. */
export class RunRow extends Schema.Class<RunRow, { readonly brand: unique symbol }>("RunRow")(
  RUN_FIELDS,
) {}
