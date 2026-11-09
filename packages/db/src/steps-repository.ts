import type { RunId } from "@worca-next/contracts"
import { Context, DateTime, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import {
  decodeRowEffect,
  mapSqlError,
  selectColumnsOf,
  UniqueViolationError,
  type MappedSqlError,
} from "./rows.ts"
import {
  insertStepRecord,
  oldestFirst,
  STEP_FIELDS,
  STEP_TIMESTAMP_COLUMNS,
  StepRow,
  type PipelineStep,
  type StepDraft,
  type StepId,
  type StepState,
} from "./steps-row.ts"

const SELECT_COLUMNS = selectColumnsOf(STEP_FIELDS, new Set(STEP_TIMESTAMP_COLUMNS))

const toStep = (row: StepRow): PipelineStep => ({
  id: row.id,
  runId: row.run_id,
  nodeExecutionId: row.node_execution_id,
  nodeId: row.node_id,
  state: row.state,
  attempt: row.attempt,
  cycle: row.cycle,
  availableAt: row.available_at,
  leaseOwner: row.lease_owner,
  leaseUntil: row.lease_until,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const decodeStep = (row: unknown): Effect.Effect<PipelineStep, MappedSqlError> =>
  Effect.map(decodeRowEffect(StepRow, row, "pipeline_steps"), toStep)

const decodeSteps = (
  rows: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<PipelineStep>, MappedSqlError> =>
  Effect.forEach(rows, (row) => decodeStep(row))

const duplicateError = (
  constraint: string,
  message: string,
): Effect.Effect<never, UniqueViolationError> =>
  Effect.fail(new UniqueViolationError({ sqlState: "23505", message, constraint }))

/** Projection of the executor's step queue: one row per graph-node execution of
 *  a run. Insert/list/find only in T2.4 — state transitions and lease claims are
 *  the executor/recovery work (T5.2/T5.1b-2), not speculative methods here. */
export class StepsRepository extends Context.Service<
  StepsRepository,
  {
    readonly insert: (draft: StepDraft) => Effect.Effect<void, MappedSqlError>
    readonly findById: (id: StepId) => Effect.Effect<Option.Option<PipelineStep>, MappedSqlError>
    readonly listByRun: (runId: RunId) => Effect.Effect<ReadonlyArray<PipelineStep>, MappedSqlError>
    /** Advance one step's state (and optional attempt). */
    readonly transition: (input: {
      readonly id: StepId
      readonly state: StepState
      readonly attempt?: number
      readonly updatedAt: DateTime.Utc
    }) => Effect.Effect<void, MappedSqlError>
  }
>()("worca-next/db/StepsRepository") {
  static readonly layer = Layer.effect(
    StepsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const insert = Effect.fn("StepsRepository.insert")((draft: StepDraft) =>
        sql`INSERT INTO pipeline_steps ${sql.insert(insertStepRecord(draft))}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),
      )

      const findById = Effect.fn("StepsRepository.findById")((id: StepId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM pipeline_steps WHERE id = ${id}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap((rows) => {
            const row = rows[0]

            return row === undefined
              ? Effect.succeed(Option.none<PipelineStep>())
              : Effect.asSome(decodeStep(row))
          }),
        ),
      )

      const listByRun = Effect.fn("StepsRepository.listByRun")((runId: RunId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM pipeline_steps
            WHERE run_id = ${runId} ORDER BY created_at, id`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap(decodeSteps),
        ),
      )

      const transition = Effect.fn("StepsRepository.transition")(
        (input: {
          readonly id: StepId
          readonly state: StepState
          readonly attempt?: number
          readonly updatedAt: DateTime.Utc
        }) =>
          sql`UPDATE pipeline_steps
            SET state = ${input.state},
                attempt = COALESCE(${input.attempt ?? null}, attempt),
                updated_at = ${DateTime.formatIso(input.updatedAt)}
            WHERE id = ${input.id}`.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),
      )

      return StepsRepository.of({ insert, findById, listByRun, transition })
    }),
  )

  /** In-memory implementation mirroring ordering and the (run_id,
   *  node_execution_id) uniqueness; the FK and CHECKs stay database facts. */
  static readonly layerMemory = Layer.effect(
    StepsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, PipelineStep>())
      const executions = yield* Effect.sync(() => new Map<string, Set<string>>())

      const insert = (draft: StepDraft) =>
        Effect.gen(function* () {
          const executionsOfRun = executions.get(draft.runId) ?? new Set<string>()

          if (store.has(draft.id)) {
            return yield* duplicateError(
              "pipeline_steps_pkey",
              `duplicate pipeline step id ${draft.id}`,
            )
          }

          if (executionsOfRun.has(draft.nodeExecutionId)) {
            return yield* duplicateError(
              "pipeline_steps_run_node_execution_key",
              `duplicate node execution ${draft.nodeExecutionId} for run ${draft.runId}`,
            )
          }

          executionsOfRun.add(draft.nodeExecutionId)
          executions.set(draft.runId, executionsOfRun)

          store.set(draft.id, {
            id: draft.id,
            runId: draft.runId,
            nodeExecutionId: draft.nodeExecutionId,
            nodeId: draft.nodeId,
            state: draft.state,
            attempt: draft.attempt,
            cycle: draft.cycle ?? 0,
            availableAt: draft.availableAt,
            leaseOwner: null,
            leaseUntil: null,
            createdAt: draft.createdAt,
            updatedAt: draft.updatedAt,
          })

          return yield* Effect.void
        })

      const findById = (id: StepId) => Effect.sync(() => Option.fromUndefinedOr(store.get(id)))

      const listByRun = (runId: RunId) =>
        Effect.sync(() =>
          [...store.values()].filter((step) => step.runId === runId).toSorted(oldestFirst),
        )

      const transition = (input: {
        readonly id: StepId
        readonly state: StepState
        readonly attempt?: number
        readonly updatedAt: DateTime.Utc
      }) =>
        Effect.gen(function* () {
          const step = store.get(input.id)

          if (step === undefined) {
            // SQL UPDATE of an unknown id is a no-op; the memory layer mirrors it
            // so both implementations agree on the transition contract.
            return yield* Effect.void
          }

          store.set(input.id, {
            ...step,
            state: input.state,
            attempt: input.attempt ?? step.attempt,
            updatedAt: input.updatedAt,
          })

          return yield* Effect.void
        })

      return StepsRepository.of({ insert, findById, listByRun, transition })
    }),
  )
}
