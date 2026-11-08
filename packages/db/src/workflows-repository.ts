/* eslint-disable max-classes-per-file -- one module owns the workflows repository and its graph-validation error */
import {
  GraphTemplateSchema,
  encodeWorkflowTemplate,
  type GraphTemplate,
  type ProjectId,
} from "@worca-next/contracts"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import {
  decodeRowEffect,
  insertRecordOf,
  mapSqlError,
  requireRow,
  RowNotFoundError,
  selectColumnsOf,
  UniqueViolationError,
  type MappedSqlError,
} from "./rows.ts"
import {
  WORKFLOW_FIELDS,
  WORKFLOW_TIMESTAMP_COLUMNS,
  WorkflowRow,
  type Workflow,
  type WorkflowDraft,
  type WorkflowId,
} from "./workflows-row.ts"

/** The caller's graph is validated against the contract before it reaches JSONB;
 *  a malformed graph is a typed error, never a throw inside encoding. */
export class InvalidWorkflowGraphError extends Schema.TaggedError<
  InvalidWorkflowGraphError,
  { readonly brand: unique symbol }
>()("InvalidWorkflowGraphError", {
  message: Schema.String,
}) {}

/** The repository's closed error channel: DB constraints/schema, a missing row
 *  on update, and the contract rejection of the graph document. */
export type WorkflowsRepositoryError = MappedSqlError | RowNotFoundError | InvalidWorkflowGraphError

export interface WorkflowsRepositoryService {
  readonly insert: (draft: WorkflowDraft) => Effect.Effect<void, WorkflowsRepositoryError>
  readonly findById: (
    id: WorkflowId,
  ) => Effect.Effect<Option.Option<Workflow>, WorkflowsRepositoryError>
  readonly listByProject: (
    projectId: ProjectId,
  ) => Effect.Effect<ReadonlyArray<Workflow>, WorkflowsRepositoryError>
  readonly update: (draft: WorkflowDraft) => Effect.Effect<void, WorkflowsRepositoryError>
  /** Idempotent: deleting a missing workflow is not an error. */
  readonly delete: (id: WorkflowId) => Effect.Effect<void, WorkflowsRepositoryError>
}

const SELECT_COLUMNS = selectColumnsOf(WORKFLOW_FIELDS, new Set(WORKFLOW_TIMESTAMP_COLUMNS))

/** Newest-first with `id DESC` as the stable tie-break. Workflow ids are
 *  canonical lowercase UUID text (`PROJECT_ID_RE` shape), so code-unit and
 *  `uuid` order agree; SQL uses `id::text COLLATE "C"` for the same reason. */
const newestFirst = (left: Workflow, right: Workflow): number => {
  const delta = DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt)

  if (delta !== 0) {
    return delta
  }

  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}

type WorkflowColumn = keyof typeof WORKFLOW_FIELDS

const isWorkflowColumn = (value: string): value is WorkflowColumn => value in WORKFLOW_FIELDS

const invalidGraph = (cause: Schema.SchemaError): InvalidWorkflowGraphError =>
  new InvalidWorkflowGraphError({
    message: `workflow graph is not a valid GraphTemplate: ${cause.message}`,
  })

/** Validate the caller's graph against the contract (typed error, never a throw). */
const decodedGraph = (graph: unknown): Effect.Effect<GraphTemplate, InvalidWorkflowGraphError> =>
  Schema.decodeUnknownEffect(GraphTemplateSchema)(graph).pipe(Effect.mapError(invalidGraph))

/** The canonical JSONB document: decoded by the contract, then encoded to its
 *  canonical form (sorted session keys, unknown config keys kept). */
const encodedGraph = (graph: unknown): Effect.Effect<unknown, InvalidWorkflowGraphError> =>
  decodedGraph(graph).pipe(Effect.map(encodeWorkflowTemplate))

const valueOf = (column: WorkflowColumn, draft: WorkflowDraft, graph: unknown): unknown => {
  switch (column) {
    case "id":
      return draft.id
    case "project_id":
      return draft.projectId
    case "name":
      return draft.name
    case "graph":
      return graph
    case "created_at":
      return DateTime.formatIso(draft.createdAt)
    case "updated_at":
      return DateTime.formatIso(draft.updatedAt)
    default: {
      const exhausted: never = column

      return exhausted
    }
  }
}

/** One bound value per row-schema column; `sql.insert` derives the column list
 *  and placeholders from this record, so schema and statement cannot drift. */
const insertRecord = (draft: WorkflowDraft, graph: unknown): Record<string, unknown> =>
  insertRecordOf(WORKFLOW_FIELDS, (column) =>
    isWorkflowColumn(column) ? valueOf(column, draft, graph) : undefined,
  )

const toWorkflow = (decoded: WorkflowRow): Workflow => ({
  id: decoded.id,
  projectId: decoded.project_id,
  name: decoded.name,
  graph: decoded.graph,
  createdAt: decoded.created_at,
  updatedAt: decoded.updated_at,
})

const decodeWorkflow = (row: unknown): Effect.Effect<Workflow, MappedSqlError> =>
  Effect.map(decodeRowEffect(WorkflowRow, row, "workflows"), toWorkflow)

const decodeWorkflows = (
  rows: readonly Row[],
): Effect.Effect<ReadonlyArray<Workflow>, MappedSqlError> => Effect.forEach(rows, decodeWorkflow)

