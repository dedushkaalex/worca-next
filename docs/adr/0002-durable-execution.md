# ADR 0002 — Durable execution for runs (Temporal as a future adapter)

- Status: **accepted** — M1 execution seam implemented (T5.1b-1); durable backend selection is deferred to the T5.1b-2 outbox/recovery evidence (see Enforcement)
- Date: 2026-11-08
- Related: `docs/domain/run-lifecycle.md`, `docs/domain/engine-adapter.md`,
  `docs/product/priorities.md`, tickets T3.2/T3.9/T5.1/T5.2

## Context

A run is a long-lived, side-effectful process: it walks a workflow graph, calls
external AI engines (Claude/Codex/…), runs scripts/tools, waits for human input
(ask forms), retries provider failures, and may run for minutes to hours. Today’s
design keeps the run state in Postgres (`runs` + future `pipeline_steps`) and
executes it in-process (executor composition after T3.2/T5.1).

Failure modes that lose work or corrupt state:

- provider quota exhaustion / 5xx / timeouts (the LLM is unavailable for a while);
- worker/process crash, deploy, or host reboot (“power loss”);
- long human-in-the-loop waits (hours/days) that outlive any process;
- partial side effects: an engine call completed but the status update did not.

Storing status in Postgres is necessary but not sufficient: it does not replay
in-flight work, does not retry safely, and an in-process loop cannot resume from
the exact step after a crash without bespoke bookkeeping.

## Options

### A. Own durable executor on Postgres (steps + leases + idempotency)

A `pipeline_steps` table with per-step state, lease/lock, attempt counter,
idempotency key, retry/backoff timers, and a recovery scan on startup.
Pros: no new infrastructure, full control, same SQL/Effect stack.
Cons: we re-implement scheduling, timers, retries, versioning, history, and
human-wait resumption; correctness burden is high and easy to get subtly wrong.

### B. Temporal (or equivalent durable execution engine)

One Temporal **Workflow** per run; **Activities** for every non-deterministic
operation (engine call, script, tool, DB projection write); **Signals/Updates**
for human input, pause, cancel; **Timers** for retry/backoff/schedules;
**Queries** for live status; **continue-as-new** for very long histories.
Pros: crash-safe replay from history, built-in retries/timeouts/heartbeats,
human-in-the-loop and long waits for free, deterministic workflow code, mature
operational model (Cloud or self-hosted).
Cons: new infrastructure and mental model; workflow determinism/versioning
discipline; event-history and payload-size limits; prompts/artifacts must not
live in history; dual source of truth (Temporal history vs Postgres) must be
reconciled.

### C. Managed queue + stateless workers (SQS/Redis/BullMQ)

Good for fire-and-forget jobs, but run semantics (human waits, ordered steps,
signals, long retries) still need a state machine — ends up as A with less
guarantees.

## Decision

1. **Do not adopt Temporal for M1.** Keep the in-process executor and Postgres
   state machine; finish the vertical slice first.
2. **Design the seam now** so a durable backend can be added without touching
   domain/contracts:
   - `RunExecutor` / `ExecutionBackend` port (analogous to `EngineAdapter`):
     `start(run)`, `signal(runId, signal)`, `cancel(runId)`, `status(runId)`.
   - Run transitions stay **idempotent and monotonic** (`transitionRun` already
     enforces legal transitions; every write carries an idempotency key).
   - Persist a **run event log** (T3.9) as the product projection; the execution
     backend is not the UI data source.
3. **When adopting Temporal, it becomes the execution source of truth; Postgres
   stays the product system of record.** The workflow (or its projection
   activity) is the single writer of run status; API/UI read Postgres only.
   Reconciliation is one-way (Temporal → projection), never dual writes from
   both sides.
4. Start Temporal as a separate **worker process** (`apps/worker`), not inside
   the HTTP server; the API only starts/signals/queries.

## Mapping (future)

