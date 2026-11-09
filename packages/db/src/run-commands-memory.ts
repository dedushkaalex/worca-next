import type { RunId } from "@worca-next/contracts"
import { DateTime, Effect, Layer, Option } from "effect"
import { RunsRepository } from "./runs-repository.ts"
import { UniqueViolationError } from "./rows.ts"
import type { RunCommand } from "./run-commands-row.ts"
import {
  RunCommandsRepository,
  type ClaimOptions,
  type CompleteInput,
  type CreateWithRunInput,
  type FailInput,
  type RetryInput,
} from "./run-commands.ts"

const dueOrder = (left: RunCommand, right: RunCommand): number =>
  DateTime.toEpochMillis(left.availableAt) - DateTime.toEpochMillis(right.availableAt) ||
  DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt)

const queuedOf = (commands: ReadonlyMap<string, RunCommand>, now: DateTime.Utc): RunCommand[] =>
  [...commands.values()]
    .filter(
      (command) =>
        command.state === "queued" &&
        DateTime.toEpochMillis(command.availableAt) <= DateTime.toEpochMillis(now),
    )
    .toSorted(dueOrder)

const changed = (
  commands: Map<string, RunCommand>,
  commandId: string,
  patch: Partial<RunCommand>,
): void => {
  const command = commands.get(commandId)

  if (command !== undefined) {
    commands.set(commandId, { ...command, ...patch })
  }
}

interface MemoryState {
  readonly runs: RunsRepository["Service"]
  readonly commands: Map<string, RunCommand>
}

const createWithRun = (state: MemoryState) => (input: CreateWithRunInput) =>
  Effect.gen(function* () {
    if (state.commands.has(input.command.commandId)) {
      return yield* new UniqueViolationError({
        sqlState: "23505",
        message: "duplicate key value violates unique constraint run_commands_pkey",
        constraint: "run_commands_pkey",
        table: "run_commands",
      })
    }

    const now = yield* DateTime.now

    yield* state.runs
      .insertExecution({
        run: input.run,
        engine: input.engine,
        graphSnapshotHash: input.graphSnapshotHash,
        ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.graphSnapshot === undefined ? {} : { graphSnapshot: input.graphSnapshot }),
        ...(input.workdirPath === undefined ? {} : { workdirPath: input.workdirPath }),
      })
      .pipe(Effect.orDie)

    state.commands.set(input.command.commandId, {
      commandId: input.command.commandId,
      runId: input.run.id,
      type: input.command.type,
      payload: input.command.payload,
      state: "queued",
      attempts: 0,
      availableAt: input.command.availableAt ?? now,
      claimedBy: undefined,
      leaseUntil: undefined,
      lastError: undefined,
      createdAt: now,
      updatedAt: now,
    })

    return yield* Effect.void
  })

const claimNext = (state: MemoryState) => (options: ClaimOptions) =>
  Effect.sync(() => {
    const next = queuedOf(state.commands, options.now)[0]

    if (next === undefined) {
      return Option.none<RunCommand>()
    }

    const claimed: RunCommand = {
      ...next,
      state: "claimed",
      attempts: next.attempts + 1,
      claimedBy: options.claimedBy,
      leaseUntil: options.leaseUntil,
      updatedAt: options.now,
    }

    state.commands.set(claimed.commandId, claimed)

    return Option.some(claimed)
  })

const owned = (state: MemoryState, commandId: string, claimedBy: string): boolean => {
  const command = state.commands.get(commandId)

  return command !== undefined && command.state === "claimed" && command.claimedBy === claimedBy
}

const complete = (state: MemoryState) => (input: CompleteInput) =>
  Effect.sync(() => {
    if (owned(state, input.commandId, input.claimedBy)) {
      changed(state.commands, input.commandId, {
        state: "done",
        claimedBy: undefined,
        leaseUntil: undefined,
        updatedAt: input.now,
      })
    }
  })

const retry = (state: MemoryState) => (input: RetryInput) =>
  Effect.sync(() => {
    if (!owned(state, input.commandId, input.claimedBy)) {
      return
    }

    changed(state.commands, input.commandId, {
      state: "queued",
      claimedBy: undefined,
      leaseUntil: undefined,
      availableAt: input.availableAt,
      lastError: input.lastError,
      updatedAt: input.now,
    })
  })

const fail = (state: MemoryState) => (input: FailInput) =>
  Effect.sync(() => {
    if (!owned(state, input.commandId, input.claimedBy)) {
      return
    }

    changed(state.commands, input.commandId, {
      state: "failed",
      claimedBy: undefined,
      leaseUntil: undefined,
      lastError: input.lastError,
      updatedAt: input.now,
    })
  })

const requeueExpiredLeases = (state: MemoryState) => (now: DateTime.Utc) =>
  Effect.sync(() => {
    let requeued = 0

    for (const command of state.commands.values()) {
      const expired =
        command.state === "claimed" &&
        command.leaseUntil !== undefined &&
        DateTime.toEpochMillis(command.leaseUntil) < DateTime.toEpochMillis(now)

      if (expired) {
        changed(state.commands, command.commandId, {
          state: "queued",
          claimedBy: undefined,
          leaseUntil: undefined,
          availableAt: now,
          updatedAt: now,
        })

        requeued += 1
      }
    }

    return requeued
  })

const findById = (state: MemoryState) => (commandId: string) =>
  Effect.sync(() => Option.fromUndefinedOr(state.commands.get(commandId)))

const listForRun = (state: MemoryState) => (runId: RunId) =>
  Effect.sync(() => [...state.commands.values()].filter((command) => command.runId === runId))

const memoryService = (runs: RunsRepository["Service"]): RunCommandsRepository["Service"] => {
  const state: MemoryState = { runs, commands: new Map<string, RunCommand>() }

  return RunCommandsRepository.of({
    createWithRun: createWithRun(state),
    claimNext: claimNext(state),
    complete: complete(state),
    retry: retry(state),
    fail: fail(state),
    requeueExpiredLeases: requeueExpiredLeases(state),
    findById: findById(state),
    listForRun: listForRun(state),
  })
}

/** In-memory twin of the outbox: same API/state transitions, sharing the runs
 *  store so the atomic create is observable through the same state. */
export const RunCommandsMemoryLive = Layer.effect(
  RunCommandsRepository,
  Effect.map(RunsRepository, memoryService),
)
