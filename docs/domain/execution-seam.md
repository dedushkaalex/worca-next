# Execution seam (T5.1b-1)

The execution seam makes the run lifecycle executable without committing to a
durable engine yet (ADR 0002). One port, one in-process implementation, one
status writer; a durable backend (Temporal/DBOS or an own outbox worker) can
replace the backend layer without touching the API, CLI or UI.

## Port

`ExecutionBackend` (`packages/execution/src/execution-backend.ts`) is an Effect
`Context.Service` with three operations, all keyed by run id:

- `start(runId)` — at-least-once attempt to execute the run. Idempotent: an
  active session or a terminal run is a no-op. A run with no usable engine fails
  with the typed `ExecutionError(reason: "unsupported-engine")`; an unknown run
  is `run-not-found`.
- `signal(runId, signal)` — only `cancel` is in the M1 vocabulary; an unknown
  signal is `signal-unsupported` (reserved for T5.3+ pause/resume/answer).
- `cancel(runId)` — idempotent and safe for unknown or finished runs; it stops
  the adapter session. It does **not** write run status (the writer owns that).

Callers never receive a Fiber or Stream. One backend is pinned per run at
create time (`runs.engine`), and the port is backend-neutral: no engine or
runtime type appears in contracts.

`ExecutionIds.nextId` is the injected id source (no ambient `crypto.randomUUID`
inside the backend logic).

## In-process backend

`InProcessExecutionBackendLive` (`packages/execution/src/in-process-backend.ts`):

1. `start` loads the run, skips terminal runs and already-active sessions, and
   checks the pinned engine (`mock` or `omp`; anything else is the typed
   `unsupported-engine` error, matching the D5 create refusal).
2. A `waiting` run is claimed through the status writer (`start` event), then the
   engine session is forked *detached* (`Effect.forkDetach`) so the HTTP request
   returns immediately. The backend tracks active run ids in a `Ref` for
   idempotency.
3. The session feeds `EngineAdapter.start`'s normalized `Stream<EngineEvent>`
   through the existing engine lifecycle mapping (`runEventOf`) into the single
   status writer: `starting → working → done|failed|cancelled`. Telemetry
   (`log`, `artifact`) is not persisted in M1; the adapter's duplicate `starting`
   status is ignored because the backend already claimed the transition.
4. Engine transport failures fail the run (`fail`) through the writer; a refused
   transition (the run already settled, e.g. a person cancelled it) ends the
   session without error. Storage failures are defects (500), never client
   errors.
5. `cancel` aborts the adapter session (the mock emits `done/cancelled`, which
   the writer applies idempotently) and forgets the run id. Events that arrive
   after the run is terminal are ignored (their transition is refused); the
   stream is not explicitly cut, so the adapter may finish its script.

Limits: sessions live in this process only; a process restart loses them. The
startup recovery scan (T5.1b-2) marks runs whose heartbeat went stale as
`interrupted`; there are no leases/fencing tokens for engine sessions yet, which
is acceptable for the single-process backend and is called out below.

## Single status writer

`RunStatusWriter` (`packages/execution/src/status-writer.ts`) is the only writer
of `runs.status` (ADR 0002 Enforcement):

- `transition({runId,event})` — load → `transitionRun` (domain lifecycle table) →
  compare-and-set persist on `(status, updated_at)` → append the projection
  event. A lost CAS is the typed `RunStaleWrite` (API 409); a missing run is
  `RunNotFound` (404); an illegal lifecycle pair is `RunTransitionError` (409).
- `record({runId,type,payload})` — append a non-transition projection event
  (`created`).

The API create/cancel paths, the engine fold and (later) recovery all call this
service. HTTP handlers no longer compute or persist status directly.

## Event envelope and store

`packages/contracts/src/run-event.ts` fixes the projection shape now (T3.9 exposes
it over API/WS): `eventId`, `runId`, optional `nodeExecutionId` (the ADR's stable
per-node idempotency unit), per-run gap-free `sequence`, `schemaVersion`, `type`
(`created|started|status|progress|done`), JSON `payload`, `occurredAt`.

