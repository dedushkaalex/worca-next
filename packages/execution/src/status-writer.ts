/* eslint-disable max-classes-per-file -- the writer and its lost-CAS error are one unit */
import {
  RUN_EVENT_SCHEMA_VERSION,
  RunNotFound,
  RunStaleWrite,
  type RunIdSchema,
  type RunEvent,
  type RunEventEnvelope,
  type RunEventType,
} from "@worca-next/contracts"
import { RunEventsRepository, RunsRepository } from "@worca-next/db"
import { transitionRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { Context, DateTime, Effect, Layer, Option } from "effect"
import { ExecutionIds } from "./ids.ts"

/** Storage failures are server defects here (the writer is the only SQL edge
 *  inside execution); domain failures stay typed for the API to map. */
export type RunStatusWriterError = RunNotFound | RunStaleWrite | RunTransitionError

/** Maps a lifecycle event onto the projection event type (one row per event so
 *  a new lifecycle event cannot silently fall through). */
const PROJECTION_TYPE: Readonly<Record<RunEvent, RunEventType>> = Object.freeze({
  start: "started",
  progress: "status",
  pause: "status",
  resume: "status",
  interrupt: "status",
  ask: "status",
  answer: "status",
  finish: "done",
  fail: "done",
  cancel: "done",
})

export const projectionTypeOf = (event: RunEvent): RunEventType => PROJECTION_TYPE[event]

interface RecordInput {
  readonly runId: typeof RunIdSchema.Type
  readonly type: RunEventType
  readonly payload: Readonly<Record<string, unknown>>
  readonly nodeExecutionId?: string | undefined
}

/** The ONE writer of `runs.status` (ADR 0002 Enforcement): every transition
 *  loads the run, applies `transitionRun`, persists with the (status, updatedAt)
 *  CAS and appends the projection event. API, engine fold and recovery all call
 *  this service; no adapter writes status directly. */
export class RunStatusWriter extends Context.Service<
  RunStatusWriter,
  {
    readonly transition: (input: {
      readonly runId: typeof RunIdSchema.Type
      readonly event: RunEvent
    }) => Effect.Effect<Run, RunStatusWriterError>
    /** Append a non-transition projection event (`created`/`progress`). */
    readonly record: (input: RecordInput) => Effect.Effect<void, RunStatusWriterError>
  }
>()("worca-next/execution/RunStatusWriter") {
  static readonly layer = Layer.effect(
    RunStatusWriter,
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const events = yield* RunEventsRepository
      const ids = yield* ExecutionIds

      const record = (input: RecordInput): Effect.Effect<void, RunStatusWriterError> =>
        Effect.gen(function* () {
          const occurredAt = yield* DateTime.now

          const event: Omit<RunEventEnvelope, "sequence"> = {
            eventId: yield* ids.nextId,
            runId: input.runId,
            ...(input.nodeExecutionId === undefined
              ? {}
              : { nodeExecutionId: input.nodeExecutionId }),
            schemaVersion: RUN_EVENT_SCHEMA_VERSION,
            type: input.type,
            payload: input.payload,
            occurredAt,
          }

          yield* events.appendNext(event).pipe(Effect.orDie)
        })

      const transition = (input: {
        readonly runId: typeof RunIdSchema.Type
        readonly event: RunEvent
      }): Effect.Effect<Run, RunStatusWriterError> =>
        Effect.gen(function* () {
          const found = yield* runs.findById(input.runId).pipe(Effect.orDie)

          if (Option.isNone(found)) {
            return yield* new RunNotFound({ id: input.runId })
          }

          const current = found.value
          const now = yield* DateTime.now
          // Same-millisecond transitions must still advance the CAS timestamp:
          // the lifecycle guards `now > updatedAt`, and CLI/API actions can be
          // faster than the clock resolution.
          const at =
            DateTime.toEpochMillis(now) > DateTime.toEpochMillis(current.updatedAt)
              ? now
              : DateTime.add(current.updatedAt, { milliseconds: 1 })

          const next = yield* transitionRun(current, input.event, at)

          const stored = yield* runs
            .update(next, {
              status: current.status,
              updatedAt: current.updatedAt,
            })
            .pipe(Effect.orDie)

          if (!stored) {
            return yield* new RunStaleWrite({ id: input.runId })
          }

          yield* record({
            runId: next.id,
            type: projectionTypeOf(input.event),
            payload: { status: next.status, event: input.event },
          })

          return next
        })

      return RunStatusWriter.of({ transition, record })
    }),
  )
}
