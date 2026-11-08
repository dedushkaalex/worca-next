import { Context, Effect, Layer } from "effect"

/** The id source for execution rows/events. Injected so the backend never calls
 *  `crypto.randomUUID` itself (the ADR's no-ambient-random rule). */
export class ExecutionIds extends Context.Service<
  ExecutionIds,
  { readonly nextId: Effect.Effect<string> }
>()("worca-next/execution/ExecutionIds") {
  static readonly layer = Layer.succeed(
    ExecutionIds,
    ExecutionIds.of({ nextId: Effect.sync(() => crypto.randomUUID()) }),
  )
}
