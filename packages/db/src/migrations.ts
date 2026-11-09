import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { SqlError } from "effect/sql/SqlError"

/**
 * Migrations as an id-keyed record: deterministic, no filesystem and no
 * network, so tests and CI run the same set everywhere.
 * Each key is `<id>_<name>`; the migrator applies them in id order, once.
 */
export const migrations: Record<string, Effect.Effect<void, SqlError, SqlClient.SqlClient>> = {
  "0001_create_runs": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    yield* sql`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT runs_status_check CHECK (status IN ('queued', 'running', 'done', 'failed'))
      )
    `
  }),
  "0002_run_lifecycle": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // The OLD check would reject the rewritten words, so it goes first. Legacy
    // rows: queued → waiting, running → working (contract header documents the
    // mapping). The presentation-only `ready`/`stopped` words were never stored.
    yield* sql`ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_status_check`
    yield* sql`UPDATE runs SET status = 'waiting' WHERE status = 'queued'`
    yield* sql`UPDATE runs SET status = 'working' WHERE status = 'running'`
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ`
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ`
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ`

    // Legacy rows predate every bookend: the row model requires updatedAt, and
    // a started run has a start; done/failed also ended. waiting rows keep both
    // bookends NULL.
    yield* sql`UPDATE runs SET updated_at = created_at WHERE updated_at IS NULL`
    yield* sql`UPDATE runs SET started_at = created_at WHERE started_at IS NULL AND status <> 'waiting'`
    yield* sql`UPDATE runs SET finished_at = created_at WHERE finished_at IS NULL AND status IN ('done', 'failed')`
    yield* sql`ALTER TABLE runs ALTER COLUMN updated_at SET NOT NULL`

    yield* sql`
      ALTER TABLE runs ADD CONSTRAINT runs_status_check CHECK (
        status IN (
          'waiting', 'starting', 'working', 'needs-you', 'paused', 'interrupted',
          'done', 'failed', 'cancelled'
        )
      )
    `
  }),
  "0003_runs_indexes": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // Listing paths (see docs/db/runs-schema.md):
    //   - the unfiltered list (`RunsRepository.list`) orders by `created_at DESC,
    //     id COLLATE "C" DESC`; the composite cannot serve it (status leads), so it gets its
    //     own index — this path exists today;
    //   - per-status listing (`?status=`, the already-planned T3.2 endpoint in
    //     docs/plan/TICKETS.md) is equality on `status` plus newest-first
    //     `created_at`; the leading equality column makes the composite the only
    //     index for that filter+order, and a btree scans backwards for DESC.
    // No index on updated_at/started_at/finished_at: no planned query reads them
    // yet; unlike T3.2 (a committed ticket), adding one now would be speculative.
    // NOTE: `CREATE INDEX` is not CONCURRENTLY — it takes a SHARE lock on a
    // populated `runs` table (blocks writes) for the duration. Migrations run at
    // startup against the supervisor's local, small `runs` table (single user,
    // bounded history), so the lock is negligible; if that ever stops being
    // true, index creation has to move out-of-band with CONCURRENTLY.
    yield* sql`CREATE INDEX IF NOT EXISTS runs_status_created_at_idx ON runs (status, created_at)`
    yield* sql`CREATE INDEX IF NOT EXISTS runs_created_at_idx ON runs (created_at)`
  }),
  "0004_create_projects": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // The persisted project entity from docs/domain/project-policy.md. The id is
    // a UUID (the contract's ProjectId is UUID-shaped) and the canonical
    // `workspace_path` is the identity anchor: one folder is one project, so it
    // gets the UNIQUE constraint (the legacy registry keyed rows by the path).
    // `name` is a display label, not an identity: name uniqueness (the legacy
    // API's case-insensitive guard) is a product decision for T3.3, not a DB
    // constraint. No CHECKs for name/path length or shape: the domain policy
    // (`newProject`) is the authority, the same boundary split as `runs.prompt`.
    yield* sql`
      CREATE TABLE IF NOT EXISTS projects (
        id UUID PRIMARY KEY,
        name TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT projects_workspace_path_key UNIQUE (workspace_path)
      )
    `

    // The list contract is newest-first with an id tie-break
    // (`ORDER BY created_at DESC, id::text COLLATE "C" DESC`): the composite
    // index serves the created_at DESC prefix, the id tie-break is a small sort
    // within equal timestamps (the plain id btree key cannot serve the text
    // expression), and the PK/unique indexes serve point lookups. The table is
    // new and small (migrations run at startup), so a plain CREATE INDEX is
    // enough — no CONCURRENTLY (see the note on 0003).
    yield* sql`CREATE INDEX IF NOT EXISTS projects_created_at_id_idx ON projects (created_at, id)`
  }),
  "0006_execution_seam": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // Execution columns on `runs` (T5.1b):
    //  - `engine` pins the backend/engine selection at creation ("mock" in
    //    T5.1b-1) — a running run must not change engines;
    //  - `graph_snapshot_hash` is the frozen-template hash (nullable until the
    //    create path carries a template; impossible to backfill later);
    //  - `heartbeat_at` is the liveness signal for the recovery scan.
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS engine TEXT`
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS graph_snapshot_hash TEXT`

    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ`
    yield* sql`UPDATE runs SET heartbeat_at = updated_at WHERE heartbeat_at IS NULL`

    // Projection event log (T5.1b envelope; API/WS exposure is T3.9). Sequence
    // is per run and unique, so a duplicated event id or a gap-free replay
    // violation fails loudly; the unique constraint's index serves the
    // (run_id, sequence) replay scan, so no second index.
    yield* sql`
      CREATE TABLE IF NOT EXISTS run_events (
        event_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_execution_id TEXT,
        sequence INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        occurred_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT run_events_run_sequence_key UNIQUE (run_id, sequence)
      )
    `
  }),
  "0005_create_workflows": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // Project-scoped content: a workflow has no meaning outside its project, so
    // the FK cascades (no orphans, one-step delete). `graph` is the validated
    // GraphTemplate in canonical JSON (JSONB; see docs/db/workflows-schema.md for
    // the JSONB-vs-relational rationale). `name` is unique per project, not
    // globally: it identifies the graph inside its project.
    yield* sql`
      CREATE TABLE IF NOT EXISTS workflows (
        id UUID PRIMARY KEY,
        project_id UUID NOT NULL,
        name TEXT NOT NULL,
        graph JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT workflows_project_id_fkey
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        CONSTRAINT workflows_project_name_key UNIQUE (project_id, name),
        CONSTRAINT workflows_name_not_empty CHECK (name <> ''),
        CONSTRAINT workflows_times_ordered CHECK (updated_at >= created_at)
      )
    `

    // Per-project newest-first list with an id tie-break: (project_id,
    // created_at, id) makes the whole ORDER BY index-ordered (canonical ids are
    // lowercase UUIDs, so uuid order == code-unit order). Plain CREATE INDEX:
    // same startup/small-table assumption as 0003/0004.
    yield* sql`
      CREATE INDEX IF NOT EXISTS workflows_project_created_id_idx
      ON workflows (project_id, created_at, id)
    `
  }),
  "0007_pipeline_steps_artifacts": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // T2.4: the persistence base for the executor and OMP event/artifact
    // projection (T5.2). `run_id` is TEXT like `runs.id` and cascades, so a
    // deleted run never leaves step/artifact orphans. `node_execution_id` is
    // the graph execution identity; one row per node execution per run.
    //
    // Leases (`lease_owner`/`lease_until`) and `available_at` are reserved for
    // the T5.1b-2 recovery/claim loop: storing them now makes the ready scan a
    // DB contract instead of a later migration of live rows; the lease pair is
    // all-or-nothing so a half-lease can never look claimable. Outputs/errors
    // are NOT inline columns: artifacts + the T5.1b event log carry them.
    yield* sql`
      CREATE TABLE IF NOT EXISTS pipeline_steps (
        id UUID PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_execution_id TEXT NOT NULL,
        node_id TEXT,
        state TEXT NOT NULL DEFAULT 'pending',
        attempt INTEGER NOT NULL DEFAULT 0,
        available_at TIMESTAMPTZ NOT NULL,
        lease_owner TEXT,
        lease_until TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT pipeline_steps_run_node_execution_key UNIQUE (run_id, node_execution_id),
        CONSTRAINT pipeline_steps_state_check CHECK (
          state IN ('pending', 'running', 'done', 'failed', 'skipped')
        ),
        CONSTRAINT pipeline_steps_attempt_nonnegative CHECK (attempt >= 0),
        CONSTRAINT pipeline_steps_node_execution_not_empty CHECK (node_execution_id <> ''),
        CONSTRAINT pipeline_steps_lease_pair CHECK (
          (lease_owner IS NULL) = (lease_until IS NULL)
        ),
        CONSTRAINT pipeline_steps_times_ordered CHECK (updated_at >= created_at)
      )
    `

    // Run listing is oldest-first by creation (execution order) with a uuid id
    // tie-break; the composite makes the ORDER BY index-ordered. The ready scan
    // (`WHERE state = 'pending' AND available_at <= now()`) is served by the
    // (state, available_at) prefix; `run_id` is included so a row's run is
    // available without a heap fetch. Both are plain CREATE INDEX (new, empty
    // tables; see the 0003 note on CONCURRENTLY).
    yield* sql`
      CREATE INDEX IF NOT EXISTS pipeline_steps_run_created_id_idx
      ON pipeline_steps (run_id, created_at, id)
    `

    yield* sql`
      CREATE INDEX IF NOT EXISTS pipeline_steps_ready_idx
      ON pipeline_steps (state, available_at, run_id)
    `

    // Artifacts are external pointers (`storage_ref`), never blobs: kind/media
    // type/byte size/sha256 describe the file so the UI can list it without a
    // storage round-trip. `node_execution_id` is optional (run-level artifacts
    // such as a combined log). The newest-first listing contract is
    // (run_id, created_at DESC, id DESC); the index serves the equality+prefix.
    yield* sql`
      CREATE TABLE IF NOT EXISTS artifacts (
        id UUID PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_execution_id TEXT,
        kind TEXT NOT NULL,
        media_type TEXT,
        byte_size BIGINT NOT NULL,
        sha256 TEXT NOT NULL,
        storage_ref TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT artifacts_kind_not_empty CHECK (kind <> ''),
        CONSTRAINT artifacts_storage_ref_not_empty CHECK (storage_ref <> ''),
        CONSTRAINT artifacts_byte_size_nonnegative CHECK (byte_size >= 0),
        CONSTRAINT artifacts_sha256_lower_hex CHECK (sha256 ~ '^[0-9a-f]{64}$')
      )
    `

    yield* sql`
      CREATE INDEX IF NOT EXISTS artifacts_run_created_idx
      ON artifacts (run_id, created_at)
    `
  }),
  "0008_run_commands": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // Transactional outbox (T5.1b-2, ADR 0002 addendum §4): the create
    // transaction writes the run and its start command together, so a crash
    // cannot leave a waiting run with no session. A dispatcher claims queued
    // commands with SKIP LOCKED and a lease; an expired lease is requeued by
    // the recovery scan (crash-safe at-least-once).
    yield* sql`
      CREATE TABLE IF NOT EXISTS run_commands (
        command_id UUID PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        state TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        available_at TIMESTAMPTZ NOT NULL,
        claimed_by TEXT,
        lease_until TIMESTAMPTZ,
        last_error TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT run_commands_type_check CHECK (type IN ('start', 'cancel')),
        CONSTRAINT run_commands_state_check CHECK (state IN ('queued', 'claimed', 'done', 'failed')),
        CONSTRAINT run_commands_attempts_nonnegative CHECK (attempts >= 0),
        CONSTRAINT run_commands_lease_pair CHECK ((claimed_by IS NULL) = (lease_until IS NULL)),
        CONSTRAINT run_commands_times_ordered CHECK (updated_at >= created_at)
      )
    `

    // Claim scan: queued + due. The partial index keeps done/failed rows out of
    // the hot path; the run index serves "commands of one run" (cancel path and
    // tests).
    yield* sql`
      CREATE INDEX IF NOT EXISTS run_commands_claim_idx
      ON run_commands (available_at, created_at)
      WHERE state = 'queued'
    `

    yield* sql`
      CREATE INDEX IF NOT EXISTS run_commands_expired_lease_idx
      ON run_commands (lease_until)
      WHERE state = 'claimed'
    `

    yield* sql`
      CREATE INDEX IF NOT EXISTS run_commands_run_idx ON run_commands (run_id, created_at)
    `
  }),

  "0009_workflow_runs": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // T5.5a: a run can start from a frozen workflow graph. `project_id` and
    // `workflow_id` are provenance TEXT without FKs (D-M2-7 frozen, known gap;
    // deletion rules are a later migration). `graph_snapshot` is the canonical
    // GraphTemplate JSON frozen at create and never updated — the hash column
    // (0006) carries its sha256. `workdir_path` is DB-internal (worktree/copy,
    // T5.6) and never leaves the server.
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS project_id TEXT`
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS workflow_id TEXT`
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS graph_snapshot JSONB`
    yield* sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS workdir_path TEXT`

    // D-M2-6: `cycle` is the graph visit of a step (0-based); `cancelled` is a
    // step state, not a synonym of failed/skipped (resume semantics differ).
    yield* sql`ALTER TABLE pipeline_steps ADD COLUMN IF NOT EXISTS cycle INTEGER NOT NULL DEFAULT 0`

    yield* sql`
      ALTER TABLE pipeline_steps
      ADD CONSTRAINT pipeline_steps_cycle_nonnegative CHECK (cycle >= 0)
    `

    yield* sql`ALTER TABLE pipeline_steps DROP CONSTRAINT IF EXISTS pipeline_steps_state_check`

    yield* sql`
      ALTER TABLE pipeline_steps ADD CONSTRAINT pipeline_steps_state_check CHECK (
        state IN ('pending', 'running', 'done', 'failed', 'skipped', 'cancelled')
      )
    `

    // D-M2-6: artifacts of one step attempt are distinguishable (attempt 0 is
    // the first try; the executor bumps it with the step retry).
    yield* sql`ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS attempt INTEGER NOT NULL DEFAULT 0`
  }),
}
