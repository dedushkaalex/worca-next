/* eslint-disable max-classes-per-file -- one module owns the workflows repository and its input-validation error */
import {
  GraphTemplateSchema,
  encodeWorkflowTemplate,
  type GraphTemplate,
  type ProjectId,
} from "@worca-next/contracts"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  CheckViolationError,
  decodeRowEffect,
  mapSqlError,
  requireRow,
  RowNotFoundError,
  selectColumnsOf,
  UnexpectedSqlError,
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

/** Any invalid write input (graph shape, name, timestamp order) is one tagged
 *  error with a `kind`, so callers see a closed typed channel; SQL and memory
 *  raise the same `kind` for the same input. */
export class InvalidWorkflowInputError extends Schema.TaggedError<
  InvalidWorkflowInputError,
  { readonly brand: unique symbol }
>()("InvalidWorkflowInputError", {
  kind: Schema.Literals(["graph", "name", "times"]),
  message: Schema.String,
}) {}

/** The repository's closed error channel: DB constraints/schema, a missing row
 *  on update, and the validated-input rejections. */
export type WorkflowsRepositoryError = MappedSqlError | RowNotFoundError | InvalidWorkflowInputError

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
 *  canonical lowercase UUIDs (`PROJECT_ID_RE` shape), so the uuid column order
 *  equals code-unit text order and the index's third column serves the whole
 *  ORDER BY (no sort). */
const newestFirst = (left: Workflow, right: Workflow): number => {
  const delta = DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt)

  if (delta !== 0) {
    return delta
  }

  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}

const invalid = (kind: "graph" | "name" | "times", message: string): InvalidWorkflowInputError =>
  new InvalidWorkflowInputError({ kind, message })

interface PreparedDraft {
  readonly name: string
  /** The canonical JSONB document (sorted session keys, unknown keys kept). */
  readonly canonical: unknown
  /** The canonical typed graph both layers expose (decoded from `canonical`). */
  readonly typed: GraphTemplate
}

/** Validate every write input before SQL: name per its row schema, timestamp
 *  order when a baseline is known, and the graph through the contract + its
 *  canonical JSON encoding (encoding can refuse non-JSON config values, so it
 *  is wrapped: a typed error, never a synchronous throw inside `Effect.map`). */
const prepareDraft = (
  draft: WorkflowDraft,
  notBefore?: DateTime.Utc,
): Effect.Effect<PreparedDraft, InvalidWorkflowInputError> =>
  Effect.gen(function* () {
    const name = yield* Schema.decodeEffect(Schema.NonEmptyString)(draft.name).pipe(
      Effect.mapError((error) =>
        invalid("name", `workflow name must be non-empty: ${error.message}`),
      ),
    )

    const ordered =
      notBefore === undefined ||
      DateTime.toEpochMillis(draft.updatedAt) >= DateTime.toEpochMillis(notBefore)

    if (!ordered) {
      return yield* invalid(
        "times",
        `workflow updated_at (${DateTime.formatIso(draft.updatedAt)}) is before created_at (${DateTime.formatIso(notBefore)})`,
      )
    }

    const typed = yield* Schema.decodeUnknownEffect(GraphTemplateSchema)(draft.graph).pipe(
      Effect.mapError((error) =>
        invalid("graph", `workflow graph is not a GraphTemplate: ${error.message}`),
      ),
    )

    const canonical = yield* Effect.try({
      try: () => encodeWorkflowTemplate(typed),
      catch: (cause) => invalid("graph", `workflow graph is not JSON-encodable: ${String(cause)}`),
    })

    const raw: unknown = canonical

    const canonicalTyped = yield* Schema.decodeUnknownEffect(GraphTemplateSchema)(raw).pipe(
      Effect.mapError((error) =>
        invalid("graph", `canonical graph did not decode: ${error.message}`),
      ),
    )

    return { name, canonical, typed: canonicalTyped }
  })

/** A DB CHECK for a backwards update maps to the same typed error as the
 *  pre-write validation, so SQL and memory expose one contract. */
const mapWorkflowSqlError = (error: MappedSqlError): WorkflowsRepositoryError =>
  error instanceof CheckViolationError && error.constraint === "workflows_times_ordered"
    ? invalid("times", `workflow updated_at is before the stored created_at: ${error.message}`)
    : error

const toWorkflow = (decoded: WorkflowRow, graph: GraphTemplate): Workflow => ({
  id: decoded.id,
  projectId: decoded.project_id,
  name: decoded.name,
  graph,
  createdAt: decoded.created_at,
  updatedAt: decoded.updated_at,
})

/** Re-canonicalise a stored graph: encode to the canonical JSON, then decode
 *  back, so reads return the same document the write path stored. A stored row
 *  that cannot round-trip is a SERVER-side fault, so it maps to
 *  `UnexpectedSqlError` (the documented read contract), not the write-input
 *  validation error. */
const canonicalStoredGraph = (
  graph: GraphTemplate,
): Effect.Effect<GraphTemplate, UnexpectedSqlError> =>
  Effect.flatMap(
    Effect.try({
      try: () => encodeWorkflowTemplate(graph),
      catch: (cause) =>
        new UnexpectedSqlError({ message: `stored graph is not JSON-encodable: ${String(cause)}` }),
    }),
    (canonical) => {
      const raw: unknown = canonical

      return Schema.decodeUnknownEffect(GraphTemplateSchema)(raw).pipe(
        Effect.mapError(
          (error) =>
            new UnexpectedSqlError({ message: `stored graph did not decode: ${error.message}` }),
        ),
      )
    },
  )

