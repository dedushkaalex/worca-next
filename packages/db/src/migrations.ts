import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * Migrations as an id-keyed record: deterministic, no filesystem and no
 * network, so tests and CI run the same set everywhere.
 * Each key is `<id>_<name>`; the migrator applies them in id order, once.
 */
export const migrations: Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>> = {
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
}
