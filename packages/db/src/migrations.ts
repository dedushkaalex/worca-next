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
}
