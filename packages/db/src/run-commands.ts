import type { ProjectId, RunId, WorkflowId } from "@worca-next/contracts"
import type { Run } from "@worca-next/domain"
import { Context, type DateTime, type Effect, type Option } from "effect"
import type { NewRunCommand, RunCommand, RunCommandType } from "./run-commands-row.ts"
import type { MappedSqlError } from "./rows.ts"

export interface ClaimOptions {
  readonly claimedBy: string
  readonly leaseUntil: DateTime.Utc
  readonly now: DateTime.Utc
}

export interface CreateWithRunInput {
  readonly run: Run
  readonly engine: string
  readonly graphSnapshotHash: string | undefined
  /** M2 activation (T5.5a): frozen workflow provenance; omitted for prompt-only. */
  readonly workflowId?: WorkflowId | undefined
  readonly projectId?: ProjectId | undefined
  readonly graphSnapshot?: unknown
  /** Isolated worktree/copy path (T5.6); DB-internal. */
  readonly workdirPath?: string | undefined
  readonly command: NewRunCommand
}

export interface CompleteInput {
  readonly commandId: string
  readonly claimedBy: string
  readonly now: DateTime.Utc
}

export interface RetryInput {
  readonly commandId: string
  readonly claimedBy: string
  readonly availableAt: DateTime.Utc
  readonly lastError: string
  readonly now: DateTime.Utc
}

export interface FailInput {
  readonly commandId: string
  readonly claimedBy: string
  readonly lastError: string
  readonly now: DateTime.Utc
}

/** The transactional outbox (ADR 0002 addendum §4): one durable command row per
 *  create/cancel, claimed with a lease, completed/retried/failed by the
 *  dispatcher. SQL and memory implementations share this exact contract. */
export class RunCommandsRepository extends Context.Service<
  RunCommandsRepository,
  {
    /** Insert the waiting run and its start command in ONE transaction. */
    readonly createWithRun: (input: CreateWithRunInput) => Effect.Effect<void, MappedSqlError>
    /** Claim the oldest due command (SQL: FOR UPDATE SKIP LOCKED). */
    readonly claimNext: (
      options: ClaimOptions,
    ) => Effect.Effect<Option.Option<RunCommand>, MappedSqlError>
    readonly complete: (input: CompleteInput) => Effect.Effect<void, MappedSqlError>
    /** Put a claimed command back with a later `available_at` (attempts kept). */
    readonly retry: (input: RetryInput) => Effect.Effect<void, MappedSqlError>
    /** Terminal failure; the command is never claimed again. */
    readonly fail: (input: FailInput) => Effect.Effect<void, MappedSqlError>
    /** Crash recovery: claimed commands whose lease expired go back to queued. */
    readonly requeueExpiredLeases: (now: DateTime.Utc) => Effect.Effect<number, MappedSqlError>
    readonly findById: (
      commandId: string,
    ) => Effect.Effect<Option.Option<RunCommand>, MappedSqlError>
    readonly listForRun: (runId: RunId) => Effect.Effect<ReadonlyArray<RunCommand>, MappedSqlError>
  }
>()("worca-next/db/RunCommandsRepository") {}

/** The command type a run action maps to (kept next to the service so callers do
 *  not import the row module for one literal). */
export const commandTypeFor = (action: "start" | "cancel"): RunCommandType => action