| Worca concept | Temporal concept |
|---|---|
| Run | Workflow execution (`WorkflowId = run.id`, frozen graph template hash) |
| Graph node execution (agent/script/loop-entry/condition) | deterministic workflow code over a frozen plan; sub-workflows for nested modules/loops |
| Engine call (Claude/Codex adapter, stream) | Activity with heartbeat + timeout + idempotency key (`runId:nodeId:attempt`) |
| Script/tool execution | Activity (sandboxed worker/task queue) |
| Ask form / human input | Signal or Update (durable wait) |
| Cancel / pause | Signal; maps to `interrupted` / `paused` statuses |
| Retry/backoff on quota/5xx | Activity retry policy + timers (workflow sleeps, no busy loop) |
| Run status/time line in UI | Postgres projection written by an idempotent activity/event handler |
| Artifacts/logs | Object storage / DB, referenced by id from history (never inline large payloads) |
| Per-engine isolation | Task queues per engine/provider, separate worker pools |

## Invariants / guardrails for that future

- **Frozen graph**: the workflow plan is derived from the graph template and
  pinned by hash at run start; editing a workflow does not change running runs.
- **Determinism**: workflow code does no I/O, clock, random, or env reads; all
  of that lives in activities (`Workflow.now()`/`SideEffect` where unavoidable).
- **Idempotency**: every activity is safe to retry; engine spend is guarded by
  idempotency keys and resume tokens.
- **Payload limits**: prompts/results/artifacts go to storage; history keeps ids.
- **Versioning**: workflow code changes need Temporal patching/versioning; the
  graph template version is part of the run record.
- **One writer**: status projection has exactly one writer; API never writes
  execution state directly.
- **Local dev**: Temporal dev server (Docker) + time-skipping test environment;
  the in-process backend remains available for tests and `mock-config` flows.

## Triggers to revisit

- A run must survive a deploy/restart in production (real users, not just M1).
- Provider outages/limits require automatic retry across minutes/hours.
- Human-in-the-loop waits become common (> minutes) or ask forms ship.
- Run duration/history grows beyond a simple in-process loop.
- We need audit/replay of failures (“what exactly happened in run X”).

## Open questions

- Temporal Cloud vs self-hosted (ops cost, data residency for prompts).
- Event-history encryption / PII policy for prompts and artifacts.
- Cost model of activities vs long-lived worker sessions for streaming engines.
- Whether sub-agent sessions (Claude resume) map to activities or child
  workflows.
- Migration path for runs started on the in-process backend when Temporal lands
  (drain vs dual-run).

## Addendum — external consultation (Codex/GPT-6, 2026-11-08)

A second-opinion review of this ADR agreed with “defer for M1” and added these
corrections/decisions:

1. **Backend choice**: if durability must land before a production promise
   (“a run survives a deploy/power loss”), prefer a ready backend over a
   home-grown one. **Temporal Cloud** is the lowest-RAM and lowest-ops option;
   **DBOS Transact** is the best candidate when “everything in our Postgres” is
   a hard constraint (library + Postgres; evaluate Conductor/HA/recovery with a
   short spike first). Restate/Inngest do not satisfy the single-Postgres
   constraint (separate stores). Self-hosted Temporal only for
   locality/offline requirements.
2. **Postgres placement**: do **not** put Temporal in the same database as
   business tables. Recommended self-hosted start: separate databases in the
   same PostgreSQL cluster (`worca`, `temporal`, `temporal_visibility`), with
   separate roles/owners/migrations; the application never reads Temporal’s
   internal tables. Separate schemas are only conditionally acceptable; a
   separate cluster is for isolation/availability requirements. Budget
   connection pools, WAL/IOPS, autovacuum, disk, upgrades and restore drills.
3. **Idempotency key correction**: `runId:nodeId:attempt` is wrong for external
   effects (an attempt changes on retry). Use a stable
   `runId:nodeExecutionId:operation` key; a loop iteration is part of
   `nodeExecutionId`.
