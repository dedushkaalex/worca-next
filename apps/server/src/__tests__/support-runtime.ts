import { RunCommandsMemoryLive } from "@worca-next/db"
import { ExecutionIds, RunCommandDispatcher } from "@worca-next/execution"
import { Duration, Layer } from "effect"
import { WorktreeService } from "../worktree.ts"

/** No-isolation worktree double: predictable path, no filesystem writes. */
export const worktreeTestLayer = WorktreeService.layerMemory

/** Outbox runtime for tests: in-memory command store + dispatcher + ids. */
export const outboxTestLayer = Layer.mergeAll(
  RunCommandDispatcher.layer({
    dispatcherId: "test-dispatcher",
    lease: Duration.seconds(5),
    maxAttempts: 2,
    retryDelay: Duration.zero,
    batchSize: 4,
  }),
  ExecutionIds.layer,
).pipe(Layer.provideMerge(RunCommandsMemoryLive))
