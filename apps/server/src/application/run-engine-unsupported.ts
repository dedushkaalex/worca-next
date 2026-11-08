import { Schema } from "effect"

/** A non-mock create before T5.2: understood, but no real engine exists yet
 *  (frozen D5 — never accept-and-park). */
export class RunEngineUnsupported extends Schema.TaggedError<
  RunEngineUnsupported,
  { readonly brand: unique symbol }
>()("RunEngineUnsupported", {}) {}