4. **Transactional outbox**: the API creates `waiting` + an outbox command in
   one transaction; a dispatcher starts the workflow idempotently
   (`WorkflowId = runId`, reject re-start of a finished run); activities append
   a unique event and apply `transitionRun` transactionally. This avoids the
   non-atomic dual write without pretending it is atomic; reconciliation is
   still required.
5. **Event envelope**: `eventId`, `runId`, `nodeExecutionId`, `sequence`,
   `schemaVersion`, dedupe + CAS. Immutable graph snapshot with canonical hash
   **plus** an interpreter/worker version — the graph hash alone does not pin
   the executing code. Use worker build pinning/`patched()` and replay tests.
6. **Limits/pitfalls**: payload 2 MiB, history 50 MiB / 51 200 events (warn at
   10 MiB / 10 240), continue-as-new at safe boundaries; prompts/errors must
   not live in history (references/encryption); PGlite is for repositories —
   lease/lock semantics need real Postgres; time-skipping does not accelerate
   real AI calls, so test with mock activities + crash/restart tests.
7. **Resource budgets (first load test, not measured)**: dev server 0.5–1 GiB;
   minimal single server 1–2 GiB; single-node prod 2–4 GiB — excluding
   Postgres, workers, AI processes and monitoring. Reduce with PostgreSQL
   visibility instead of Elasticsearch, UI/archival off, bounded caches and
   concurrency; history shards are fixed at cluster creation. Temporalite is
   deprecated (CLI dev server instead). Cloud pricing: $50/M actions, active
   storage $0.042/GB·h.
8. **Own-executor minimum** (if chosen): tables `runs/steps/attempts/commands/
   events/outbox`; lease + fencing token, `FOR UPDATE SKIP LOCKED`, I/O outside
   the transaction, recovery scan, durable waits. It gives at-least-once
   attempts but not replay/versioning/signal correctness/observability, and
   fencing protects DB writes, not external APIs.
9. **Provider spend**: neither Temporal nor an own executor guarantees
   exactly-once provider billing without provider idempotency or result
   reconciliation; an unknown outcome needs reconciliation/manual decision,
   not a blind retry.
10. **Seams now**: one `ExecutionBackend` port (`start`/`signal`/`cancel`,
    backend pinned per run), separate `apps/worker`, event envelope, outbox,
    stable command/operation ids. Do not build a universal orchestration
    framework, a second UI over Temporal, or an activity per token; keep
    Effect runtime/Layers/Streams inside activities.

**Updated recommendation**: finish M1 without Temporal; before promising
crash-recovery durability run a short spike (DBOS vs Temporal Cloud) and then
record the final ADR. Self-hosted Temporal remains an option for
locality/offline needs, with separate databases, never shared tables.

## Enforcement (T5.1b-1)

- **One port**: API/CLI/UI only call `ExecutionBackend.start/signal/cancel`; they
  never touch a Fiber, Stream, engine or backend-specific type
  (`packages/execution/src/execution-backend.ts`).
- **One status writer**: `RunStatusWriter` is the only writer of `runs.status`;
  every transition uses `transitionRun` + CAS `(status, updated_at)` and appends
  a `run_events` row. Handlers were migrated to it in T5.1b-1.
- **Fixed envelope**: `RunEventEnvelope` schema + `run_events` unique
  `(run_id, sequence)` are the projection contract now; API/WS exposure is T3.9.
- **Pinned engine**: `runs.engine` is chosen once at create (`mock` or `omp`) and
  is DB-internal; non-mock creates are preflighted and refused with a typed 422 when OMP is unavailable — never parked.
- **Durability level 1 (T5.1b-2)**: the create transaction writes the run + its
  `run_commands` row atomically; an in-process dispatcher claims with
  `FOR UPDATE SKIP LOCKED` + lease, completes/retries/fails; startup recovery
  requeues expired leases and interrupts stale live runs. The engine process is
  still in-process (not resumable after a crash); see
  `docs/domain/execution-seam.md#durability-level-1-transactional-outbox-t5.1b-2`.
