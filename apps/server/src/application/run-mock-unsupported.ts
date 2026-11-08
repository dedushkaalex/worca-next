import { Schema } from "effect"

/** `mock: true` before the T5.1 executor exists (frozen D5): understood, refused. */
export class RunMockUnsupported extends Schema.TaggedError<
  RunMockUnsupported,
  { readonly brand: unique symbol }
>()("RunMockUnsupported", {}) {}