The SQL store (`run_events`, migration `0006_execution_seam`) keeps the sequence
contract in the database: `PRIMARY KEY (event_id)`,
`FOREIGN KEY run_id → runs(id) ON DELETE CASCADE` and
`UNIQUE (run_id, sequence)` — the unique constraint's btree also serves the
`(run_id, sequence)` replay scan, so there is no second index. A memory
implementation mirrors the same API for HTTP/CLI tests.

## Database columns (migration 0006)

- `runs.engine TEXT NULL` — the engine pinned at create (`mock` today); DB
  internal, **not** part of `RunDto`.
- `runs.graph_snapshot_hash TEXT NULL` — the frozen-template hash; nullable
  until the create path carries a graph template, DB internal (cheap now,
  impossible to backfill later).
- `runs.heartbeat_at TIMESTAMPTZ NULL` — liveness for the T5.1b-2 recovery scan;
  `insertExecution` seeds it from `updated_at` and every CAS update bumps it.
  Existing rows are backfilled by `0006`.

## API behaviour (frozen D5 flip b′)

`POST /api/runs` accepts both selections: `mock: true` runs the deterministic
mock engine; `mock: false`/omitted runs the real OMP engine (`runs.engine =
"omp"`, selected by the engine router from the persisted pin). A non-mock create
is preflighted with the cached OMP doctor; when `omp` is missing/too old the API
answers `422 UNPROCESSABLE` with an actionable hint and creates nothing (never
accept-and-park). The response body is the pre-engine `waiting` snapshot (the
session proceeds in the background); clients poll `GET /api/runs/:id`. `POST /api/runs/:id/cancel` goes through the writer plus
`backend.cancel`, so 404/409 semantics are unchanged.

## Durability level 1: transactional outbox (T5.1b-2)

- **Atomic create**: `POST /api/runs` writes the `waiting` run and its `start`
  command (`run_commands`, migration `0008`) in ONE transaction. A refused
  create (preflight 422) writes neither. A crash can never leave a run no
  dispatcher will start.
- **Dispatcher**: in-process, started with the server. It claims due commands
  with `FOR UPDATE SKIP LOCKED` + a lease (memory twin for tests), calls
  `ExecutionBackend.start`, then marks the command `done`; transient backend
  failures are retried with `available_at` backoff up to `maxAttempts`, permanent
  ones (`run-not-found`, `unsupported-engine`) fail terminally. Create also runs
  one dispatch pass inline so the response stays deterministic.
- **Recovery scan** (on startup): claimed commands whose lease expired go back
  to `queued`; runs in `starting|working` whose `heartbeat_at` is older than
  two minutes are transitioned to `interrupted` through the single writer
  (event appended). At-least-once, crash-safe at the command level.
- **Cancel stays direct**: cancel is a single CAS status write + in-process
  `backend.cancel`, not a multi-step create; there is no lost-work window worth
  an outbox row. A 409 leaves the session running (client retries).

Still **not durable**: the in-flight OMP process itself dies with the server;
recovery cannot resume it. Continuing a run from its OMP session
(`--resume`/`--restore`) is the next ticket; worktree-per-run and stronger
fencing also remain.

## Migration path to a durable backend

Replace `ExecutionBackend` layer (Temporal/DBOS/own worker); keep the port, the
single writer, `run_events` and the DB columns. The outbox/dispatcher from
T5.1b-2 plus lease/fencing tokens are the durability boundary; API/CLI/UI need no
change because they only call the port and read `runs`.

## Tests

- `packages/execution/src/__tests__/execution-seam.test.ts` — port contract on
  the in-process backend (execute to done, idempotent start, missing run,
  unsupported engine, terminal no-op, cancel mid-run), writer transition + event
  append, lost-CAS `RunStaleWrite`.
- `apps/server/src/__tests__/runs.test.ts` — mock create 201→done polling,
  non-mock execution through the router, OMP-unavailable 422 (nothing persisted), cancel running/repeated 409, lost CAS 404/409
  mappings.
- `packages/db/src/__tests__/migrations-execution.test.ts` — fresh 0006 columns +
  `run_events` keys/index/FK cascade, 0005→0006 upgrade with heartbeat backfill.
