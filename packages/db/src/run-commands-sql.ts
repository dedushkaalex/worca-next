import type { RunId } from "@worca-next/contracts"
import { DateTime, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import {
  CheckViolationError,
  ConnectionFailureError,
  ForeignKeyViolationError,
  NotNullViolationError,
  UnexpectedSqlError,
  UniqueViolationError,
  mapSqlError,
  type MappedSqlError,
} from "./rows.ts"
import { insertExecutionFor } from "./runs-execution-insert.ts"
import {
  COMMAND_COLUMNS,
  decodeCommand,
  type NewRunCommand,
  type RunCommand,
} from "./run-commands-row.ts"
import {
  RunCommandsRepository,
  type ClaimOptions,
  type CompleteInput,
  type CreateWithRunInput,
  type FailInput,
  type RetryInput,
} from "./run-commands.ts"

const isMappedSqlError = (error: unknown): error is MappedSqlError =>
  error instanceof UniqueViolationError ||
  error instanceof NotNullViolationError ||
  error instanceof CheckViolationError ||
  error instanceof ForeignKeyViolationError ||
  error instanceof ConnectionFailureError ||
  error instanceof UnexpectedSqlError

const insertCommand = (sql: SqlClient.SqlClient) => (runId: RunId, command: NewRunCommand) => {
  const at =
    command.availableAt === undefined
      ? DateTime.formatIso(DateTime.nowUnsafe())
      : DateTime.formatIso(command.availableAt)

  return sql`INSERT INTO run_commands (command_id, run_id, type, payload, state,
      attempts, available_at, created_at, updated_at)
    VALUES (${command.commandId}, ${runId}, ${command.type},
      ${JSON.stringify(command.payload)}::jsonb, 'queued', 0,
      ${at}, ${at}, ${at})`
}

const createWithRun = (sql: SqlClient.SqlClient) => (input: CreateWithRunInput) =>
  sql
    .withTransaction(
      Effect.gen(function* () {
        yield* insertExecutionFor(sql)({
          run: input.run,
          engine: input.engine,
          graphSnapshotHash: input.graphSnapshotHash,
          ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
          ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
          ...(input.graphSnapshot === undefined ? {} : { graphSnapshot: input.graphSnapshot }),
          ...(input.workdirPath === undefined ? {} : { workdirPath: input.workdirPath }),
        })

        yield* insertCommand(sql)(input.run.id, input.command).pipe(Effect.mapError(mapSqlError))
      }),
    )

    .pipe(
      Effect.asVoid,
      Effect.mapError((error) => (isMappedSqlError(error) ? error : mapSqlError(error))),
    )

const claimNext = (sql: SqlClient.SqlClient) => (options: ClaimOptions) =>
  sql`UPDATE run_commands SET state = 'claimed', attempts = attempts + 1,
      claimed_by = ${options.claimedBy}, lease_until = ${DateTime.formatIso(options.leaseUntil)},
      updated_at = ${DateTime.formatIso(options.now)}
    WHERE command_id = (
      SELECT command_id FROM run_commands
      WHERE state = 'queued' AND available_at <= ${DateTime.formatIso(options.now)}
      ORDER BY available_at, created_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING ${sql.unsafe(COMMAND_COLUMNS)}`.pipe(
    Effect.mapError(mapSqlError),
    Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), decodeCommand)),
  )

const complete = (sql: SqlClient.SqlClient) => (input: CompleteInput) =>
  sql`UPDATE run_commands SET state = 'done', claimed_by = NULL, lease_until = NULL,
      updated_at = ${DateTime.formatIso(input.now)}
    WHERE command_id = ${input.commandId} AND claimed_by = ${input.claimedBy}
      AND state = 'claimed'`.pipe(Effect.asVoid, Effect.mapError(mapSqlError))

const retry = (sql: SqlClient.SqlClient) => (input: RetryInput) =>
  sql`UPDATE run_commands SET state = 'queued', claimed_by = NULL, lease_until = NULL,
      available_at = ${DateTime.formatIso(input.availableAt)}, last_error = ${input.lastError},
      updated_at = ${DateTime.formatIso(input.now)}
    WHERE command_id = ${input.commandId} AND claimed_by = ${input.claimedBy}
      AND state = 'claimed'`.pipe(Effect.asVoid, Effect.mapError(mapSqlError))

const fail = (sql: SqlClient.SqlClient) => (input: FailInput) =>
  sql`UPDATE run_commands SET state = 'failed', claimed_by = NULL, lease_until = NULL,
      last_error = ${input.lastError}, updated_at = ${DateTime.formatIso(input.now)}
    WHERE command_id = ${input.commandId} AND claimed_by = ${input.claimedBy}
      AND state = 'claimed'`.pipe(Effect.asVoid, Effect.mapError(mapSqlError))

const requeueExpiredLeases = (sql: SqlClient.SqlClient) => (now: DateTime.Utc) =>
  sql`UPDATE run_commands SET state = 'queued', claimed_by = NULL, lease_until = NULL,
      available_at = ${DateTime.formatIso(now)}, updated_at = ${DateTime.formatIso(now)}
    WHERE state = 'claimed' AND lease_until < ${DateTime.formatIso(now)}
    RETURNING command_id`.pipe(
    Effect.mapError(mapSqlError),
    Effect.map((rows) => rows.length),
  )

const findById = (sql: SqlClient.SqlClient) => (commandId: string) =>
  sql`SELECT ${sql.unsafe(COMMAND_COLUMNS)} FROM run_commands
      WHERE command_id = ${commandId}`.pipe(
    Effect.mapError(mapSqlError),
    Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), decodeCommand)),
  )

const listForRun = (sql: SqlClient.SqlClient) => (runId: RunId) =>
  sql`SELECT ${sql.unsafe(COMMAND_COLUMNS)} FROM run_commands WHERE run_id = ${runId}
      ORDER BY created_at, command_id`.pipe(
    Effect.mapError(mapSqlError),
    Effect.map((rows) => rows.map((row): RunCommand => decodeCommand(row))),
  )

/** SQL implementation of the outbox. The memory twin lives next to it and
 *  mirrors the same state transitions; PGlite and Postgres share this layer. */
export const RunCommandsSqlLive = Layer.effect(
  RunCommandsRepository,
  Effect.map(SqlClient.SqlClient, (sql) =>
    RunCommandsRepository.of({
      createWithRun: createWithRun(sql),
      claimNext: claimNext(sql),
      complete: complete(sql),
      retry: retry(sql),
      fail: fail(sql),
      requeueExpiredLeases: requeueExpiredLeases(sql),
      findById: findById(sql),
      listForRun: listForRun(sql),
    }),
  ),
)
