# Engine adapter

The engine port (T5.1): one typed interface between the run lifecycle and
whatever actually executes a prompt. The mock adapter is deterministic and is
the M1 executor; the real OMP adapter (T5.2) and further adapters (T5.4)
implement the same port without touching the domain or the server.

## Port

| item | source | shape |
|---|---|---|
| tag | `packages/engines/src/engine-adapter.ts` | `EngineAdapter extends Context.Service<EngineAdapter, EngineAdapterPort>` |
| `name` | service | stable engine name, the capability-matrix key |
| `capabilities` | service | `{ resume, stream, abort }` — declared, never probed |
| `start` | service | `(request: EngineRequest) => Stream<EngineEvent, EngineError>` |
| `abort` | service | `(runId: RunId) => Effect<void>` — idempotent, safe for unknown/finished runs |
| request | `packages/contracts/src/engine.ts` | `{ runId, prompt, config? }` |
| error | `packages/contracts/src/engine.ts` | `EngineError` (`spawn-failed`, `non-zero-exit`, `protocol`) in the Effect error channel; cancellation is a `done`/`cancelled` event, not an error |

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
| `starting` or `working` | `done: failed` | `fail` | `failed` |
| `waiting` or any live status | `done: cancelled` | `cancel` | `cancelled` |
| any | `log`, `artifact` | — | unchanged |

Refusals are typed, not thrown: an out-of-table pair fails `RunTransitionError`
(`reason: "forbidden"`), a stale timestamp fails with `reason: "timestamp"`.
`applyEngineFailure(run, at)` maps a session failure
(`spawn-failed`/`non-zero-exit`/`protocol`) onto the same table: a run that never
left `waiting` is first started (`start`) and then failed, so the failure has a
legal row and the bookends are set; a settled run stays settled (the refusal is
typed like any other post-settlement event). The failure text is not persisted on
the run in M1 — the executor keeps the typed `EngineError` (run-event persistence
is T3.9).
Terminal immutability and the monotonic `updatedAt`/`startedAt`/`finishedAt`
bookends come from `transitionRun` (see [run-lifecycle.md](./run-lifecycle.md)). The
private `OUTCOME_EVENTS` table in the same module is the single statement of the
terminal row.

## Transition ownership

- The **engine session** owns `waiting → starting` (its first `status` event) and
  its own terminal `done` while it runs.
- The **runs API** owns the person's actions (`cancel`, `pause`, `resume`,
  `answer`) and may settle a run while a session is still winding down.
- The fold is therefore **idempotent for the same settled outcome**: an engine
  `done/cancelled` that meets a run already `cancelled` is a no-op, not a
  transition error. A *divergent* engine outcome (e.g. `done/done` after the run
  was `cancelled`) is still refused, so the two owners can never disagree about
  the final status.

## Capabilities

| adapter | resume | stream | abort | notes |
|---|---|---|---|---|
| mock (T5.1) | no | yes | yes | deterministic, offline, `Clock`-driven |
| OMP (T5.2) | yes | yes | yes | spawns `omp --mode rpc`, JSONL frames, sessions/resume, model roles |
| Codex/Copilot/Cursor (T5.4) | per adapter | yes | yes | declared per capability matrix |

A `false` means the feature is absent and the consumer must degrade explicitly;
nothing is probed at run start.

## Mock engine

`packages/engines/src/mock-engine.ts` exports `MockEngineLive` (defaults) and
`mockEngineLive(options)` for configured scripts:

| option | default | meaning |
|---|---|---|
| `stepDelay` | `0` | delay before each scripted event, via the injected `Clock` |
| `progressSteps` | `2` | each step emits one `log` line and one `progress` event |
| `outcome` | `done` | scripted terminal outcome (`done` / `failed` / `cancelled`) |
| `failureMessage` | `"mock engine failed"` | message on a scripted `failed` outcome |
| `capabilities` | mock defaults | per-test capability overrides |
| `error` | absent | scripted transport failure `{ reason, message? }`; the stream fails with `EngineError` before any event |

The script is fixed: `status: starting → status: working → (log, progress)* →
done`. There is no spawn, no network and no `Date.now`: every wait is driven by the
injected `Clock` (`stepDelay`, awaited as the cancel deferred under an
`Effect.timeoutOrElse`; a zero delay skips the wait entirely), so tests drive it
with `TestClock` and never wait in wall time.
`abort(runId)` ends a running session with
`done`/`cancelled`; aborting an unknown or finished run is a no-op. Abort is
only meaningful while the script actually suspends on `stepDelay`: a zero-delay
mock runs to completion without yielding, so there is no window to cancel it
(tests that exercise abort pass a positive `stepDelay`). One run has
at most one live session: a second `start` for a `runId` that is still running
fails with `EngineError`/`protocol` instead of silently replacing the session,
and a finished session removes only its own registry entry. A scripted
`error` models the no-start path: the stream fails with a typed `EngineError`
instead of emitting events. State lives
in a `Ref` owned by one layer build, so a layer is one engine instance.

```ts
const program = Effect.gen(function* () {
  const engine = yield* EngineAdapter
  const events = yield* Stream.runCollect(
    engine.start({ runId, prompt: "Do the work" }),
  )
  return events
}).pipe(Effect.provide(MockEngineLive))
```

## Dev/test composition and D5

The port is selected once, in the composition root, from the run's frozen `mock`
flag (`CreateRunInput.mock`, decision D5). `packages/engines/src/selection.ts`
is the whole selection rule:

| run flag | `engineSelectionFor` | composition |
|---|---|---|
| `mock: true` | `"mock"` | `MockEngineLive` / `mockEngineLive(options)` |
| `mock: false` or absent | `"unsupported"` | typed refusal until a real adapter lands (T5.2); never a silent mock, never a silently ignored flag |

The runs executor wires this when it is composed (the run-create path plus the
mock executor; T3.2/T4.3): it reads the flag, provides the selected layer and
folds the resulting `EngineEvent` stream through `applyEngineEvent`. Nothing in
the domain, the run lifecycle or the adapter contract changes for that step.

## OMP (T5.2)

`packages/engines/src/omp-adapter.ts` implements this port over
`omp --mode rpc`: spawn argv, JSONL frame decode (protocol v1 + v2 chunk
reassembly), model roles, sessions/resume, cost/time limits and bounded abort.
See [omp-adapter.md](./omp-adapter.md).

## Plugging a real adapter (T5.2+)

1. Implement `EngineAdapterService` in `packages/engines/src/<engine>.ts`: map the
   engine's wire events to `EngineEvent`, declare `EngineCapabilities`, implement
   `start` (spawn + stream + normalize) and `abort` (kill/terminate).
2. Export an `engineLive(options)` layer next to `MockEngineLive`.
3. Add the adapter's test file and run
   `engineAdapterContract({ name, layer, abortFixture, failureFixture })`
   (`packages/engines/src/__tests__/adapter-contract.ts`) — the shared suite
   checks the port shape, event schema, terminal `done`, the legal lifecycle
   fold, a mid-run `abort` → `done`/`cancelled` (required slow fixture; its
   `totalDuration` tells the suite how far to advance virtual time — it aborts
   at half of it) and, when provided, a typed `EngineError` no-start fixture.
4. Select the layer in the server/CLI composition root. Nothing in
   `packages/domain` or the run lifecycle changes: adapters speak events, the
   mapper speaks transitions.

## Boundaries

`packages/engines` depends only on `@worca-next/contracts`,
`@worca-next/domain` and `effect`; the mock stays free of `node:*`, filesystem
and process APIs. Real adapters own their spawn/process dependencies inside the
engines package, never in the domain.
