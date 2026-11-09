# `pipeline_steps` and `artifacts` (migration 0007)

The persistence base for execution: one row per graph-node execution of a run
(`pipeline_steps`) and the metadata registry of files a run produced
(`artifacts`). Migration `0007_pipeline_steps_artifacts` (extended by `0009_workflow_runs` in T5.5a) in
`packages/db/src/migrations.ts`; repositories `steps-repository.ts` /
`artifacts-repository.ts`, row schemas `steps-row.ts` / `artifacts-row.ts`.

Consumers: the executor step queue (T5.2) and the OMP event/artifact projection.
The lease/recovery consumer is T5.1b-2 — the columns exist now so the claim scan
is a stable DB contract, not a later migration of live rows.

## `pipeline_steps`

| column | type | null | meaning |
|---|---|---|---|
| `id` | `UUID` | NO | step identity (primary key) |
| `run_id` | `TEXT` | NO | owning run (`runs.id` is TEXT), `ON DELETE CASCADE` |
| `node_execution_id` | `TEXT` | NO | graph execution identity (non-empty) |
| `node_id` | `TEXT` | YES | the graph node id, when the node has one |
| `state` | `TEXT` | NO | `pending \| running \| done \| failed \| skipped \| cancelled` (cancelled added in T5.5a), default `pending` |
| `attempt` | `INTEGER` | NO | attempt counter, default 0, non-negative |
| `cycle` | `INTEGER` | NO | graph visit, default 0, non-negative (T5.5a, D-M2-6) |
| `available_at` | `TIMESTAMPTZ` | NO | earliest claim time (ready-scan key) |
| `lease_owner` | `TEXT` | YES | worker holding the claim (reserved: T5.1b-2) |
| `lease_until` | `TIMESTAMPTZ` | YES | lease expiry (reserved: T5.1b-2) |
| `created_at` | `TIMESTAMPTZ` | NO | row creation (caller's injected clock) |
| `updated_at` | `TIMESTAMPTZ` | NO | last modification |

**Uniqueness:** `pipeline_steps_run_node_execution_key UNIQUE (run_id,
node_execution_id)` — a graph node executes once per run; retries bump
`attempt`/`state` on the same row rather than creating a second step.

**Constraints:** `pipeline_steps_state_check` (the vocabulary above),
`pipeline_steps_attempt_nonnegative`, `pipeline_steps_node_execution_not_empty`,
`pipeline_steps_lease_pair` (`lease_owner` and `lease_until` are both NULL or
both set — a half-lease can never look claimable), `pipeline_steps_times_ordered`
(`updated_at >= created_at`).

**Indexes:**
- `pipeline_steps_run_created_id_idx (run_id, created_at, id)` — run listing is
  oldest-first (execution order) with the uuid id tie-break, so the whole
  `ORDER BY created_at, id` is index-ordered;
- `pipeline_steps_ready_idx (state, available_at, run_id)` — the ready scan
  `WHERE state = 'pending' AND available_at <= now()` uses the (state,
  available_at) prefix, and `run_id` rides along for the claim payload.

No output/error columns: outputs and errors are carried by the T5.1b event log
and by artifacts (the external-pointer registry below). Storing an inline blob
or graph output here would duplicate those sources and grow rows unboundedly.

## `artifacts`

| column | type | null | meaning |
|---|---|---|---|
| `id` | `UUID` | NO | artifact identity (primary key) |
| `run_id` | `TEXT` | NO | owning run, `ON DELETE CASCADE` |
| `node_execution_id` | `TEXT` | YES | producing node execution (NULL = run-level, e.g. a combined log) |
| `kind` | `TEXT` | NO | artifact kind (`log`, `diff`, `file`, …), non-empty |
| `media_type` | `TEXT` | YES | MIME type, when known |
| `byte_size` | `BIGINT` | NO | file size in bytes, non-negative |
| `sha256` | `TEXT` | NO | lowercase hex digest (64 chars), DB CHECK mirrors the row schema |
| `storage_ref` | `TEXT` | NO | **external pointer** to the bytes (file/object storage), non-empty |
| `attempt` | `INTEGER` | NO | step attempt the artifact belongs to, default 0 (T5.5a) |
| `created_at` | `TIMESTAMPTZ` | NO | row creation |

**The database stores metadata, never blobs.** `storage_ref` is the pointer the
storage service (T5.2) resolves; the row is the durable, queryable index of what
exists. Artifacts are immutable: the repository exposes `insert`, `findById`,
`listByRun` only.

**Constraints:** `artifacts_kind_not_empty`,
`artifacts_storage_ref_not_empty`, `artifacts_byte_size_nonnegative`,
`artifacts_sha256_lower_hex` (`sha256 ~ '^[0-9a-f]{64}$'`; mirrors the row
schema so a mis-encoded digest cannot be stored).

**Index:** `artifacts_run_created_idx (run_id, created_at)` — the list is
newest-first per run (`ORDER BY created_at DESC, id DESC`); the equality+prefix
is served by the index and the uuid tie-break is a small in-memory sort.

## Repository contracts

- `StepsRepository`: `insert(StepDraft)`, `findById(id)` → `Option`, `listByRun`
  → oldest-first (`created_at`, then `id`) on SQL **and** memory. Insert maps
  `23505` → `UniqueViolationError(constraint: pipeline_steps_run_node_execution_key)`
  and `23503` → `ForeignKeyViolationError` (unknown run).
- `ArtifactsRepository`: `insert(ArtifactDraft)`, `findById(id)` → `Option`,
  `listByRun` → newest-first (`created_at DESC`, `id DESC`) on SQL **and** memory.
  `23503` → `ForeignKeyViolationError` (unknown run), duplicate id → `23505`.
- Neither repository has a lease/claim/transition method yet: those are T5.1b-2
  (recovery) and T5.2 (executor) behaviour, and adding them before their
  consumers would freeze the wrong contract.
- Deleting a run cascades both tables (tested), so a deleted run never leaves
  orphaned steps or artifact metadata.

## Tests

- `packages/db/src/__tests__/migrations-steps-artifacts.test.ts` — fresh
  `0001→0007`, exact column/index sets, constraint rejections (state, attempt,
  lease pair, kind/storage_ref, byte size, digest), FK cascade from run delete,
  `0006→0007` upgrade keeping existing runs/events, idempotent re-apply.
- `steps-repository.test.ts` / `artifacts-repository.test.ts` — SQL round-trips
  (state vocabulary, nullable lease/node, BIGINT byte size), unique/FK mapping,
  ordering with the id tie-break.
- `steps-artifacts-memory.test.ts` — the in-memory layers' ordering and
  uniqueness contracts (what HTTP/CLI tests will use).