const decodeWorkflow = (row: unknown): Effect.Effect<Workflow, WorkflowsRepositoryError> =>
  Effect.flatMap(decodeRowEffect(WorkflowRow, row, "workflows"), (decoded) =>
    Effect.map(canonicalStoredGraph(decoded.graph), (graph) => toWorkflow(decoded, graph)),
  )

const decodeWorkflows = (
  rows: readonly Readonly<Record<string, unknown>>[],
): Effect.Effect<ReadonlyArray<Workflow>, WorkflowsRepositoryError> =>
  Effect.forEach(rows, decodeWorkflow)

const duplicateError = (constraint: string, message: string): UniqueViolationError =>
  new UniqueViolationError({ sqlState: "23505", message, constraint })

const nameTaken = (input: {
  readonly store: ReadonlyMap<string, Workflow>
  readonly projectId: ProjectId
  readonly name: string
  readonly exceptId: string
}): boolean =>
  [...input.store.values()].some(
    (workflow) =>
      workflow.projectId === input.projectId &&
      workflow.name === input.name &&
      workflow.id !== input.exceptId,
  )

const memoryInsert =
  (store: Map<string, Workflow>) =>
  (draft: WorkflowDraft): Effect.Effect<void, WorkflowsRepositoryError> =>
    Effect.gen(function* () {
      const prepared = yield* prepareDraft(draft, draft.createdAt)
      const named = { ...draft, name: prepared.name }

      if (store.has(named.id)) {
        return yield* duplicateError("workflows_pkey", `duplicate workflow id ${named.id}`)
      }

      if (nameTaken({ store, projectId: named.projectId, name: named.name, exceptId: named.id })) {
        return yield* duplicateError(
          "workflows_project_name_key",
          `duplicate workflow name ${JSON.stringify(named.name)} in project ${named.projectId}`,
        )
      }

      return yield* Effect.sync(() => void store.set(named.id, { ...named, graph: prepared.typed }))
    })

const memoryUpdate =
  (store: Map<string, Workflow>) =>
  (draft: WorkflowDraft): Effect.Effect<void, WorkflowsRepositoryError> =>
    Effect.gen(function* () {
      const existing = store.get(draft.id)
      const prepared = yield* prepareDraft(draft, existing?.createdAt)

      if (existing === undefined) {
        return yield* new RowNotFoundError({ table: "workflows" })
      }
      // SQL UPDATE never changes project_id: uniqueness uses the stored project.
      const named = { ...draft, name: prepared.name, projectId: existing.projectId }

      if (nameTaken({ store, projectId: named.projectId, name: named.name, exceptId: named.id })) {
        return yield* duplicateError(
          "workflows_project_name_key",
          `duplicate workflow name ${JSON.stringify(named.name)} in project ${named.projectId}`,
        )
      }

      return yield* Effect.sync(
        () =>
          void store.set(named.id, {
            ...existing,
            name: named.name,
            graph: prepared.typed,
            updatedAt: named.updatedAt,
          }),
      )
    })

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
          const prepared = yield* prepareDraft(draft, draft.createdAt)
          // JSONB is bound as canonical JSON TEXT + an explicit cast: PGlite
          // accepts a JS object parameter, but @effect/sql-pg cannot infer a
          // type for an object parameter (real Postgres divergence, T2.7).
          yield* sql`
            INSERT INTO workflows (id, project_id, name, graph, created_at, updated_at)
            VALUES (${draft.id}, ${draft.projectId}, ${prepared.name},
              ${JSON.stringify(prepared.canonical)}::jsonb,
              ${DateTime.formatIso(draft.createdAt)}, ${DateTime.formatIso(draft.updatedAt)})
          `.pipe(Effect.asVoid, Effect.mapError(mapSqlError))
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
            ORDER BY created_at DESC, id DESC
          `

        return query.pipe(Effect.mapError(mapSqlError), Effect.flatMap(decodeWorkflows))
      })

      const update = Effect.fn("WorkflowsRepository.update")((draft: WorkflowDraft) =>
        Effect.gen(function* () {
          // SQL UPDATE ignores draft.createdAt/projectId: the stored row's
          // created_at is the timestamp baseline, enforced by the DB CHECK and
          // mapped back to the same typed input error.
          const prepared = yield* prepareDraft(draft)
          const updatedAt = DateTime.formatIso(draft.updatedAt)
          const name = prepared.name
          const graph = JSON.stringify(prepared.canonical)

          const rows = yield* sql`
            UPDATE workflows
            SET name = ${name}, graph = ${graph}::jsonb, updated_at = ${updatedAt}
            WHERE id = ${draft.id}
            RETURNING id
          `.pipe(Effect.mapError(mapSqlError), Effect.mapError(mapWorkflowSqlError))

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
   *  name uniqueness, canonical graph values and the input validations. The
   *  FK/cascade and JSONB storage stay database facts. */
  static readonly layerMemory = Layer.effect(WorkflowsRepository, memoryService)
}
