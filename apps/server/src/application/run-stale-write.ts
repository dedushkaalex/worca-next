import { RunIdSchema } from "@worca-next/contracts"
import { Schema } from "effect"

/** The compare-and-set lost: another writer changed the run first. */
export class RunStaleWrite extends Schema.TaggedError<
  RunStaleWrite,
  { readonly brand: unique symbol }
>()("RunStaleWrite", {
  id: RunIdSchema,
}) {}
