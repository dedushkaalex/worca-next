# Engine adapter

The engine port (T5.1): one typed interface between the run lifecycle and
whatever actually executes a prompt. The mock adapter is deterministic and is
the M1 executor; real adapters (Claude, Codex, Copilot, Cursor — T5.2+) implement
the same port without touching the domain or the server.

## Port

| item | source | shape |
|---|---|---|
| tag | `packages/engines/src/engine-adapter.ts` | `EngineAdapter extends Context.Service<EngineAdapter, EngineAdapterService>` |
| `name` | service | stable engine name, the capability-matrix key |
| `capabilities` | service | `{ resume, stream, abort }` — declared, never probed |
| `start` | service | `(request: EngineRequest) => Stream<EngineEvent, EngineError>` |
| `abort` | service | `(runId: RunId) => Effect<void>` — idempotent, safe for unknown/finished runs |
| request | `packages/contracts/src/engine.ts` | `{ runId, prompt, config? }` |
| error | `packages/contracts/src/engine.ts` | `EngineError` (`spawn-failed`, `non-zero-exit`, `aborted`, `protocol`) in the Effect error channel |

`start` ends its stream after exactly one terminal `done` event. A session that
is cancelled mid-run ends with `done`/`cancelled`; a spawn or protocol problem
fails the stream with `EngineError`. Engine wire formats are normalized inside the
adapter and never leak past `start`.

## Event union

`EngineEvent` (`packages/contracts/src/engine.ts`) is a tagged union; every
adapter emits this vocabulary and every consumer reads it.

| `_tag` | fields | lifecycle effect |
|---|---|---|
| `status` | `status: "starting" \| "working"` | `starting` → run event `start`; `working` → `progress` |
| `progress` | `step: int`, `total?: int`, `message?: string` | run event `progress` (stays `working`) |
| `log` | `level: "debug" \| "info" \| "warn" \| "error"`, `message` | telemetry only — no transition |
| `artifact` | `name`, `path`, `kind?` | telemetry only — artifact persistence is a later ticket |
| `done` | `outcome: "done" \| "failed" \| "cancelled"`, `message?` | `finish` / `fail` / `cancel` |

## Lifecycle mapping

`packages/engines/src/lifecycle.ts` is the only place an adapter event becomes a
run transition. `runEventOf` is the pure table; `applyEngineEvent` /
`applyEngineEvents` feed it through the domain's `transitionRun`, so an engine
cannot move a run illegally:

| from | engine event | run event | to |
|---|---|---|---|
| `waiting` | `status: starting` | `start` | `starting` |
| `starting` | `status: working`, `progress` | `progress` | `working` |
| `working` | `progress` | `progress` | `working` |
| `working` | `done: done` | `finish` | `done` |
| `working` | `done: failed` | `fail` | `failed` |
| `waiting` | `done: cancelled` | `cancel` | `cancelled` |
| any | `log`, `artifact` | — | unchanged |

Refusals are typed, not thrown: an out-of-table pair fails `RunTransitionError`
(`reason: "forbidden"`), a stale timestamp fails with `reason: "timestamp"`.
Terminal immutability and the monotonic `updatedAt`/`startedAt`/`finishedAt`
bookends come from `transitionRun` (see [run-lifecycle.md](./run-lifecycle.md)).
`runStatusOfOutcome` states the terminal row of the table.

## Capabilities

| adapter | resume | stream | abort | notes |
|---|---|---|---|---|
| mock (T5.1) | no | yes | yes | deterministic, offline, `Clock`-driven |
| Claude (T5.2) | yes | yes | yes | spawns the CLI, session ids |
| Codex/Copilot/Cursor (T5.4) | per adapter | yes | yes | declared per capability matrix |

A `false` means the feature is absent and the consumer must degrade explicitly;
nothing is probed at run start.

## Mock engine

`packages/engines/src/mock-engine.ts` exports `MockEngineLayer` (defaults) and
`mockEngineLayer(options)` for configured scripts:

| option | default | meaning |
|---|---|---|
| `stepDelay` | `0` | delay before each scripted event, via the injected `Clock` |
| `progressSteps` | `2` | each step emits one `log` line and one `progress` event |
| `outcome` | `done` | scripted terminal outcome (`done` / `failed` / `cancelled`) |
| `failureMessage` | `"mock engine failed"` | message on a scripted `failed` outcome |
| `capabilities` | mock defaults | per-test capability overrides |

The script is fixed: `status: starting → status: working → (log, progress)* →
done`. There is no spawn, no network and no `Date.now`: every wait is
`Effect.sleep` on the injected `Clock`, so tests drive it with `TestClock` and
never wait in wall time. `abort(runId)` ends a running session with
`done`/`cancelled`; aborting an unknown or finished run is a no-op. State lives
in a `Ref` owned by one layer build, so a layer is one engine instance.

```ts
const program = Effect.gen(function* () {
  const engine = yield* EngineAdapter
  const events = yield* Stream.runCollect(
    engine.start({ runId, prompt: "Do the work" }),
  )
  return events
}).pipe(Effect.provide(MockEngineLayer))
```

## Plugging a real adapter (T5.2+)

1. Implement `EngineAdapterService` in `packages/engines/src/<engine>.ts`: map the
   engine's wire events to `EngineEvent`, declare `EngineCapabilities`, implement
   `start` (spawn + stream + normalize) and `abort` (kill/terminate).
2. Export an `engineLayer(options)` factory next to `MockEngineLayer`.
3. Add the adapter's test file and run `engineAdapterContract({ name, layer })`
   (`packages/engines/src/__tests__/adapter-contract.ts`) — the shared suite
   checks the port shape, event schema, terminal `done` and legal lifecycle fold.
4. Select the layer in the server/CLI composition root. Nothing in
   `packages/domain` or the run lifecycle changes: adapters speak events, the
   mapper speaks transitions.

## Boundaries

`packages/engines` depends only on `@worca-next/contracts`,
`@worca-next/domain` and `effect`; the mock stays free of `node:*`, filesystem
and process APIs. Real adapters own their spawn/process dependencies inside the
engines package, never in the domain.
