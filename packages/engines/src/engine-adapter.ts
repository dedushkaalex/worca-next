import type {
  EngineCapabilities,
  EngineError,
  EngineEvent,
  EngineRequest,
  RunId,
} from "@worca-next/contracts"
import { Context, type Effect, type Stream } from "effect"

/** The engine port: every adapter (mock, Claude, Codex, …) implements this
 *  service, and every consumer (server, CLI, tests) talks only to it. Engine
 *  wire formats never leak past `start`. */
export interface EngineAdapterService {
  /** Stable engine name — the capability-matrix key. */
  readonly name: string
  /** What this adapter can do; declared, never probed. */
  readonly capabilities: EngineCapabilities
  /** Start one session and stream its normalized events. The stream ends after
   *  exactly one `done` event; `abort` stops it early with `done/cancelled`. */
  readonly start: (request: EngineRequest) => Stream.Stream<EngineEvent, EngineError>
  /** Stop a running session. Idempotent and safe for an unknown or finished run. */
  readonly abort: (runId: RunId) => Effect.Effect<void>
}

/** The adapter tag: swapping the engine layer swaps the engine everywhere. */
export class EngineAdapter extends Context.Service<EngineAdapter, EngineAdapterService>()(
  "worca-next/engines/EngineAdapter",
) {}