const uniqueName = (draft: WorkflowDraft): UniqueViolationError =>
  new UniqueViolationError({
    sqlState: "23505",
    message: `duplicate workflow name ${JSON.stringify(draft.name)} in project ${draft.projectId}`,
    constraint: "workflows_project_name_key",
  })

const duplicateId = (draft: WorkflowDraft): UniqueViolationError =>
  new UniqueViolationError({
    sqlState: "23505",
    message: `duplicate workflow id ${draft.id}`,
    constraint: "workflows_pkey",
  })

const asWorkflow = (draft: WorkflowDraft, graph: GraphTemplate): Workflow => ({
  id: draft.id,
  projectId: draft.projectId,
  name: draft.name,
  graph,
  createdAt: draft.createdAt,
  updatedAt: draft.updatedAt,
})

const nameTaken = (
  store: ReadonlyMap<string, Workflow>,
  draft: WorkflowDraft,
  exceptId: string,
): boolean =>
  [...store.values()].some(
    (workflow) =>
      workflow.projectId === draft.projectId &&
      workflow.name === draft.name &&
      workflow.id !== exceptId,
  )

const memoryInsert =
  (store: Map<string, Workflow>) =>
  (draft: WorkflowDraft): Effect.Effect<void, WorkflowsRepositoryError> =>
    Effect.flatMap(
      decodedGraph(draft.graph),
      (graph): Effect.Effect<void, WorkflowsRepositoryError> => {
        if (store.has(draft.id)) {
          return Effect.fail(duplicateId(draft))
        }

        if (nameTaken(store, draft, draft.id)) {
          return Effect.fail(uniqueName(draft))
        }

        return Effect.sync(() => void store.set(draft.id, asWorkflow(draft, graph)))
      },
    )

const memoryUpdate =
  (store: Map<string, Workflow>) =>
  (draft: WorkflowDraft): Effect.Effect<void, WorkflowsRepositoryError> =>
    Effect.flatMap(
      decodedGraph(draft.graph),
      (graph): Effect.Effect<void, WorkflowsRepositoryError> => {
        if (!store.has(draft.id)) {
          return Effect.fail(new RowNotFoundError({ table: "workflows" }))
        }

        if (nameTaken(store, draft, draft.id)) {
          return Effect.fail(uniqueName(draft))
        }

        return Effect.sync(() => void store.set(draft.id, asWorkflow(draft, graph)))
      },
    )

const memoryService = Effect.gen(function* () {
  const store = yield* Effect.sync(() => new Map<string, Workflow>())

  return {
    insert: memoryInsert(store),
    findById: (id: WorkflowId) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
    listByProject: (projectId: ProjectId) =>
      Effect.sync(() =>
        [...store.values()]
          .filter((workflow) => workflow.projectId === projectId)
          .toSorted(newestFirst),
      ),
    update: memoryUpdate(store),
    delete: (id: WorkflowId) => Effect.sync(() => void store.delete(id)),
  } satisfies WorkflowsRepositoryService
})

export class WorkflowsRepository extends Context.Service<
  WorkflowsRepository,
  WorkflowsRepositoryService
>()("worca-next/db/WorkflowsRepository") {
  static readonly layer = Layer.effect(
    WorkflowsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const insert = Effect.fn("WorkflowsRepository.insert")((draft: WorkflowDraft) =>
        Effect.gen(function* () {
          const graph = yield* encodedGraph(draft.graph)

          yield* sql`INSERT INTO workflows ${sql.insert(insertRecord(draft, graph))}`.pipe(
            Effect.asVoid,
            Effect.mapError(mapSqlError),
          )
        }),
      )

      const findById = Effect.fn("WorkflowsRepository.findById")((id: WorkflowId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM workflows WHERE id = ${id}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap((rows) => {
            const row = rows[0]

            return row === undefined
              ? Effect.succeed(Option.none<Workflow>())
              : Effect.asSome(decodeWorkflow(row))
          }),
        ),
      )

      const listByProject = Effect.fn("WorkflowsRepository.listByProject")((
        projectId: ProjectId,
      ) => {
        const query = sql`
            SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM workflows
            WHERE project_id = ${projectId}
            ORDER BY created_at DESC, id::text COLLATE "C" DESC
          `

        return query.pipe(Effect.mapError(mapSqlError), Effect.flatMap(decodeWorkflows))
      })

      const update = Effect.fn("WorkflowsRepository.update")((draft: WorkflowDraft) =>
        Effect.gen(function* () {
          const graph = yield* encodedGraph(draft.graph)
          const updatedAt = DateTime.formatIso(draft.updatedAt)

          const rows = yield* sql`
            UPDATE workflows
            SET name = ${draft.name}, graph = ${graph}, updated_at = ${updatedAt}
            WHERE id = ${draft.id}
            RETURNING id
          `.pipe(Effect.mapError(mapSqlError))

          yield* requireRow(rows, "workflows")
        }),
      )

      const remove = Effect.fn("WorkflowsRepository.delete")((id: WorkflowId) =>
        sql`DELETE FROM workflows WHERE id = ${id}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),
      )

      return WorkflowsRepository.of({ insert, findById, listByProject, update, delete: remove })
    }),
  )

  /** In-memory implementation: mirrors ordering, primary-key and per-project
   *  name uniqueness. The FK/cascade and JSONB storage stay database facts. */
  static readonly layerMemory = Layer.effect(WorkflowsRepository, memoryService)
}
